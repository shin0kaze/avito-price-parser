// Модуль загрузки данных товара через мобильный API Авито.
//
// Мобильный API (m.avito.ru/api/1/card/items/{id}) отдаёт данные карточки
// товара в JSON. В отличие от HTML-разметки, он не требует исполнения
// JavaScript и отдаёт цену в готовом виде.
//
// Документация по формату ответа: docs/fetch-api.md

const https = require('https');
const { URL } = require('url');
const config = require('../config');
const proxy = require('./proxy');
const userAgent = require('./userAgent');

const DEFAULT_TIMEOUT_MS = config.httpTimeoutMs || 15000;

// Заголовки мобильного приложения Авито. Без них API отдаёт 403/404.
const MOBILE_HEADERS = {
  'User-Agent': userAgent.pool.current,
  Accept: 'application/json',
  'Accept-Language': 'ru-RU,ru;q=0.9',
  'Content-Type': 'application/json',
};

/**
 * Ошибка запроса к Авито с сохранением HTTP-статуса.
 * Статус нужен вызывающему коду: 403/429 означают блокировку IP и требуют
 * backoff, 404 — товар удалён или ID неверен.
 */
class AvitoApiError extends Error {
  constructor(message, status, body, code) {
    super(message);
    this.name = 'AvitoApiError';
    this.status = status;
    this.body = body;
    // Системный код сетевой ошибки (ECONNRESET, ECONNREFUSED, EPIPE...)
    this.code = code || null;
  }

  /**
   * Бан по IP: требуется пауза и, возможно, смена канала.
   *
   * Под баном Авито ведёт себя по-разному: может отдать 429, а может
   * разорвать соединение без ответа («socket hang up», ECONNRESET).
   * Второе — тоже блокировка, иначе парсер будет долбить заблокированный
   * IP без пауз и без backoff.
   */
  get isBlocked() {
    if (this.status === 403 || this.status === 429 || this.status === 439) return true;
    // Таймаут — не блокировка: ответ мог быть просто медленным
    if (this.status === 0 && this.code === 'ETIMEDOUT') return false;
    // Обрыв соединения на стороне Авито — признак бана
    if (this.status === 0 && this.code) return true;
    return false;
  }
}

/**
 * Извлекает числовой идентификатор товара из URL Авито.
 * Идентификатор — последнее число в пути: ..._8639110945
 * @param {string} url URL товара на Авито.
 * @returns {number|null} Идентификатор товара или null, если не найден.
 */
