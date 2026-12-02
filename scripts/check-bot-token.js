/**
 * Проверяет валидность токена через метод Telegram getMe.
 * Выводит username бота или ошибку авторизации.
 */
const https = require('https');
require('/workspaces/avito-price-parser/node_modules/dotenv').config({
  path: '/workspaces/avito-price-parser/.env',
});
const token = process.env.TELEGRAM_BOT_TOKEN;
https.get(`https://api.telegram.org/bot${token}/getMe`, (res) => {
  let data = '';
  res.on('data', (c) => data += c);
  res.on('end', () => console.log(data));
}).on('error', (e) => console.error('NET:', e.message));