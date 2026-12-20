// Тесты модуля ротации IP (src/fetch/rotateIp.js).
//
// Сетевых вызовов здесь нет: проверяются чистые функции разбора конфига
// и подбора следующей страны.

const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');
const rotateIp = require('../src/fetch/rotateIp');

/**
 * Собирает ответ gateway в формате vpn://<base64url>, как это делает Amnezia.
 */
function buildAnswer(payload) {
  const json = Buffer.from(JSON.stringify(payload), 'utf8');
  const compressed = zlib.deflateSync(json);
  const header = Buffer.from([0, 0, 0, 0]);
  const b64 = Buffer.concat([header, compressed])
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return { config: `vpn://${b64}`, http_status: 201 };
}

test('decodeConfig: разбирает конфиг из vpn:// base64url', () => {
  const payload = {
    hostName: 'nl.example.net',
    containers: [{ xray: { last_config: '{"inbounds":[]}' } }],
  };
  const decoded = rotateIp.decodeConfig(buildAnswer(payload));
  assert.strictEqual(decoded.hostName, 'nl.example.net');
  assert.strictEqual(decoded.containers[0].xray.last_config, '{"inbounds":[]}');
});

test('decodeConfig: бросает ошибку на мусоре', () => {
  assert.throws(() => rotateIp.decodeConfig({ config: 'vpn://ZZZZ' }));
});

test('extractXrayConfig: достаёт xray-конфиг из контейнера', () => {
  const cfg = {
    hostName: 'de.example.net',
    containers: [
      { wireguard: { config: '{}' } },
      { xray: { last_config: '{"outbounds":[]}', port: 10808 } },
    ],
  };
  const result = rotateIp.extractXrayConfig(cfg);
  assert.strictEqual(result.xrayConfig, '{"outbounds":[]}');
  assert.strictEqual(result.hostName, 'de.example.net');
});

test('extractXrayConfig: возвращает null, если xray-контейнера нет', () => {
  const result = rotateIp.extractXrayConfig({ containers: [{ wireguard: {} }] });
  assert.strictEqual(result.xrayConfig, null);
});

test('extractXrayConfig: не падает на пустом конфиге', () => {
  const result = rotateIp.extractXrayConfig({});
  assert.strictEqual(result.xrayConfig, null);
});

test('nextCountry: переключает на следующую страну по кругу', () => {
  const list = ['nl', 'ru', 'de'];
  assert.strictEqual(rotateIp.nextCountry('nl', list), 'ru');
  assert.strictEqual(rotateIp.nextCountry('ru', list), 'de');
  assert.strictEqual(rotateIp.nextCountry('de', list), 'nl');
});

test('nextCountry: неизвестная страна → первая из списка', () => {
  assert.strictEqual(rotateIp.nextCountry('zz', ['nl', 'ru']), 'nl');
});

test('nextCountry: без явной страны берётся следующая после текущей', () => {
  // Без состояния модуля — первая из списка.
  rotateIp.setCurrentCountry(null);
  assert.strictEqual(rotateIp.nextCountry(null, ['nl', 'ru', 'de']), 'nl');

  // Состояние задано — уходим с текущей страны, а не возвращаемся в неё.
  rotateIp.setCurrentCountry('nl');
  assert.strictEqual(rotateIp.nextCountry(null, ['nl', 'ru', 'de']), 'ru');
  assert.strictEqual(rotateIp.getCurrentCountry(), 'nl');

  rotateIp.setCurrentCountry(null);
});

test('nextCountry: после неудачной ротации следующая попытка идёт дальше', () => {
  rotateIp.setCurrentCountry('nl');
  const first = rotateIp.nextCountry(null, ['nl', 'ru', 'de']);
  rotateIp.setCurrentCountry(first);
  const second = rotateIp.nextCountry(null, ['nl', 'ru', 'de']);
  assert.notStrictEqual(second, first, 'нельзя повторно выбирать ту же страну');
  rotateIp.setCurrentCountry(null);
});

test('nextCountry: пустой список → дефолтный список', () => {
  const next = rotateIp.nextCountry(null, []);
  assert.strictEqual(next, rotateIp.DEFAULT_COUNTRIES[0]);
});

test('isSameServerRotation: IP совпал, портом владеет новый туннель — успех', () => {
  // Тот же сервер (та же страна): IP совпадает закономерно, а порт
  // действительно занят нашим новым Xray.
  assert.strictEqual(rotateIp.isSameServerRotation('1.2.3.4', '1.2.3.4', true), true);
});

test('isSameServerRotation: IP совпал, порт держит старый Xray — гонка', () => {
  // Новый туннель не встал на порт: владелец порта — прежний процесс.
  assert.strictEqual(rotateIp.isSameServerRotation('1.2.3.4', '1.2.3.4', false), false);
});

test('isSameServerRotation: IP сменился — ротация успешна в любом случае', () => {
  assert.strictEqual(rotateIp.isSameServerRotation('1.2.3.4', '5.6.7.8', false), true);
  assert.strictEqual(rotateIp.isSameServerRotation(null, '5.6.7.8', false), true);
  assert.strictEqual(rotateIp.isSameServerRotation('1.2.3.4', null, false), true);
});

test('portOwnerPid: находит процесс, слушающий порт', () => {
  const pid = rotateIp.portOwnerPid(10808);
  assert.ok(pid, 'порт 10808 должен кем-то слушаться');
  assert.ok(pid > 0);
});

test('xrayConfigPathOf: достаёт путь к конфигу из cmdline процесса', () => {
  const pid = rotateIp.portOwnerPid(10808);
  const configPath = rotateIp.xrayConfigPathOf(pid);
  assert.ok(configPath, 'у процесса должен быть аргумент -c');
  assert.match(configPath, /\.json$/);
});

test('xrayConfigPathOf: для несуществующего pid возвращает null', () => {
  assert.strictEqual(rotateIp.xrayConfigPathOf(999999), null);
});

test('readCachedConfig: отдаёт конфиг из кэша, если он есть', () => {
  // Кэш может быть пустым — тогда ожидаем null, а не исключение.
  const cached = rotateIp.readCachedConfig('ru');
  if (cached !== null) {
    const parsed = JSON.parse(cached);
    assert.ok(Array.isArray(parsed.outbounds));
  }
});