function extractItemId(url) {
  if (typeof url !== 'string') return null;
  const match = url.match(/_(\d+)(?:[/?#]|$)/);
  if (!match) return null;
  const id = Number(match[1]);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Проверяет, что ответ API содержит реальные данные товара.
 *
 * При неполных заголовках API отвечает 200 с телом {"success":{"":null}} —
 * такой ответ легко принять за успех, хотя цены в нём нет. Поэтому проверяем
 * не только код ответа, но и наличие заполненного price.value.
 *
 * @param {Object} body Разобранный JSON-ответ API.
 * @returns {boolean} true, если в ответе есть данные карточки товара.
 */
function hasCardData(body) {
  if (!body || typeof body !== 'object') return false;
  const mobile = body.success && body.success.mobile;
  if (!mobile || typeof mobile !== 'object') return false;
  const price = mobile.price && mobile.price.value;
  if (price === undefined || price === null || price === '') return false;
  const numeric = Number(price);
  return Number.isFinite(numeric) && numeric > 0;
}

/**
 * Определяет, что ответ — это HTML-заглушка QRATOR'а о блокировке,
 * а не настоящий JSON с данными карточки.
 *
 * Под баном Авито (QRATOR) отдаёт HTTP 200, но тело — HTML-страница
 * «Доступ ограничен: проблема с IP». Если такой ответ попадёт в JSON.parse,
 * он превратится в невнятную ошибку разбора, а блокировка не будет замечена:
 * backoff и circuit breaker не включатся.
 *
 * @param {string} raw Тело ответа.
 * @returns {boolean} true, если это заглушка о блокировке.
 */
function isBlockedPage(raw) {
  if (typeof raw !== 'string' || !raw) return false;
  // JSON-ответ точно не заглушка
  const trimmed = raw.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return false;
  return /доступ\s+огранич/i.test(raw) || /проблема\s+с\s+ip/i.test(raw);
}

/**
 * Приводит значение цены к положительному целому числу.
 * @param {*} value Значение цены из ответа API.
 * @returns {number|null} Цена в рублях или null, если значение непригодно.
 */
function normalizePrice(value) {
  if (value === undefined || value === null) return null;
  const digits = String(value).replace(/[^\d]/g, '');
  if (!digits) return null;
  const price = Number(digits);
  return Number.isFinite(price) && price > 0 ? price : null;
}

/**
 * Выполняет GET-запрос к мобильному API Авито.
 * @param {string} itemId Идентификатор товара.
 * @param {Object} [options] Опции запроса.
 * @param {number} [options.timeoutMs] Таймаут запроса в мс.
 * @param {string} [options.host] Хост API (по умолчанию m.avito.ru).
 * @param {Object} [options.proxy] Настройки прокси (см. proxy.getProxySettings).
 * @param {string} [options.userAgent] User-Agent для запроса.
 * @returns {Promise<Object>} Разобранный JSON-ответ.
 * @throws {AvitoApiError} При сетевой ошибке или неуспешном HTTP-статусе.
 */
async function fetchCard(itemId, options = {}) {
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const host = options.host || 'm.avito.ru';
  const path = `/api/1/card/items/${itemId}`;
  const userAgentValue = options.userAgent || userAgent.pool.current;

  // Прокси: явно заданный — используем его, иначе ищем локальный прокси Amnezia
  const proxySettings = options.proxy !== undefined
    ? options.proxy
    : await proxy.getProxySettings();

  return new Promise((resolve, reject) => {
    const req = https.get(
      proxy.withProxy(
        {
          hostname: host,
          path,
          headers: { ...MOBILE_HEADERS, Host: host, 'User-Agent': userAgentValue },
          timeout: timeoutMs,
        },
        proxySettings
      ),
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(
              new AvitoApiError(
                `Avito API вернул ${res.statusCode} для товара ${itemId}`,
                res.statusCode,
                raw.slice(0, 500)
              )
            );
            return;
          }

          // Авито под баном отдаёт HTTP 200 с HTML-заглушкой
          // «Доступ ограничен: проблема с IP» вместо JSON.
          // Это блокировка, а не ошибка разбора ответа.
          if (isBlockedPage(raw)) {
            reject(
              new AvitoApiError(
                `Доступ ограничен: проблема с IP (Avito API вернул HTML-заглушку для товара ${itemId})`,
                429,
                raw.slice(0, 500)
              )
            );
            return;
          }

          try {
            resolve(JSON.parse(raw));
          } catch (err) {
            reject(
              new AvitoApiError(
                `Не удалось разобрать JSON ответа Avito API: ${err.message}`,
                res.statusCode,
                raw.slice(0, 500)
              )
            );
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      reject(new AvitoApiError(`Таймаут запроса к Avito API (${timeoutMs} мс)`, 0, null, 'ETIMEDOUT'));
    });

    req.on('error', (err) => {
      reject(new AvitoApiError(`Сетевая ошибка Avito API: ${err.message}`, 0, null, err.code));
    });
  });
}

/**
 * Загружает данные товара через мобильный API.
 *
 * 429 — частотный лимит Авито (QRATOR). Замерено: лимит считается по
 * **исходящему IP**, окно восстановления ≈ 7–8 минут, ёмкость — десятки
 * запросов. Смена User-Agent и куки не помогают; помогает только смена IP
 * (через локальный прокси Amnezia) или ожидание.
 *
 * Поэтому при 429 запрос повторяется с паузой (по умолчанию 60 с) и новым
 * User-Agent: UA-ротация бесплатна и иногда совпадает с восстановлением
 * окна, а пауза — единственный способ получить 200 с того же IP.
 *
 * @param {string} url URL товара на Авито.
 * @param {Object} [options] Опции запроса (см. fetchCard).
 * @param {number} [options.rateLimitRetries] Сколько раз повторять при 429 (по умолчанию 1).
 * @param {number} [options.rateLimitDelayMs] Пауза перед повтором при 429 (по умолчанию 60000).
 * @param {Function} [options.sleep] Функция ожидания (для тестов).
 * @returns {Promise<{title: string|null, price: number, itemId: number, images: number, description: string|null, seller: Object|null}>}
 * @throws {AvitoApiError} Если ID не найден, запрос не удался или в ответе нет цены.
 */
/**
 * Выполняет запрос к карточке с повторами при 429.
 *
 * 429 — частотный лимит Авито (QRATOR). Замерено: лимит считается по
 * исходящему IP, окно восстановления ≈ 7–8 минут. Смена User-Agent и куки
 * не помогают — помогает смена IP (ротация стран Amnezia) или ожидание.
 *
 * Здесь пауза по умолчанию нулевая: пока IP не сменён, ждать 7–8 минут
 * накладно. Смена IP выполняется выше по стеку (`src/fetch/index.js`),
 * а ожидание используется как fallback, если ротация недоступна.
 *
 * @param {Function} fetcher Функция запроса: (itemId, options) => Promise<Object>.
 * @param {number} itemId Идентификатор товара.
 * @param {Object} [options] Опции (см. fetchCard).
 * @param {number} [options.rateLimitRetries] Сколько раз повторять при 429.
 * @param {number} [options.rateLimitDelayMs] Пауза перед повтором при 429 (по умолчанию 0).
 * @param {Function} [options.sleep] Функция ожидания (для тестов).
 * @returns {Promise<Object>} Разобранный JSON-ответ.
 */
async function fetchWithRetry(fetcher, itemId, options = {}) {
  const rateLimitRetries = options.rateLimitRetries !== undefined ? options.rateLimitRetries : 1;
  const rateLimitDelayMs = options.rateLimitDelayMs !== undefined ? options.rateLimitDelayMs : 0;
  const sleep = options.sleep || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));

  let lastError;
  for (let attempt = 0; attempt <= rateLimitRetries; attempt++) {
    try {
      return await fetcher(itemId, options);
    } catch (err) {
      lastError = err;
      // 429 — исчерпан лимит по паре «IP + User-Agent»: меняем
      // User-Agent и повторяем.
      // Пауза по умолчанию нулевая, чтобы не тормозить сменой IP.
      if (err.status === 429 && attempt < rateLimitRetries) {
        userAgent.pool.rotate();
        if (rateLimitDelayMs > 0) await sleep(rateLimitDelayMs);
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

/**
 * Загружает данные товара через мобильный API.
 *
 * @param {string} url URL товара на Авито.
 * @param {Object} [options] Опции запроса (см. fetchCard).
 * @returns {Promise<{title: string|null, price: number, itemId: number, images: number, description: string|null, seller: Object|null}>}
 * @throws {AvitoApiError} Если ID не найден, запрос не удался или в ответе нет цены.
 */
async function fetchItemData(url, options = {}) {
  const itemId = extractItemId(url);
  if (!itemId) {
    throw new AvitoApiError(`Не удалось извлечь item_id из URL: ${url}`, 0, null);
  }

  const body = await fetchWithRetry(fetchCard, itemId, options);

  if (!hasCardData(body)) {
    throw new AvitoApiError(
      `Avito API вернул ответ без данных карточки (item ${itemId})`,
      200,
      null
    );
  }

  const mobile = body.success.mobile;
  const price = normalizePrice(mobile.price.value);

  return {
    itemId,
    title: typeof mobile.title === 'string' ? mobile.title.trim() || null : null,
    price,
    description: typeof mobile.description === 'string' ? mobile.description.trim() || null : null,
    images: Array.isArray(mobile.images) ? mobile.images.length : 0,
    seller: mobile.seller || null,
  };
}

module.exports = {
  AvitoApiError,
  extractItemId,
  hasCardData,
  isBlockedPage,
  normalizePrice,
  fetchCard,
  fetchWithRetry,
  fetchItemData,
};
