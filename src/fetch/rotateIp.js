// Ротация исходящего IP через Amnezia Premium.
//
// Зачем: замерено, что антибот Авито (QRATOR) считает частотный лимит
// по исходящему IP. Один IP держит примерно 5–10 запросов, потом 429;
// окно восстановления ≈ 7–8 минут. Смена User-Agent и куки не помогают.
//
// Но смена IP снимает блокировку мгновенно (проверено: NL-IP дал 200
// сразу после исчерпания RU-IP).
//
// Механика: запрос к gateway Amnezia (v1/config) за конфигом нужной
// страны → запуск локального Xray с этим конфигом на SOCKS5-порту.
// Всё это делает вспомогательная утилита rawpost (libagw, Go) и сам Xray.
//
// Утилиты: RAWPOST_PATH (rawpost), XRAY_PATH (xray), RAWPOST_OUTPUT
// (файл с расшифрованным ответом).

const { execFile } = require('child_process');
const fs = require('fs');
const zlib = require('zlib');

const config = require('../config');

const RAWPOST_PATH = process.env.AVITO_ROTATE_RAWPOST || '/tmp/agwclient/raw/rawpost';
const XRAY_PATH = process.env.AVITO_ROTATE_XRAY || '/tmp/xray/xray';
const RAWPOST_OUTPUT = process.env.AVITO_ROTATE_OUTPUT || '/tmp/agw_decrypted.json';
const GATEWAYS = [
  'https://apple.beaconusercontent.com',
  'https://www2.cloudrusercontent.com',
];

// Список стран для ротации. Порядок — по убыванию «свежести»:
// первые используются чаще.
const DEFAULT_COUNTRIES = ['nl', 'ru', 'de', 'fi', 'pl', 'fr', 'se', 'cz'];

/**
 * Декодирует конфиг из ответа gateway.
 *
 * Формат: `config` = `vpn://<base64url>`, после снятия префикса и
 * base64url-декодирования идёт 4 байта заголовка, дальше — zlib-данные
 * с JSON конфигурации.
 *
 * @param {Object} answer Расшифрованный ответ gateway.
 * @returns {Object} Разобранный JSON конфигурации.
 */
function decodeConfig(answer) {
  let payload = answer.config;
  if (payload.startsWith('vpn://')) payload = payload.slice('vpn://'.length);
  const raw = Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  const inflated = zlib.inflateSync(raw.subarray(4));
  return JSON.parse(inflated.toString('utf8'));
}

/**
 * Достаёт из конфигурации Xray-конфиг и имя сервера.
 * @param {Object} cfg Конфигурация сервера.
 * @returns {{xrayConfig: string|null, hostName: string|null}} Xray-конфиг и хост.
 */
function extractXrayConfig(cfg) {
  const containers = cfg.containers || [];
  for (const container of containers) {
    const xray = container.xray;
    if (xray && typeof xray === 'object' && xray.last_config) {
      return { xrayConfig: xray.last_config, hostName: cfg.hostName || null };
    }
  }
  return { xrayConfig: null, hostName: cfg.hostName || null };
}

/**
 * Запрашивает у gateway конфиг сервера для страны.
 * @param {string} country Код страны (например, 'nl').
 * @param {string} protocol Протокол ('vless' или 'awg').
 * @returns {Promise<Object|null>} Расшифрованный ответ или null.
 */
async function fetchGatewayConfig(country, protocol = 'vless') {
  for (const gateway of GATEWAYS) {
    const env = { ...process.env, BASE: gateway };
    try {
      await new Promise((resolve, reject) => {
        execFile(
          RAWPOST_PATH,
          [country, protocol],
          { env, timeout: 180000 },
          (err) => (err ? reject(err) : resolve())
        );
      });
    } catch (err) {
      continue;
    }

    let body;
    try {
      body = JSON.parse(fs.readFileSync(RAWPOST_OUTPUT, 'utf8'));
    } catch (err) {
      continue;
    }
    if (body && body.config) return body;
  }
  return null;
}

