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
  assert.strictEqual(rotateIp.nextCountry(null, ['nl', 'ru']), 'nl');
});

test('nextCountry: пустой список → дефолтный список', () => {
  const next = rotateIp.nextCountry(null, []);
  assert.strictEqual(next, rotateIp.DEFAULT_COUNTRIES[0]);
});
