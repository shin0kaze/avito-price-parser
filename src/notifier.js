// Модуль отправки уведомлений в Telegram.

const TelegramBot = require('node-telegram-bot-api');
const config = require('./config');

let bot = null;

/**
 * Экранирует спецсимволы HTML (parse_mode: HTML).
 * @param {*} text Исходный текст.
 * @returns {string} Безопасный текст.
 */
function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Экранирует URL для подстановки в атрибут href.
 * Кавычки и пробелы ломают разметку, поэтому их нужно убрать.
 * @param {string} url URL товара.
 * @returns {string} Безопасный URL.
 */
function escUrl(url) {
  return String(url ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '%22')
    .replace(/'/g, '%27')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')
    .replace(/\s+/g, '%20');
}

/**
 * Возвращает инстанс Telegram-бота.
 * Создаёт его при первом обращении, если задан токен.
 * @returns {TelegramBot|null} Инстанс бота или null, если токен не задан.
 */
function getBot() {
  if (!bot && config.telegram.botToken) {
    // polling: false — мы только отправляем сообщения, не обрабатываем входящие
    bot = new TelegramBot(config.telegram.botToken, { polling: false });
  }
  return bot;
}

/**
 * Отправляет сообщение в указанный чат Telegram.
 * @param {string} text Текст сообщения (поддерживает HTML-разметку).
 * @returns {Promise<void>} Промис, который разрешается после успешной отправки.
 * @throws {Error} Если токен или chatId не заданы, либо произошла ошибка отправки.
 */
async function sendMessage(text) {
  const botInstance = getBot();
  if (!botInstance) {
    throw new Error('Telegram bot token не задан. Проверьте файл .env');
  }
  if (!config.telegram.chatId) {
    throw new Error('TELEGRAM_CHAT_ID не задан. Проверьте файл .env');
  }

  await botInstance.sendMessage(config.telegram.chatId, text, {
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });
}

/**
 * Форматирует сообщение о скидке для отправки в Telegram.
 * @param {Object} item Объект товара с полями `title` и `url`.
 * @param {number} oldPrice Цена, с которой сравниваем (исторический минимум).
 * @param {number} newPrice Новая цена.
 * @param {number} [percent] Заранее рассчитанный процент скидки.
 * @returns {string} Строка сообщения с HTML-разметкой.
 */
function formatDealNotification(item, oldPrice, newPrice, percent) {
  const title = esc(item.title || 'Товар без названия');
  const discount =
    percent !== undefined && percent !== null
      ? percent
      : oldPrice > 0
        ? Math.round(((oldPrice - newPrice) / oldPrice) * 100)
        : 0;
  return [
    '🔥 <b>Найдена скидка!</b>',
    '',
    `<b>${title}</b>`,
    '',
    `Прежняя цена: <s>${oldPrice} ₽</s>`,
    `Новая цена: <b>${newPrice} ₽</b>`,
    `Скидка: ${discount}%`,
    '',
    `<a href="${escUrl(item.url)}">Перейти к товару</a>`,
  ].join('\n');
}

module.exports = {
  sendMessage,
  formatDealNotification,
  esc,
  escUrl,
};
