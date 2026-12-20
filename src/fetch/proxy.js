// Поддержка выхода в интернет через прокси.
//
// Зачем: Авито банит IP (QRATOR, «Доступ ограничен: проблема с IP»).
// Ротация IP — единственный надёжный способ снять бан; паузы и смена
// заголовков помогают слабо (замерено: пауза 45 с ≈ пауза 15 с).
// Прокси с «другим» IP решает задачу без правки сетевого стека.
//
// Настройка: переменная окружения AVITO_PROXY_URL, например:
//   AVITO_PROXY_URL=http://user:pass@host:port
//   AVITO_PROXY_URL=socks5://user:pass@host:port
//   AVITO_PROXY_URL=socks5h://host:port   (DNS через прокси)
// Пустое значение или отсутствие переменной — работа напрямую.

const net = require('net');
const config = require('../config');

// Локальный прокси Amnezia Premium (Xray, SOCKS5). Включается в GUI:
// Настройки → Локальный прокси. Порт по умолчанию 10808.
let AMNEZIA_LOCAL_PROXY_PORTS = [10808];

// Кэш результата проверки: null — ещё не проверяли.
let amneziaProxyCache = null;

/**
 * @typedef {Object} ProxySettings
 * @property {string} [url] URL прокси в исходном виде.
 * @property {string} protocol Схема: 'http' | 'https' | 'socks' | 'socks5' | 'socks5h'.
 * @property {string} host Хост прокси.
 * @property {number} port Порт прокси.
 * @property {string} [username] Логин, если есть.
 * @property {string} [password] Пароль, если есть.
 * @property {boolean} remoteDns true, если DNS должен резолвиться прокси (socks5h).
 */

/**
 * Разбирает URL прокси на составные части.
 * @param {string} raw URL прокси.
 * @returns {ProxySettings|null} Разобранные настройки или null, если URL невалиден.
 */
function parseProxyUrl(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    return null;
  }

  const protocol = parsed.protocol.replace(':', '').toLowerCase();
  const supported = ['http', 'https', 'socks', 'socks4', 'socks5', 'socks5h'];
  if (!supported.includes(protocol)) return null;

  const port = parsed.port ? Number(parsed.port) : protocol.startsWith('socks') ? 1080 : 8080;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;

  return {
    url: trimmed,
    protocol,
    host: parsed.hostname,
    port,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    remoteDns: protocol === 'socks5h',
  };
}

/**
 * Возвращает настройки прокси из конфигурации.
 *
 * Если AVITO_PROXY_URL задан — берём его. Если не задан, пробуем локальный
 * прокси Amnezia (SOCKS5 на 127.0.0.1): он появляется, когда владелец
 * включил «Локальный прокси» в приложении Amnezia, и даёт выход через
 * выбранный сервер — то есть смену IP без настройки прокси вручную.
 *
 * @returns {Promise<ProxySettings|null>} Настройки прокси или null.
 */
async function getProxySettings() {
  const explicit = parseProxyUrl(config.proxyUrl);
  if (explicit) return explicit;
  return detectAmneziaLocalProxy();
}

/**
 * Проверяет, слушает ли локальный порт.
 * @param {number} port Порт.
 * @param {string} host Хост.
 * @param {number} timeoutMs Таймаут подключения.
 * @returns {Promise<boolean>} true, если порт принимает соединения.
 */
function isPortListening(port, host = '127.0.0.1', timeoutMs = 400) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(port, host);
  });
}

/**
 * Ищет локальный прокси Amnezia среди стандартных портов.
 * Результат кэшируется: прокси включается в GUI, и перезапускать бот
 * после каждого переключения не нужно.
 *
 * @param {boolean} [force] Перепроверить, игнорируя кэш.
 * @returns {Promise<ProxySettings|null>} Настройки прокси или null.
 */
