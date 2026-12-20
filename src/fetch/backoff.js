// Backoff с экспоненциальным затуханием и circuit breaker.
//
// Авито блокирует IP за серию запросов: 20 запросов подряд дают 429.
// Пауза между запросами снижает скорость накопления блокировки, но не
// отменяет её. Поэтому при 403/429/439 нужно:
//   1) ждать всё дольше (экспонента с потолком),
//   2) рандомизировать паузу (jitter), чтобы не попадать в ритм,
//   3) при повторных отказах разомкнуть circuit breaker и не долбить IP.

/**
 * Рассчитывает длительность паузы перед следующей попыткой.
 *
 * @param {number} attempt Номер неудачной попытки, начиная с 1.
 * @param {Object} [options] Настройки.
 * @param {number} [options.baseMs] Базовая пауза в мс.
 * @param {number} [options.maxMs] Потолок паузы в мс.
 * @param {number} [options.jitterRatio] Доля случайного разброса (0..1).
 * @param {Function} [options.random] Источник случайности (для тестов).
 * @returns {number} Пауза в мс.
 */
function computeBackoff(attempt, options = {}) {
  const baseMs = options.baseMs !== undefined ? options.baseMs : 15000;
  const maxMs = options.maxMs !== undefined ? options.maxMs : 30 * 60 * 1000;
  const jitterRatio = options.jitterRatio !== undefined ? options.jitterRatio : 0.25;
  const random = options.random || Math.random;

  const safeAttempt = Math.max(1, Math.floor(attempt));
  const exponential = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt - 1));
  const jitter = exponential * jitterRatio * random();
  return Math.round(Math.min(maxMs, exponential + jitter));
}

/**
 * Разомкнутый circuit breaker: после серии отказов пропускает запросы,
 * не обращаясь к заблокированному IP, пока не истечёт окно восстановления.
 */
class CircuitBreaker {
  /**
   * @param {Object} [options] Настройки.
   * @param {number} [options.failureThreshold] Число отказов подряд для размыкания.
   * @param {number} [options.cooldownMs] Окно восстановления в мс.
   * @param {Function} [options.now] Функция времени (для тестов).
   */
  constructor(options = {}) {
    this.failureThreshold = options.failureThreshold !== undefined ? options.failureThreshold : 3;
    this.cooldownMs = options.cooldownMs !== undefined ? options.cooldownMs : 60 * 60 * 1000;
    this.now = options.now || Date.now;
    this.consecutiveFailures = 0;
    this.openedAt = null;
  }

  /** Разомкнут ли breaker прямо сейчас. */
  get isOpen() {
    if (this.openedAt === null) return false;
    return this.now() - this.openedAt < this.cooldownMs;
  }

  /** Сколько миллисекунд осталось до восстановления (0, если breaker замкнут). */
  get remainingCooldownMs() {
    if (this.openedAt === null) return 0;
    return Math.max(0, this.cooldownMs - (this.now() - this.openedAt));
  }

  /** Фиксирует успешный ответ: breaker закрывается, счётчик сбрасывается. */
  recordSuccess() {
    this.consecutiveFailures = 0;
    this.openedAt = null;
  }

  /**
   * Фиксирует блокирующий отказ (403/429/439).
   * @returns {boolean} true, если breaker разомкнулся именно сейчас.
   */
  recordBlocked() {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold && this.openedAt === null) {
      this.openedAt = this.now();
      return true;
    }
    return false;
  }

  /** Фиксирует ошибку, не связанную с блокировкой (сеть, таймаут). */
  recordError() {
    this.consecutiveFailures += 1;
  }

  /** Принудительно закрывает breaker (например, после ручной проверки). */
  reset() {
    this.consecutiveFailures = 0;
    this.openedAt = null;
  }
}

/**
 * Счётчик запросов за окно времени — ограничивает частоту обращений к Авито.
 */
class RateLimiter {
  /**
   * @param {Object} [options] Настройки.
   * @param {number} [options.maxRequests] Максимум запросов за окно.
   * @param {number} [options.windowMs] Размер окна в мс.
   * @param {Function} [options.now] Функция времени (для тестов).
   */
  constructor(options = {}) {
    this.maxRequests = options.maxRequests !== undefined ? options.maxRequests : 60;
    this.windowMs = options.windowMs !== undefined ? options.windowMs : 60 * 60 * 1000;
    this.now = options.now || Date.now;
    this.timestamps = [];
  }

  /** Сколько запросов уложилось в текущее окно. */
  get count() {
    this.prune();
    return this.timestamps.length;
  }

  /** Удаляет устаревшие отметки времени. */
  prune() {
    const cutoff = this.now() - this.windowMs;
    this.timestamps = this.timestamps.filter((t) => t > cutoff);
  }

  /** Можно ли выполнить ещё один запрос. */
  canRequest() {
    this.prune();
    return this.timestamps.length < this.maxRequests;
  }

  /** Фиксирует выполненный запрос. */
  record() {
    this.prune();
    this.timestamps.push(this.now());
  }

  /** Через сколько миллисекунд можно будет выполнить запрос. */
  get retryAfterMs() {
    if (this.canRequest()) return 0;
    const oldest = Math.min(...this.timestamps);
    return Math.max(0, oldest + this.windowMs - this.now());
  }
}

module.exports = { computeBackoff, CircuitBreaker, RateLimiter };
