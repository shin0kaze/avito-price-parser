// Модуль загрузки данных товара через HTML-разметку Авито.
//
// Работает, когда API недоступен. Авито в последнее время отдаёт
// HTML-клиентам страницу с JS-челленджем (PoW) или captcha, поэтому
// этот путь — запасной, а не основной.

const https = require('https');
const { URL } = require('url');
const cheerio = require('cheerio');
const config = require('../config');
// isBlockedPage живёт в api.js: заглушка QRATOR одинакова для обоих каналов.
// Циклической зависимости нет — api.js не импортирует html.js.
const api = require('./api');
const proxy = require('./proxy');

/**
 * Извлекает числовое значение из строки с ценой.
 * Убирает все символы, кроме цифр, и преобразует в число.
 * @param {string} str Строка, содержащая цену (например, "12 500 ₽").
 * @returns {number|null} Число или null, если цифры не найдены или число некорректно.
 */
function parsePrice(str) {
  if (typeof str !== 'string') return null;
  const digits = str.replace(/[^\d]/g, '');
  if (!digits) return null;
  const price = Number(digits);
  return Number.isFinite(price) ? price : null;
}

/**
 * Пытается извлечь цену из статичной HTML-разметки.
 * Использует надёжные источники: метатеги и data-marker.
 * @param {Object} $ Объект cheerio с загруженной разметкой.
 * @returns {number|null} Извлечённая цена или null, если не удалось найти.
 */
function extractPriceFromPage($) {
  // 1) Метатег с ценой — самый надёжный источник
  const metaPrice = $('meta[property="product:price:amount"]').attr('content');
  if (metaPrice) {
    const price = parsePrice(metaPrice);
    if (price) return price;
  }

  // 2) Метатег из микроразметки schema.org
  const itempropPrice = $('meta[itemprop="price"]').attr('content');
  if (itempropPrice) {
    const price = parsePrice(itempropPrice);
    if (price) return price;
  }

  // 3) Элемент разметки Авито с data-marker
  const markerPrice = $('[data-marker="item-view/item-price"]').first().text();
  if (markerPrice) {
    const price = parsePrice(markerPrice);
    if (price) return price;
  }

  // 4) Запасные селекторы (если вёрстка изменится)
  const fallbackSelectors = [
    '[data-marker="item-price"]',
    '[data-testid="item-price"]',
  ];
  for (const selector of fallbackSelectors) {
    const el = $(selector).first();
    if (el.length) {
      const content = el.attr('content') || el.text();
      const price = parsePrice(content);
      if (price) return price;
    }
  }

  // 5) JSON-состояние страницы
  const scripts = $('script');
  let jsonPrice = null;
  scripts.each((i, el) => {
    const text = $(el).html();
    if (!text || jsonPrice) return;
    if (text.includes('__initialData__') || text.includes('initialState') || text.includes('price')) {
      const match = text.match(/"price\w*":\s*(\d+)/);
      if (match) {
        jsonPrice = Number(match[1]);
      }
    }
  });

  return jsonPrice;
}

/**
 * Обёртка для совместимости: принимает HTML-строку.
 * @param {string} html HTML-страница в виде строки.
 * @returns {number|null} Извлечённая цена или null, если не удалось найти.
 */
function extractPriceFromHtml(html) {
  return extractPriceFromPage(cheerio.load(html));
}

/**
 * Загружает HTML-страницу через нативный https.
 * Используем нативный модуль вместо axios: axios в Node 18+ спотыкается
 * о глобальный fetch при проверке `typeof fetch === 'function'`, а лишняя
 * зависимость тут не нужна.
 *
 * @param {string} url URL страницы.
 * @param {number} [redirectsLeft=3] Остаток редиректов.
 * @returns {Promise<{status: number, body: string}>} Статус и тело ответа.
 * @throws {Error} Если ответ имеет статус 403/429/439 или истекло время ожидания.
 */
async function requestHtml(url, redirectsLeft = 3) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch (err) {
    throw new Error(`Некорректный URL: ${url}`);
  }

  // Прокси: явно заданный — используем его, иначе ищем локальный прокси Amnezia
  const proxySettings = await proxy.getProxySettings();

  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      proxy.withProxy({
        headers: config.headers,
        timeout: config.httpTimeoutMs,
      }, proxySettings),
      (res) => {
        const status = res.statusCode || 0;

        // Редиректы
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error(`Слишком много редиректов: ${url}`));
            return;
          }
          const next = new URL(res.headers.location, url).toString();
          requestHtml(next, redirectsLeft - 1).then(resolve, reject);
          return;
        }

        // Блокировка IP: тело читаем не нужно, но его надо осушить
        if (status === 403 || status === 429 || status === 439) {
          res.resume();
          const err = new Error(`Авито вернул ${status} для ${url}`);
          err.status = status;
          reject(err);
          return;
        }

        if (status < 200 || status >= 400) {
          res.resume();
          const err = new Error(`Авито вернул HTTP ${status} для ${url}`);
          err.status = status;
          reject(err);
          return;
        }

        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > 5 * 1024 * 1024) {
            req.destroy(new Error('Слишком большой ответ'));
          }
        });
        res.on('end', () => resolve({ status, body }));
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Таймаут ${config.httpTimeoutMs} мс при загрузке ${url}`));
    });
    req.on('error', (err) => {
      if (err.status) {
        reject(err);
        return;
      }
      // Обрыв соединения под баном Авито (socket hang up, ECONNRESET) —
      // помечаем как блокировку, чтобы работал backoff
      const netErr = new Error(`Ошибка сети при загрузке ${url}: ${err.message}`);
      netErr.status = 0;
      netErr.code = err.code;
      reject(netErr);
    });
  });
}

/**
 * Загружает страницу товара и извлекает название и цену.
 * @param {string} url URL страницы товара.
 * @returns {Promise<{title: string|null, price: number}>} Промис с названием и ценой.
 * @throws {Error} Если не удалось загрузить страницу или извлечь цену.
 */
async function fetchItemData(url) {
  const { body } = await requestHtml(url);

  // QRATOR под баном отдаёт HTTP 200 с HTML-заглушкой
  // «Доступ ограничен: проблема с IP». Без этой проверки такая страница
  // выглядела бы как «страница без цены» — обычная ошибка данных, и
  // backoff с circuit breaker не включились бы.
  if (api.isBlockedPage(body)) {
    const err = new Error(`Доступ ограничен: проблема с IP (заглушка QRATOR для ${url})`);
    err.status = 429;
    throw err;
  }

  const $ = cheerio.load(body);
  const title =
    $('[data-marker="item-title"]').first().text().trim() ||
    $('title').first().text().trim() ||
    null;

  const price = extractPriceFromPage($);
  if (!price) {
    const err = new Error(`Не удалось извлечь цену из страницы: ${url}`);
    err.status = 200;
    err.noPrice = true;
    throw err;
  }
  return { title, price };
}

module.exports = {
  fetchItemData,
  extractPriceFromHtml,
  extractPriceFromPage,
  parsePrice,
};