async function detectAmneziaLocalProxy(force = false) {
  if (amneziaProxyCache && !force) return amneziaProxyCache;

  for (const port of AMNEZIA_LOCAL_PROXY_PORTS) {
    if (await isPortListening(port)) {
      // socks5h, а не socks5: DNS должен резолвиться на стороне прокси.
      // Замерено: локальный DNS отдаёт api.telegram.org как IPv6
      // (2001:67c:4e8:f004::9), а прямого IPv6-выхода у машины нет —
      // запрос падал с ENOTFOUND/таймаутом. Через прокси с
      // удалённым DNS тот же запрос отвечает нормально.
      amneziaProxyCache = {
        url: `socks5h://127.0.0.1:${port}`,
        protocol: 'socks5h',
        host: '127.0.0.1',
        port,
        username: undefined,
        password: undefined,
        remoteDns: true,
        isAmneziaLocal: true,
      };
      return amneziaProxyCache;
    }
  }

  amneziaProxyCache = null;
  return null;
}

/**
 * Создаёт агент для подключения через прокси.
 *
 * @param {ProxySettings|null} settings Настройки прокси. Если не переданы —
 *   берутся из конфигурации (асинхронно, поэтому передавайте явно).
 * @returns {import('http').Agent|null} Агент или null, если прокси не задан.
 */
function createProxyAgent(settings) {
  if (!settings) return null;

  const auth =
    settings.username !== undefined
      ? `${encodeURIComponent(settings.username)}:${encodeURIComponent(settings.password || '')}`
      : null;

  const scheme = settings.protocol === 'socks4' ? 'socks4' : settings.protocol === 'socks' ? 'socks5' : settings.protocol;

  try {
    if (scheme === 'http' || scheme === 'https') {
      const { HttpsProxyAgent } = require('https-proxy-agent');
      const proxyUrl = `${scheme}://${auth ? `${auth}@` : ''}${settings.host}:${settings.port}`;
      return new HttpsProxyAgent(proxyUrl);
    }

    const { SocksProxyAgent } = require('socks-proxy-agent');
    return new SocksProxyAgent(
      settings.remoteDns
        ? `socks5h://${auth ? `${auth}@` : ''}${settings.host}:${settings.port}`
        : `socks5://${auth ? `${auth}@` : ''}${settings.host}:${settings.port}`
    );
  } catch (err) {
    // Неверная схема или отсутствующий пакет — работаем напрямую,
    // чтобы поломка прокси не роняла весь парсер.
    return null;
  }
}

/**
 * Собирает опции для https.get/https.request с учётом прокси.
 *
 * @param {Object} [options] Базовые опции запроса.
 * @param {ProxySettings|null} settings Настройки прокси (получены заранее).
 * @returns {Object} Опции запроса, готовые к передаче в https.get.
 */
function withProxy(options = {}, settings = null) {
  const agent = createProxyAgent(settings);
  if (!agent) return options;
  return { ...options, agent };
}

/**
 * Короткое описание активного прокси для логов и уведомлений.
 * @param {ProxySettings|null} [settings] Настройки прокси.
 * @returns {string} Описание или 'нет', если прокси не настроен.
 */
function describeProxy(settings = null) {
  if (!settings) return 'нет';
  const auth = settings.username ? `${settings.username}:***@` : '';
  return `${settings.protocol}://${auth}${settings.host}:${settings.port}`;
}

module.exports = {
  // Getter, чтобы тесты могли подменить список портов.
  get AMNEZIA_LOCAL_PROXY_PORTS() {
    return AMNEZIA_LOCAL_PROXY_PORTS;
  },
  set AMNEZIA_LOCAL_PROXY_PORTS(ports) {
    AMNEZIA_LOCAL_PROXY_PORTS.length = 0;
    AMNEZIA_LOCAL_PROXY_PORTS.push(...ports);
  },
  parseProxyUrl,
  getProxySettings,
  detectAmneziaLocalProxy,
  isPortListening,
  createProxyAgent,
  withProxy,
  describeProxy,
};
