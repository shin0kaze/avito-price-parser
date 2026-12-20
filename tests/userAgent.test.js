// Тесты ротации User-Agent.
//
// Замерено: антибот Авито считает частотный лимит по строке User-Agent.
// Израсходованный UA отдаёт 429, при этом другой UA с того же IP — 200.

const test = require('node:test');
const assert = require('node:assert');
const { UserAgentPool, MOBILE_USER_AGENTS, pool } = require('../src/fetch/userAgent');

test('пул содержит только мобильные UA приложения', () => {
  assert.ok(MOBILE_USER_AGENTS.length >= 3);
  for (const ua of MOBILE_USER_AGENTS) {
    assert.match(ua, /Avito(AndroidApp|\/1\.0)/);
  }
});

test('UserAgentPool: current отдаёт первый UA', () => {
  const p = new UserAgentPool({ userAgents: ['a', 'b', 'c'] });
  assert.strictEqual(p.current, 'a');
});

test('UserAgentPool: rotate переключает по кругу', () => {
  const p = new UserAgentPool({ userAgents: ['a', 'b', 'c'] });
  assert.strictEqual(p.rotate(), 'b');
  assert.strictEqual(p.rotate(), 'c');
  assert.strictEqual(p.rotate(), 'a');
  assert.strictEqual(p.current, 'a');
});

test('UserAgentPool: next всегда даёт UA, отличный от текущего', () => {
  const p = new UserAgentPool({ userAgents: ['a', 'b'] });
  const before = p.current;
  assert.notStrictEqual(p.next(), before);
});

test('UserAgentPool: пустой список подменяется дефолтным пулом', () => {
  const p = new UserAgentPool({ userAgents: [] });
  assert.strictEqual(p.current, MOBILE_USER_AGENTS[0]);
  const before = p.current;
  const after = p.rotate();
  assert.notStrictEqual(after, before);
  assert.strictEqual(p.current, after);
});

test('UserAgentPool: startIndex выбирает начальный UA', () => {
  const p = new UserAgentPool({ userAgents: ['a', 'b', 'c'], startIndex: 2 });
  assert.strictEqual(p.current, 'c');
});

test('UserAgentPool: некорректный startIndex не ломает пул', () => {
  const p = new UserAgentPool({ userAgents: ['a', 'b'], startIndex: 99 });
  assert.strictEqual(p.current, 'a');
});

test('общий пул доступен и содержит рабочие UA', () => {
  assert.ok(pool instanceof UserAgentPool);
  assert.match(pool.current, /Avito/);
});
