/**
 * Скрипт проверяет, подхватываются ли переменные окружения из .env.
 * Выводит только длину и префикс токена, не раскрывая секреты.
 * Запуск из корня проекта: node scripts/check-env.js
 */
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const token = process.env.TELEGRAM_BOT_TOKEN || '';
const chatId = process.env.TELEGRAM_CHAT_ID || '';

console.log('TOKEN length:', token.length);
console.log('TOKEN prefix:', token.slice(0, 6));
console.log('CHAT_ID length:', chatId.length);
console.log('CHAT_ID:', chatId);
