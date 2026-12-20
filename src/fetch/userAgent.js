// Ротация User-Agent для запросов к Авито.
//
// Зачем: замерено, что антибот Авито (QRATOR) ведёт частотный лимит
// **по паре IP + User-Agent**, а не по одному лишь IP. На одном и том же
// IP разные UA дают разные ответы: часть отвечает 200, часть сразу 429.
// При этом смена IP тоже снимает 429 — то есть работают оба рычага.
//
// Поэтому при 429 разумнее не ждать, а переключиться на другой UA
// и повторить запрос сразу.
//
// Замеры (один FR-IP 82.102.18.202, подряд, интервал 4 с):
//   AvitoAndroidApp/8.11.0 (Android 12; SDK 31)  -> 429
//   AvitoAndroidApp/8.11.0 (Android 11; SDK 30)  -> 200
//   AvitoAndroidApp/8.10.1 (Android 10; SDK 29)  -> 429
//   AvitoAndroidApp/8.9.2  (Android 10; SDK 29)  -> 429
//   Avito/1.0 (Android 13; SM-S918B)              -> 403 (выкачан отдельно)
//   Avito/1.0 (Android 12; SM-G991B)              -> 200
//   Avito/1.0 (Android 11; SM-A515F)              -> 200
//
// Раньше лимит считался строго по IP (окно восстановления ≈ 7–8 минут);
// сейчас видно, что UA-ротация — полноценный рычаг, а не «дешёвый
// побочный механизм». Смена IP нужна, когда исчерпаны все UA на этом IP.

/**
 * Пул мобильных User-Agent'ов приложения Авито.
 * Формат как у настоящего приложения: AvitoAndroidApp/<version> (Android <ver>; SDK <api>)
 */
const MOBILE_USER_AGENTS = [
  'AvitoAndroidApp/8.11.0 (Android 12; SDK 31)',
  'AvitoAndroidApp/8.11.0 (Android 11; SDK 30)',
  'AvitoAndroidApp/8.10.1 (Android 10; SDK 29)',
  'AvitoAndroidApp/8.9.2 (Android 10; SDK 29)',
  'Avito/1.0 (Android 13; SM-S918B)',
  'Avito/1.0 (Android 12; SM-G991B)',
  'Avito/1.0 (Android 11; SM-A515F)',
];

/**
 * Держит текущий User-Agent и умеет переключиться на следующий по кругу.
 * Экземпляр один на процесс — так счётчик «израсходованного» UA
 * не переиспользуется до истечения его окна восстановления.
 */
class UserAgentPool {
  /**
   * @param {Object} [options] Настройки.
   * @param {string[]} [options.userAgents] Пул строк User-Agent.
   * @param {number} [options.startIndex] С какого элемента начать.
   */
  constructor(options = {}) {
    this.userAgents = (options.userAgents && options.userAgents.length
      ? options.userAgents
      : MOBILE_USER_AGENTS
    ).slice();
    this.index = options.startIndex !== undefined ? options.startIndex : 0;
    if (this.index < 0 || this.index >= this.userAgents.length) this.index = 0;
  }

  /** Текущий User-Agent. */
  get current() {
    return this.userAgents[this.index];
  }

  /**
   * Переключается на следующий User-Agent по кругу.
   * @returns {string} Новый User-Agent.
   */
  rotate() {
    this.index = (this.index + 1) % this.userAgents.length;
    return this.current;
  }

  /**
   * Возвращает User-Agent, отличный от текущего (для повторной попытки).
   * @returns {string} Запасной User-Agent.
   */
  next() {
    return this.rotate();
  }
}

// Общий пул на процесс.
const pool = new UserAgentPool();

module.exports = {
  MOBILE_USER_AGENTS,
  UserAgentPool,
  pool,
};
