// Тесты модуля поддержки прокси.
//
// Прокси — основной способ обхода бана Авито по IP: парсер должен
// уметь ходить через http://, socks5:// и socks5h:// с авторизацией.

const test = require('node:test');
const assert = require('node:assert');
const proxy = require('../src/fetch/proxy');

test('parseProxyUrl: разбирает http-прокси без авторизации', () => {
  const s = proxy.parseProxyUrl('http://203.0.113.10:8080');
  assert.strictEqual(s.protocol, 'http');
  assert.strictEqual(s.host, '203.0.113.10');
  assert.strictEqual(s.port, 8080);
  assert.strictEqual(s.username, undefined);
});

test('parseProxyUrl: разбирает логин и пароль', () => {
  const s = proxy.parseProxyUrl('http://user:pa%40ss@proxy.example.com:3128');
  assert.strictEqual(s.username, 'user');
  assert.strictEqual(s.password, 'pa@ss');
  assert.strictEqual(s.host, 'proxy.example.com');
  assert.strictEqual(s.port, 3128);
});

test('parseProxyUrl: socks5 и socks5h различаются по DNS', () => {
  assert.strictEqual(proxy.parseProxyUrl('socks5://1.2.3.4:1080').remoteDns, false);
  assert.strictEqual(proxy.parseProxyUrl('socks5h://1.2.3.4:1080').remoteDns, true);
  assert.strictEqual(proxy.parseProxyUrl('socks5://1.2.3.4:1080').protocol, 'socks5');
});

test('parseProxyUrl: порт по умолчанию для известных схем', () => {
  assert.strictEqual(proxy.parseProxyUrl('http://proxy.example.com').port, 8080);
  assert.strictEqual(proxy.parseProxyUrl('socks5://proxy.example.com').port, 1080);
});

test('parseProxyUrl: невалидные значения дают null', () => {
  assert.strictEqual(proxy.parseProxyUrl(''), null);
  assert.strictEqual(proxy.parseProxyUrl('   '), null);
  assert.strictEqual(proxy.parseProxyUrl(null), null);
  assert.strictEqual(proxy.parseProxyUrl(undefined), null);
  assert.strictEqual(proxy.parseProxyUrl('не прокси'), null);
  assert.strictEqual(proxy.parseProxyUrl('ftp://proxy.example.com:21'), null);
});

test('createProxyAgent: для прокси создаётся агент, без прокси — null', () => {
  const agent = proxy.createProxyAgent(proxy.parseProxyUrl('http://1.2.3.4:8080'));
  assert.ok(agent, 'ожидается агент для http-прокси');
  assert.strictEqual(proxy.createProxyAgent(null), null);
});

test('createProxyAgent: socks5 даёт SocksProxyAgent', () => {
  const agent = proxy.createProxyAgent(proxy.parseProxyUrl('socks5://1.2.3.4:1080'));
  assert.ok(agent, 'ожидается агент для socks5-прокси');
  assert.strictEqual(agent.constructor.name, 'SocksProxyAgent');
});

test('withProxy: запрос без настроек прокси остаётся без агента', () => {
  const opts = proxy.withProxy({ hostname: 'm.avito.ru' }, null);
  assert.strictEqual(opts.hostname, 'm.avito.ru');
  assert.strictEqual(opts.agent, undefined);
});

test('withProxy: запрос с прокси получает агента', () => {
  const opts = proxy.withProxy(
    { hostname: 'm.avito.ru' },
    proxy.parseProxyUrl('socks5://1.2.3.4:1080')
  );
  assert.strictEqual(opts.hostname, 'm.avito.ru');
  assert.ok(opts.agent, 'ожидается агент в опциях запроса');
});

test('describeProxy: маскирует пароль', () => {
  const desc = proxy.describeProxy(proxy.parseProxyUrl('http://user:secret@1.2.3.4:8080'));
  assert.ok(desc.includes('user:***@'), `пароль должен быть скрыт, получено: ${desc}`);
  assert.ok(!desc.includes('secret'), 'пароль не должен попадать в описание');
  assert.strictEqual(proxy.describeProxy(null), 'нет');
});

test('isPortListening: закрытый порт не считается слушающим', async () => {
  const listening = await proxy.isPortListening(1, '127.0.0.1', 300);
  assert.strictEqual(listening, false);
});

test('detectAmneziaLocalProxy: находит локальный SOCKS5 на 10808', async () => {
  const net = require('net');
  // Порт 10808 может быть занят реально работающим прокси Amnezia,
  // поэтому тест поднимает свой сервер на свободном порту и подменяет
  // список проверяемых портов.
  const testPort = 45998;
  const server = net.createServer(() => {});
  await new Promise((resolve) => server.listen(testPort, '127.0.0.1', resolve));
  const originalPorts = proxy.AMNEZIA_LOCAL_PROXY_PORTS.slice();
  proxy.AMNEZIA_LOCAL_PROXY_PORTS = [testPort];
  try {
    const found = await proxy.detectAmneziaLocalProxy(true);
    assert.ok(found, 'ожидается найденный локальный прокси');
    // socks5h: DNS резолвится на стороне прокси. Замерено: локальный
    // DNS отдаёт api.telegram.org как IPv6, а прямого IPv6-выхода у
    // машины нет — с socks5 запрос падал с ENOTFOUND/таймаутом.
    assert.strictEqual(found.protocol, 'socks5h');
    assert.strictEqual(found.remoteDns, true);
    assert.strictEqual(found.host, '127.0.0.1');
    assert.strictEqual(found.port, testPort);
  } finally {
    proxy.AMNEZIA_LOCAL_PROXY_PORTS = originalPorts;
    server.close();
  }
});

test('detectAmneziaLocalProxy: без прокси возвращает null', async () => {
  // Проверяем на свободном порту: на машине может быть поднят реальный
  // локальный прокси Amnezia на 10808, и тогда ожидание null неверно.
  const originalPorts = proxy.AMNEZIA_LOCAL_PROXY_PORTS.slice();
  const freePort = 45999;
  proxy.AMNEZIA_LOCAL_PROXY_PORTS = [freePort];
  try {
    const found = await proxy.detectAmneziaLocalProxy(true);
    assert.strictEqual(found, null);
  } finally {
    proxy.AMNEZIA_LOCAL_PROXY_PORTS = originalPorts;
  }
});
