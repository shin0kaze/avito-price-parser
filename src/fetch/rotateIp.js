// Ротация исходящего IP через Amnezia Premium.
//
// Зачем: замерено, что антибот Авито (QRATOR) ведёт частотный лимит
// по паре «исходящий IP + User-Agent». Один IP держит примерно 5–10
// запросов, потом 429; окно восстановления ≈ 7–8 минут.
//
// Смена IP снимает блокировку мгновенно (проверено: NL-IP дал 200
// сразу после исчерпания RU-IP).
//
// Механика: запрос к gateway Amnezia (v1/config) за конфигом нужной
// страны → запуск локального Xray с этим конфигом на SOCKS5-порту.
// Всё это делает вспомогательная утилита rawpost (libagw, Go) и сам Xray.
//
// Утилиты: RAWPOST_PATH (rawpost), XRAY_PATH (xray), RAWPOST_OUTPUT
// (файл с расшифрованным ответом).

const { execFile, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const config = require('../config');

const RAWPOST_PATH = process.env.AVITO_ROTATE_RAWPOST || '/tmp/agwclient/raw/rawpost';
const XRAY_PATH = process.env.AVITO_ROTATE_XRAY || '/tmp/xray/xray';
const RAWPOST_OUTPUT = process.env.AVITO_ROTATE_OUTPUT || '/tmp/agw_decrypted.json';
// Каталог с заведомо рабочими конфигами Xray по странам. Нужен потому,
// что формат ответа gateway Amnezia может измениться (замерено: после
// обновления gateway отдавал один и тот же нерабочий адрес для всех стран
// и конфиги без outbound-а proxy-relay). Рабочие конфиги из кэша
// продолжают работать, поэтому при отказе gateway берём их оттуда.
const CONFIG_CACHE_DIR = process.env.AVITO_ROTATE_CONFIG_CACHE
  || path.join(os.homedir(), '.local/share/amnezia-proxy/configs');
const GATEWAYS = [
  'https://apple.beaconusercontent.com',
  'https://www2.cloudrusercontent.com',
];

// Список стран для ротации. Проверены вживую: дают 200 application/json
// на неисчерпанном IP. NL и DE исключены — на момент проверки их серверы
// Amnezia отдавали нерабочий конфиг (единый адрес 45.67.210.167 без
// outbound-а proxy-relay), а рабочих конфигов для них в кэше нет.
const DEFAULT_COUNTRIES = ['pl', 'fr', 'se', 'cz', 'ru', 'fi'];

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
 * Определяет pid процесса, который слушает указанный порт.
 *
 * Это надёжный признак того, что именно новый туннель встал на порт:
 * если портом владеет процесс с нашим конфигом — Xray поднялся успешно,
 * даже если exit IP совпал (та же страна, тот же сервер).
 *
 * @param {number} port Порт.
 * @returns {number|null} pid или null.
 */
function portOwnerPid(port) {
  try {
    // fuser пишет pid в stderr, а не в stdout.
    const out = execFileSync('fuser', ['-n', 'tcp', String(port)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const pid = parseInt(out.trim().split(/\s+/)[0], 10);
    return Number.isFinite(pid) ? pid : null;
  } catch (err) {
    return null;
  }
}

/**
 * Возвращает путь к конфигурации, с которым запущен указанный процесс.
 * @param {number} pid pid процесса.
 * @returns {string|null} Путь к конфигу или null.
 */
function xrayConfigPathOf(pid) {
  try {
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
    const cfgIndex = cmdline.indexOf('-c');
    if (cfgIndex !== -1 && cmdline[cfgIndex + 1]) return cmdline[cfgIndex + 1];
    return null;
  } catch (err) {
    return null;
  }
}

/**
 * Решает, считать ли ротацию успешной, когда exit IP не изменился.
 *
 * Совпадение IP бывает двух видов:
 *  - мы вернулись на тот же сервер (та же страна) — туннель поднялся,
 *    и это закономерно;
 *  - новый туннель не встал на порт (гонка) — порт держит старый процесс.
 *
 * @param {string|null} previousExitIp Exit IP до ротации.
 * @param {string|null} exitIp Exit IP после ротации.
 * @param {boolean} newTunnelOwnsPort Владеет ли портом новый туннель.
 * @returns {boolean} true, если ротация успешна.
 */
function isSameServerRotation(previousExitIp, exitIp, newTunnelOwnsPort) {
  if (!previousExitIp || !exitIp || previousExitIp !== exitIp) return true;
  return Boolean(newTunnelOwnsPort);
}

/**
 * Путь к кэшированному конфигу страны.
 * @param {string} country Код страны.
 * @returns {string} Путь к файлу.
 */
function cachedConfigPath(country) {
  return path.join(CONFIG_CACHE_DIR, `${country}.json`);
}

/**
 * Сохраняет рабочий конфиг в кэш (чтобы использовать при отказе gateway).
 * @param {string} country Код страны.
 * @param {string} configPath Путь к рабочему конфигу.
 */
function saveToConfigCache(country, configPath) {
  try {
    if (!fs.existsSync(configPath)) return;
    fs.mkdirSync(CONFIG_CACHE_DIR, { recursive: true });
    fs.copyFileSync(configPath, cachedConfigPath(country));
  } catch (err) {
    // Кэш — вспомогательная страховка, его недоступность не должна ломать ротацию.
  }
}

/**
 * Читает конфиг страны из кэша.
 * @param {string} country Код страны.
 * @returns {string|null} JSON-строка конфига или null.
 */
function readCachedConfig(country) {
  try {
    const p = cachedConfigPath(country);
    if (!fs.existsSync(p)) return null;
    return fs.readFileSync(p, 'utf8');
  } catch (err) {
    return null;
  }
}

/**
 * Останавливает прежний Xray и поднимает новый.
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

  // Собираем кандидатов: сначала свежий конфиг от gateway, затем
  // кэшированный. Формат ответа gateway может измениться и прийти
  // нерабочим (замерено: единый нерабочий адрес для всех стран).
  const candidates = [];

  const answer = await fetchGatewayConfig(country, protocol);
  if (answer) {
    try {
      const cfg = decodeConfig(answer);
      const { xrayConfig, hostName } = extractXrayConfig(cfg);
      if (xrayConfig) {
        const parsed = JSON.parse(xrayConfig);
        for (const inbound of parsed.inbounds || []) {
          if (inbound.port === 10808) inbound.port = port;
        }
        parsed.log = { ...(parsed.log || {}), loglevel: 'error' };
        candidates.push({
          source: 'gateway',
          hostName,
          configPath: `/tmp/xray-rotated-${country}.json`,
          content: JSON.stringify(parsed, null, 1),
        });
      }
    } catch (err) {
      // Не смогли разобрать ответ gateway — попробуем кэш.
    }
  }

  const cached = readCachedConfig(country);
  if (cached) {
    let parsed = null;
    try {
      parsed = JSON.parse(cached);
    } catch (err) {
      parsed = null;
    }
    if (parsed) {
      for (const inbound of parsed.inbounds || []) {
        if (inbound.port === 10808) inbound.port = port;
      }
      parsed.log = { ...(parsed.log || {}), loglevel: 'error' };
      candidates.push({
        source: 'cache',
        hostName: null,
        configPath: `/tmp/xray-rotated-${country}.json`,
        content: JSON.stringify(parsed, null, 1),
      });
    }
  }

  if (!candidates.length) {
    return { ok: false, country, exitIp: null, reason: 'не удалось получить конфиг у gateway' };
  }

  let lastReason = 'не удалось получить конфиг у gateway';
  for (const candidate of candidates) {
    fs.writeFileSync(candidate.configPath, candidate.content);
    const result = await startTunnel(candidate, country, port, xrayPath);
    if (result.ok) {
      if (candidate.source === 'gateway') saveToConfigCache(country, candidate.configPath);
      setCurrentCountry(country);
      return result;
    }
    lastReason = `${candidate.source}: ${result.reason}`;
  }
  return { ok: false, country, exitIp: null, reason: lastReason };
}

/**
 * Останавливает текущий Xray, поднимает новый по указанному конфигу
 * и проверяет, что туннель действительно заработал.
 *
 * @param {Object} candidate Кандидат конфига.
 * @param {string} candidate.configPath Путь, куда записан конфиг.
 * @param {string} candidate.content JSON конфига.
 * @param {string} country Код страны.
 * @param {number} port SOCKS5-порт.
 * @param {string} xrayPath Путь к бинарнику Xray.
 * @returns {Promise<{ok: boolean, country: string, exitIp: string|null, reason?: string}>}
 */
async function startTunnel(candidate, country, port, xrayPath) {
  const { configPath } = candidate;

  // Запоминаем текущий конфиг, чтобы вернуться на него, если новый
  // туннель не поднимется: иначе парсер остался бы без прокси.
  let previousConfigPath = null;
  try {
    const pid = execFileSync('pgrep', ['-f', 'xray run -c'], { encoding: 'utf8' })
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)[0];
    if (pid) previousConfigPath = xrayConfigPathOf(pid);
  } catch (err) {
    previousConfigPath = null;
  }

  // Запоминаем IP до ротации: после старки нельзя доверять, что новый
  // туннель действительно занял порт (замерено: при гонке за порт probe
  // уходил через старый Xray, и «ротация» не меняла IP).
  const previousExitIp = await probeExitIp(port);

  // Останавливаем прежний Xray и поднимаем новый.
  await new Promise((resolve) => {
    execFile('pkill', ['-f', 'xray run'], () => resolve());
  });

  // Ждём, пока старый процесс освободит порт. Иначе новый Xray не сможет
  // его занять (замерено: при гонке порт оставался за старым, и probe
  // уходил через старый туннель).
  await waitForPortFree(port);
  await new Promise((resolve) => setTimeout(resolve, 1500));

  const child = require('child_process').spawn(xrayPath, ['run', '-c', configPath], {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  // Туннель поднимается не мгновенно: замерено, что 2.5 с не хватало —
  // порт уже слушал, но соединение ещё не устанавливалось.
  await new Promise((resolve) => setTimeout(resolve, 3000));

  // Пробуем определить exit IP несколько раз: первый запрос может
  // упасть, пока туннель прогревается.
  let exitIp = null;
  for (let attempt = 0; attempt < 4 && !exitIp; attempt++) {
    exitIp = await probeExitIp(port);
    if (!exitIp) await new Promise((resolve) => setTimeout(resolve, 4000));
  }
  if (!exitIp) {
    // Откат на предыдущий рабочий туннель — иначе парсер останется без прокси.
    if (previousConfigPath && fs.existsSync(previousConfigPath)) {
      const restore = require('child_process').spawn(xrayPath, ['run', '-c', previousConfigPath], {
        detached: true,
        stdio: 'ignore',
      });
      restore.unref();
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }
    return { ok: false, country, exitIp: null, reason: 'туннель не поднялся' };
  }
  if (previousExitIp && previousExitIp === exitIp) {
    // Exit IP не изменился. Это допустимо, если мы вернулись на тот же
    // сервер (та же страна) — тогда IP совпадает закономерно. Проверяем
    // это по владельцу порта: если портом владеет процесс с НАШИМ новым
    // конфигом — туннель поднялся успешно. Если же порт держит старый
    // процесс — новый Xray не встал (гонка), и ротация бесполезна.
    const ownerPid = portOwnerPid(port);
    const ownerConfig = ownerPid ? xrayConfigPathOf(ownerPid) : null;
    const newTunnelOwnsPort = Boolean(ownerPid) && ownerConfig === configPath;
    if (!isSameServerRotation(previousExitIp, exitIp, newTunnelOwnsPort)) {
      return { ok: false, country, exitIp, reason: `IP не сменился (${exitIp})` };
    }
  }
  return { ok: true, country, exitIp };
}

/**
 * Ждёт, пока порт освободится (прежний Xray завершился).
 * @param {number} port Порт.
 * @param {number} [timeoutMs] Сколько ждать максимум.
 * @returns {Promise<boolean>} true, если порт освободился.
 */
function waitForPortFree(port, timeoutMs = 15000) {
  const net = require('net');
  const deadline = Date.now() + timeoutMs;

  return new Promise((resolve) => {
    const check = () => {
      const socket = net.connect(port, '127.0.0.1');
      let settled = false;
      const finish = (free) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (free) resolve(true);
        else if (Date.now() > deadline) resolve(false);
        else setTimeout(check, 500);
      };
      socket.setTimeout(800);
      socket.once('connect', () => finish(false));
      socket.once('timeout', () => finish(true));
      socket.once('error', () => finish(true));
      socket.connect(port, '127.0.0.1');
    };
    check();
  });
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
 * Текущая страна прокси. Хранится, чтобы каждая ротация уходила с текущей
 * страны, а не возвращалась в одну и ту же (иначе исчерпанный IP
 * выбирается снова и снова).
 */
let currentCountry = null;

/**
 * Подбирает страну для ротации: перебирает список, пропуская текущую.
 * @param {string} [fromCountry] Страна, из которой уходим (если известна).
 * @param {string[]} [countries] Список стран.
 * @returns {string} Код следующей страны.
 */
function nextCountry(fromCountry, countries = DEFAULT_COUNTRIES) {
  const list = countries && countries.length ? countries : DEFAULT_COUNTRIES;
  const start = fromCountry || currentCountry;
  if (!start) return list[0];
  const index = list.indexOf(start);
  // Если текущей страны нет в списке — берём первую.
  if (index === -1) return list[0];
  return list[(index + 1) % list.length];
}

/**
 * Текущая страна прокси (после последней успешной ротации).
 * @returns {string|null} Код страны или null.
 */
function getCurrentCountry() {
  return currentCountry;
}

/**
 * Запоминает текущую страну (после успешной ротации).
 * @param {string|null} country Код страны.
 */
function setCurrentCountry(country) {
  currentCountry = country || null;
}

module.exports = {
  DEFAULT_COUNTRIES,
  decodeConfig,
  extractXrayConfig,
  fetchGatewayConfig,
  rotateToCountry,
  probeExitIp,
  waitForPortFree,
  nextCountry,
  getCurrentCountry,
  setCurrentCountry,
  isSameServerRotation,
  portOwnerPid,
  xrayConfigPathOf,
  cachedConfigPath,
  readCachedConfig,
  saveToConfigCache,
  startTunnel,
};
