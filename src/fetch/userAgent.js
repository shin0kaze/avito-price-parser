// Ротация User-Agent для запросов к Авито.
//
// Зачем: замерено, что антибот Авито (QRATOR) ведёт частотный лимит
// **по строке User-Agent**, а не по IP. Один и тот же UA, израсходовавший
// лимит, отдаёт 429 на любом IP; при этом другой UA с того же IP отвечает
// 200. Счётчик восстанавливается через 2–3 минуты.
//
// Поэтому при 429 разумнее не ждать, а переключиться на другой UA
// и повторить запрос сразу.
//
// Замеры (RU-прокси Amnezia, exit 66.90.92.178):
//   AvitoAndroidApp/8.11.0 (Android 12; SDK 31)  -> 200, потом 429
//   AvitoAndroidApp/8.11.0 (Android 11; SDK 30)  -> 200, потом 429
//   AvitoAndroidApp/8.9.2  (Android 10; SDK 29)  -> 429 (лимит исчерпан)
//   iPhone Safari UA                             -> 200 -> 429 -> снова 200
//   десктопный Firefox UA                        -> 403 (не частотный лимит)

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