/**
 * Переключает локальный прокси на другую страну.
 *
 * Останавливает текущий Xray, получает конфиг новой страны, запускает
 * Xray заново на том же SOCKS5-порту.
 *
 * @param {string} country Код страны.
 * @param {Object} [options] Опции.
 * @param {string} [options.protocol] Протокол ('vless' по умолчанию).
 * @param {number} [options.port] SOCKS5-порт (по умолчанию 10808).
 * @param {string} [options.xrayPath] Путь к бинарнику Xray.
 * @returns {Promise<{ok: boolean, country: string, exitIp: string|null, reason?: string}>}
 */
async function rotateToCountry(country, options = {}) {
  const protocol = options.protocol || 'vless';
  const port = options.port || 10808;
  const xrayPath = options.xrayPath || XRAY_PATH;

  const answer = await fetchGatewayConfig(country, protocol);
  if (!answer) {
    return { ok: false, country, exitIp: null, reason: 'не удалось получить конфиг у gateway' };
  }

  let cfg;
  try {
    cfg = decodeConfig(answer);
  } catch (err) {
    return { ok: false, country, exitIp: null, reason: `не удалось декодировать конфиг: ${err.message}` };
  }

  const { xrayConfig, hostName } = extractXrayConfig(cfg);
  if (!xrayConfig) {
    return { ok: false, country, exitIp: null, reason: `нет xray-конфига для ${hostName || country}` };
  }

  const parsed = JSON.parse(xrayConfig);
  for (const inbound of parsed.inbounds || []) {
    if (inbound.port === 10808) inbound.port = port;
  }
  parsed.log = { ...(parsed.log || {}), loglevel: 'error' };

  const configPath = `/tmp/xray-rotated-${country}.json`;
  fs.writeFileSync(configPath, JSON.stringify(parsed, null, 1));

  // Останавливаем прежний Xray и поднимаем новый.
  await new Promise((resolve) => {
    execFile('pkill', ['-f', 'xray run'], () => resolve());
  });
  await new Promise((resolve) => setTimeout(resolve, 1500));

  const child = require('child_process').spawn(xrayPath, ['run', '-c', configPath], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  await new Promise((resolve) => setTimeout(resolve, 2500));

  const exitIp = await probeExitIp(port);
  if (!exitIp) {
    return { ok: false, country, exitIp: null, reason: 'туннель не поднялся' };
  }
  return { ok: true, country, exitIp };
}

/**
 * Определяет внешний IP через локальный SOCKS5-прокси.
 * @param {number} port SOCKS5-порт.
 * @returns {Promise<string|null>} Внешний IP или null.
 */
function probeExitIp(port = 10808) {
  return new Promise((resolve) => {
    execFile(
      'curl',
      ['-s', '--max-time', '40', '--socks5-hostname', `127.0.0.1:${port}`, 'https://api.ipify.org'],
      { timeout: 60000 },
      (err, stdout) => {
        const ip = (stdout || '').trim();
        resolve(ip && /^[0-9.]+$/.test(ip) ? ip : null);
      }
    );
  });
}

/**
 * Подбирает страну для ротации: перебирает список, пропуская текущую.
 * @param {string} currentCountry Текущая страна (если известна).
 * @param {string[]} [countries] Список стран.
 * @returns {string} Код следующей страны.
 */
function nextCountry(currentCountry, countries = DEFAULT_COUNTRIES) {
  const list = countries && countries.length ? countries : DEFAULT_COUNTRIES;
  if (!currentCountry) return list[0];
  const index = list.indexOf(currentCountry);
  return list[(index + 1) % list.length];
}

module.exports = {
  DEFAULT_COUNTRIES,
  decodeConfig,
  extractXrayConfig,
  fetchGatewayConfig,
  rotateToCountry,
  probeExitIp,
  nextCountry,
};
