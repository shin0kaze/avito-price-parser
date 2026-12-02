// Конфигурация приложения.
// Значения берутся из переменных окружения (файл .env).

require('dotenv').config();

module.exports = {
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || '',
    chatId: process.env.TELEGRAM_CHAT_ID || '',
  },

  // Интервал между полными циклами проверки (в минутах)
  checkIntervalMinutes: parseInt(process.env.CHECK_INTERVAL_MINUTES || '60', 10),

  // Минимальная пауза между HTTP-запросами к Авито (в мс)
  minRequestDelayMs: parseInt(process.env.MIN_REQUEST_DELAY_SEC || '5', 10) * 1000,

  // Дополнительная случайная пауза (в мс)
  maxRandomDelayMs: parseInt(process.env.MAX_REQUEST_DELAY_SEC || '10', 10) * 1000,

  // Таймаут HTTP-запроса (в мс)
  httpTimeoutMs: parseInt(process.env.HTTP_TIMEOUT_MS || '15000', 10),

  // Путь к файлу базы данных SQLite
  dbPath: require('path').join(__dirname, '..', 'data', 'tracked.db'),

  // Заголовки, имитирующие обычный браузер
  headers: {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
    'Cache-Control': 'no-cache',
  },
};
