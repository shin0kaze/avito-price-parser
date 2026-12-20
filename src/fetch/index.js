// Единая точка загрузки данных товара.
//
// Режимы (FETCH_MODE в .env):
//   api   — мобильный API Авито (основной, по умолчанию)
//   html  — разбор HTML-разметки (запасной)
//   auto  — сначала API, при неудаче пробуем HTML
//
// Контракт функции одинаков для всех режимов:
//   fetchItemData(url) -> { title, price, ... }

const config = require('../config');
const api = require('./api');
const html = require('./html');
const rotateIp = require('./rotateIp');
const { CircuitBreaker, RateLimiter, computeBackoff } = require('./backoff');

// Ошибки, при которых переключение на другой режим бессмысленно:
// товар удалён, ID неверен, IP заблокирован.
const FATAL_STATUSES = new Set([404]);

class FetchError extends Error {
  constructor(message, status, cause) {
    super(message);
    this.name = 'FetchError';
    this.status = status;
    this.cause = cause;
  }
}

/**
 * Определяет, является ли ошибка блокировкой IP.
 * @param {Error} err Ошибка загрузки.
 * @returns {boolean} true, если IP заблокирован (403/429/439).
 */
function isBlockedError(err) {
  if (!err) return false;
  if (err.status === 403 || err.status === 429 || err.status === 439) return true;
  // Обрыв соединения под баном Авито (socket hang up, ECONNRESET) —
  // это тоже блокировка, иначе backoff не включится
  if (err.status === 0 && err.code && err.code !== 'ETIMEDOUT') return true;
  if (err.cause && err.cause.status) {
    return err.cause.status === 403 || err.cause.status === 429 || err.cause.status === 439;
  }
  return false;
}

/**
 * Меняет исходящий IP после 429: перебирает страны по списку и
 * переключает локальный прокси Amnezia.
 *
 * @returns {Promise<{ok: boolean, country: string|null, exitIp: string|null, reason?: string}>}
 */
async function rotateIpAfterRateLimit() {
  const countries = config.rotateIpCountries && config.rotateIpCountries.length
    ? config.rotateIpCountries
    : rotateIp.DEFAULT_COUNTRIES;
  const maxAttempts = Math.max(1, config.rotateIpMaxAttempts || 1);

  for (let i = 0; i < maxAttempts; i++) {
    // Уходим с текущей страны, иначе повторно выберется тот же
    // исчерпанный IP.
    const country = rotateIp.nextCountry(null, countries);
    let result;
    try {
      result = await rotateIp.rotateToCountry(country);
    } catch (err) {
      result = { ok: false, country, exitIp: null, reason: err.message };
    }
    if (result && result.ok) return result;
    // Страна не поднялась — следующая попытка уйдёт дальше по кругу.
    rotateIp.setCurrentCountry(country);
  }
  return { ok: false, country: rotateIp.getCurrentCountry(), exitIp: null, reason: 'ротация не удалась' };
}

/**
 * Загружает данные товара выбранным способом.
 *
 * @param {string} url URL товара на Авито.
 * @param {Object} [options] Опции.
 * @param {string} [options.mode] Режим: api | html | auto.
 * @param {CircuitBreaker} [options.breaker] Circuit breaker для учёта блокировок.
 * @param {RateLimiter} [options.limiter] Ограничитель частоты запросов.
 * @returns {Promise<{title: string|null, price: number, itemId: number|null, source: string}>}
 * @throws {FetchError} Если все режимы исчерпаны.
 */
async function fetchItemData(url, options = {}) {
  const mode = options.mode || config.fetchMode || 'api';
  const breaker = options.breaker || null;
  const limiter = options.limiter || null;

  if (breaker && breaker.isOpen) {
    throw new FetchError(
      `Circuit breaker разомкнут: канал заблокирован, ждать ${Math.ceil(breaker.remainingCooldownMs / 1000)} сек`,
      429
    );
  }

  if (limiter && !limiter.canRequest()) {
    throw new FetchError(
      `Достигнут лимит запросов (${limiter.maxRequests} за окно), ждать ${Math.ceil(limiter.retryAfterMs / 1000)} сек`,
      429
    );
  }

  const attemptApi = async () => {
    const data = await api.fetchItemData(url, {
      timeoutMs: config.httpTimeoutMs,
      // Повтор без паузы: ждать окно восстановления (7-8 мин) накладно,
      // смена IP выполняется в rotateIpAfterRateLimit, а ожидание —
      // fallback после неудачной ротации.
      rateLimitRetries: config.rateLimitRetries,
      rateLimitDelayMs: 0,
    });
    return { ...data, source: 'api' };
  };

  const attemptHtml = async () => {
    const data = await html.fetchItemData(url);
    return { ...data, itemId: api.extractItemId(url), source: 'html' };
  };

  const order = mode === 'html' ? [attemptHtml] : mode === 'api' ? [attemptApi] : [attemptApi, attemptHtml];

  let lastError = null;
  for (const attempt of order) {
    try {
      if (limiter) limiter.record();
      const result = await attempt();
      if (breaker) breaker.recordSuccess();
      return result;
    } catch (err) {
      lastError = err;
      if (isBlockedError(err)) {
        if (breaker) breaker.recordBlocked();
      } else if (breaker) {
        breaker.recordError();
      }
      // 404 и подобные — переключать режим бессмысленно
      if (err.status && FATAL_STATUSES.has(err.status)) break;
    }
  }

  // 429: исчерпан лимит по паре «IP + User-Agent». Если включена
  // авто-ротация — меняем
  // исходящий IP через Amnezia и пробуем снова (смена IP снимает бан
  // мгновенно, ждать окно в 7–8 минут не нужно).
  if (lastError && lastError.status === 429 && config.rotateIpOnRateLimit) {
    const rotated = await rotateIpAfterRateLimit();
    if (rotated.ok) {
      try {
        if (limiter) limiter.record();
        const result = await attemptApi();
        if (breaker) breaker.recordSuccess();
        return result;
      } catch (err) {
        lastError = err;
        if (isBlockedError(err) && breaker) breaker.recordBlocked();
      }
    }
  }

  // Ротация недоступна или не помогла — ждём окно восстановления лимита
  // (≈ 7–8 минут) и делаем последнюю попытку.
  if (lastError && lastError.status === 429 && config.rateLimitRetries > 0) {
    const delayMs = config.rateLimitRetryDelayMs;
    if (delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      try {
        if (limiter) limiter.record();
        const result = await attemptApi();
        if (breaker) breaker.recordSuccess();
        return result;
      } catch (err) {
        lastError = err;
        if (isBlockedError(err) && breaker) breaker.recordBlocked();
      }
    }
  }

  throw new FetchError(
    lastError ? lastError.message : 'Не удалось загрузить товар',
    lastError ? lastError.status : undefined,
    lastError
  );
}

module.exports = {
  fetchItemData,
  FetchError,
  isBlockedError,
  computeBackoff,
  CircuitBreaker,
  RateLimiter,
  rotateIpAfterRateLimit,
  api,
  html,
  rotateIp,
};
