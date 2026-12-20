// Тесты механизмов защиты от блокировки IP:
// backoff с экспонентой и jitter, circuit breaker, rate limiter.
//
// Запуск: npm test

const test = require('node:test');
const assert = require('node:assert');

const { computeBackoff, CircuitBreaker, RateLimiter } = require('../src/fetch/backoff');

// --- Backoff ------------------------------------------------------------

test('computeBackoff растёт экспоненциально', () => {
  const opts = { baseMs: 1000, maxMs: 100000, jitterRatio: 0 };
  assert.strictEqual(computeBackoff(1, opts), 1000);
  assert.strictEqual(computeBackoff(2, opts), 2000);
  assert.strictEqual(computeBackoff(3, opts), 4000);
  assert.strictEqual(computeBackoff(4, opts), 8000);
});

test('computeBackoff уважает потолок', () => {
  const opts = { baseMs: 1000, maxMs: 5000, jitterRatio: 0 };
  assert.strictEqual(computeBackoff(10, opts), 5000);
  assert.strictEqual(computeBackoff(100, opts), 5000);
});

test('computeBackoff добавляет jitter в пределах заданного отношения', () => {
  const baseMs = 10000;
  const maxMs = 100000;
  const jitterRatio = 0.2;
  const opts = { baseMs, maxMs, jitterRatio };
  for (let attempt = 1; attempt <= 20; attempt += 1) {
    const delay = computeBackoff(attempt, opts);
    // Базовая (без jitter) величина — экспонента, ограниченная потолком
    const exponential = Math.min(maxMs, baseMs * Math.pow(2, attempt - 1));
    assert.ok(delay >= exponential, `задержка ${delay} должна быть не меньше экспоненты ${exponential}`);
    assert.ok(
      delay <= exponential * (1 + jitterRatio) + 1,
      `задержка ${delay} должна быть в пределах +${jitterRatio * 100}% от ${exponential}`
    );
  }
});

test('computeBackoff с jitter=0 даёт ровно экспоненту', () => {
  const opts = { baseMs: 1000, maxMs: 100000, jitterRatio: 0 };
  assert.strictEqual(computeBackoff(1, opts), 1000);
  assert.strictEqual(computeBackoff(2, opts), 2000);
  assert.strictEqual(computeBackoff(3, opts), 4000);
});

test('computeBackoff не возвращает отрицательных значений и не падает на границах', () => {
  assert.ok(computeBackoff(0, { baseMs: 1000, maxMs: 10000 }) > 0);
  assert.ok(computeBackoff(1, { baseMs: 1000, maxMs: 10000 }) > 0);
  assert.ok(Number.isFinite(computeBackoff(50, { baseMs: 1000, maxMs: 10000 })));
});

// --- Circuit breaker ----------------------------------------------------

test('CircuitBreaker размыкается после достижения порога блокировок', () => {
  const breaker = new CircuitBreaker({ failureThreshold: 3, cooldownMs: 5000 });
  assert.strictEqual(breaker.isOpen, false);

  assert.strictEqual(breaker.recordBlocked(), false);
  assert.strictEqual(breaker.recordBlocked(), false);
  assert.strictEqual(breaker.isOpen, false);

  assert.strictEqual(breaker.recordBlocked(), true, 'третья блокировка должна разомкнуть канал');
  assert.strictEqual(breaker.isOpen, true);
});

test('CircuitBreaker считает блокировки подряд, а не все подряд', () => {
  const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownMs: 5000 });
  breaker.recordBlocked();
  // Успешный запрос сбрасывает счётчик
  breaker.recordSuccess();
  assert.strictEqual(breaker.recordBlocked(), false, 'счётчик должен был сброситься');
  assert.strictEqual(breaker.isOpen, false);
});

test('CircuitBreaker закрывается после истечения cooldown', () => {
  const breaker = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 50 });
  breaker.recordBlocked();
  assert.strictEqual(breaker.isOpen, true);
  assert.ok(breaker.remainingCooldownMs > 0);

  // Ждём истечения cooldown
  const until = Date.now() + 120;
  while (Date.now() < until) {
    /* busy wait — нам нужен реальный ход времени */
  }
  assert.strictEqual(breaker.isOpen, false, 'после cooldown канал должен закрыться');
});

test('CircuitBreaker recordError копит счётчик, но не размыкает канал', () => {
  // Обычная сетевая ошибка не должна «съедать» канал: размыкает только recordBlocked
  const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownMs: 5000 });
  breaker.recordError();
  breaker.recordError();
  assert.strictEqual(breaker.isOpen, false, 'сетевые ошибки не должны размыкать breaker');
  assert.strictEqual(breaker.consecutiveFailures, 2, 'счётчик отказов при этом растёт');
});

test('CircuitBreaker имеет sane-значения по умолчанию', () => {
  const breaker = new CircuitBreaker();
  assert.strictEqual(breaker.isOpen, false);
  assert.strictEqual(typeof breaker.failureThreshold, 'number');
  assert.ok(breaker.failureThreshold > 0);
  assert.ok(breaker.cooldownMs > 0);
});

// --- Rate limiter -------------------------------------------------------

test('RateLimiter пропускает запросы в пределах окна', () => {
  const limiter = new RateLimiter({ maxRequests: 3, windowMs: 10000 });
  assert.strictEqual(limiter.canRequest(), true);
  limiter.record();
  assert.strictEqual(limiter.canRequest(), true);
  limiter.record();
  assert.strictEqual(limiter.canRequest(), true);
  limiter.record();
  assert.strictEqual(limiter.canRequest(), false, 'четвёртый запрос должен быть отклонён');
});

test('RateLimiter сообщает время ожидания до следующего запроса', () => {
  const limiter = new RateLimiter({ maxRequests: 1, windowMs: 10000 });
  limiter.record();
  assert.strictEqual(limiter.canRequest(), false);
  assert.ok(limiter.retryAfterMs > 0);
  assert.ok(limiter.retryAfterMs <= 10000);
});

test('RateLimiter освобождает окно после истечения', () => {
  const limiter = new RateLimiter({ maxRequests: 1, windowMs: 50 });
  limiter.record();
  assert.strictEqual(limiter.canRequest(), false);

  const until = Date.now() + 120;
  while (Date.now() < until) {
    /* busy wait */
  }
  assert.strictEqual(limiter.canRequest(), true, 'после истечения окна запросы снова разрешены');
});

test('RateLimiter считает запросы только в текущем окне', () => {
  const limiter = new RateLimiter({ maxRequests: 2, windowMs: 50 });
  limiter.record();
  limiter.record();
  assert.strictEqual(limiter.canRequest(), false);

  const until = Date.now() + 120;
  while (Date.now() < until) {
    /* busy wait */
  }
  limiter.record();
  assert.strictEqual(limiter.canRequest(), true);
});
