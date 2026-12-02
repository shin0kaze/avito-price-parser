// Модуль отправки уведомлений в Telegram.

const TelegramBot = require('node-telegram-bot-api');
const config = require('./config');

let bot = null;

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
 * @returns {Promise<void>} Промис, разрешающийся после успешной отправки.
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
 * @param {number} oldPrice Старая цена.
 * @param {number} newPrice Новая цена.
 * @returns {string} Строка сообщения с HTML-разметкой.
 */
function formatDealNotification(item, oldPrice, newPrice) {
  // Экранируем HTML-символы в названии, чтобы разметка Telegram не ломалась
  const title = (item.title || 'Товар без названия')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const discount = Math.round(((oldPrice - newPrice) / oldPrice) * 100);
  return [
    '🔥 <b>Найдена скидка!</b>',
    '',
    `<b>${title}</b>`,
    '',
    `Старая цена: <s>${oldPrice} ₽</s>`,
    `Новая цена: <b>${newPrice} ₽</b>`,
    `Скидка: ${discount}%`,
    '',
    `<a href="${item.url}">Перейти к товару</a>`,
  ].join('\n');
}

module.exports = {
  sendMessage,
  formatDealNotification,
};

