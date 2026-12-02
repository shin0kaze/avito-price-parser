/**
 * Проверяет валидность токена через метод Telegram getMe.
 * Выводит username бота или ошибку авторизации.
 * Запуск из корня проекта: node scripts/check-bot-token.js
 */
const https = require('https');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const token = process.env.TELEGRAM_BOT_TOKEN;
https.get(`https://api.telegram.org/bot${token}/getMe`, (res) => {
  let data = '';
  res.on('data', (c) => (data += c));
  res.on('end', () => console.log(data));
}).on('error', (e) => console.error('NET:', e.message));
