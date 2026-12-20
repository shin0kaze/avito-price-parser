// Конфигурация приложения.
// Значения берутся из переменных окружения (файл .env).

require('dotenv').config();

/**
 * Читает целое число из переменной окружения с запасным значением.
 * @param {string} name Имя переменной.
 * @param {number} fallback Значение по умолчанию.
 * @returns {number} Значение переменной или fallback.
 */
function envInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Читает число с плавающей точкой из переменной окружения.
 * @param {string} name Имя переменной.
 * @param {number} fallback Значение по умолчанию.
 * @returns {number} Значение переменной или fallback.
 */
function envFloat(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

module.exports = {
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    chatId: process.env.TELEGRAM_CHAT_ID || '',
  },

  // Интервал между полными циклами проверки (в минутах)
  checkIntervalMinutes: envInt('CHECK_INTERVAL_MINUTES', 60),

  // Минимальная пауза между HTTP-запросами к Авито (в мс).
  // Замерено: 15 с даёт ~2 успеха из 8 запросов, 45 с — ~2 из 6.
  // Дефолт 30 с — рабочий компромисс между свежестью и блокировками.
  minRequestDelayMs: envInt('MIN_REQUEST_DELAY_SEC', 30) * 1000,

  // Дополнительная случайная пауза (в мс)
  maxRandomDelayMs: envInt('MAX_REQUEST_DELAY_SEC', 15) * 1000,

  // Таймаут HTTP-запроса (в мс)
  httpTimeoutMs: envInt('HTTP_TIMEOUT_MS', 15000),

  // Способ загрузки данных: api | html | auto
  fetchMode: (process.env.FETCH_MODE || 'api').toLowerCase(),

  // URL прокси для выхода к Авито. Пусто — работа напрямую.
  // Поддерживаются схемы: http://, https://, socks5://, socks5h://.
  // Пример: http://user:pass@host:port или socks5://host:1080
  proxyUrl: process.env.AVITO_PROXY_URL || '',

  // Минимальный процент скидки для уведомления (0 — уведомлять о любом падении)
  minDiscountPercent: envFloat('MIN_DISCOUNT_PERCENT', 0),

  // Backoff: базовая пауза при блокировке и её потолок (в мс)
  backoffBaseMs: envInt('BACKOFF_BASE_MS', 15000),
  backoffMaxMs: envInt('BACKOFF_MAX_MS', 30 * 60 * 1000),

  // Circuit breaker: сколько отказов подряд размыкает канал и на сколько
  circuitBreakerThreshold: envInt('CIRCUIT_BREAKER_THRESHOLD', 3),
  circuitBreakerCooldownMs: envInt('CIRCUIT_BREAKER_COOLDOWN_MS', 60 * 60 * 1000),

  // Ограничитель частоты: максимум запросов к Авито за окно
  rateLimitMaxRequests: envInt('RATE_LIMIT_MAX_REQUESTS', 60),
  rateLimitWindowMs: envInt('RATE_LIMIT_WINDOW_MS', 60 * 60 * 1000),

  // Уведомлять владельца, если канал Авито заблокирован
  notifyOnBlocked: process.env.NOTIFY_ON_BLOCKED !== '0',

  // Повторы при 429 (частотный лимит Авито считается по паре «IP + User-Agent»).
  // Замерено: окно восстановления ≈ 7–8 минут, поэтому по умолчанию одна
  // попытка через 90 с; при неудаче дальше работает backoff в index.js.
  // Сколько раз подряд перебрать User-Agent при 429, прежде чем менять IP.
  // Замерено: лимит считается по паре IP+UA, поэтому перебор пула
  // (7 UA) часто снимает бан без смены IP.
  rateLimitRetries: envInt('RATE_LIMIT_RETRIES', 6),
  rateLimitRetryDelayMs: envInt('RATE_LIMIT_RETRY_DELAY_SEC', 90) * 1000,

  // Авто-ротация исходящего IP через Amnezia при 429.
  // Замерено: лимит Авито считается по паре «IP + User-Agent», окно
// восстановления ≈ 7–8 минут; смена IP снимает блокировку мгновенно.
  rotateIpOnRateLimit: process.env.AVITO_ROTATE_IP_ON_429 !== '0',
  // NL и DE исключены: их серверы Amnezia отдают нерабочий конфиг
  // (единый адрес без outbound-а proxy-relay), рабочих конфигов нет.
  rotateIpCountries: (process.env.AVITO_ROTATE_COUNTRIES || 'pl,fr,se,cz,ru,fi')
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .filter(Boolean),
  rotateIpMaxAttempts: envInt('AVITO_ROTATE_MAX_ATTEMPTS', 2),

  // Путь к файлу базы данных SQLite
  dbPath: require('path').join(__dirname, '..', 'data', 'tracked.db'),

  // Заголовки, имитирующие обычный браузер (для HTML-режима)
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
    'Cache-Control': 'no-cache',
  },
};
