/**
 * Скрипт проверяет, подхватываются ли переменные окружения из .env.
 * Выводит только длину и префикс токена, не раскрывая секреты.
 * Предназначен для запуска внутри Codespace после декодирования в /tmp.
 */

require('/workspaces/avito-price-parser/node_modules/dotenv').config({
    path: '/workspaces/avito-price-parser/.env',
});
const token = process.env.TELEGRAM_BOT_TOKEN || '';
const chatId = process.env.TELEGRAM_CHAT_ID || '';

console.log('TOKEN length:', token.length);
console.log('TOKEN prefix:', token.slice(0, 6));
console.log('CHAT_ID length:', chatId.length);
console.log('CHAT_ID:', chatId);