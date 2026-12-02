/**
 * Получает входящие обновления бота через метод Telegram getUpdates.
 * Нужен для диагностики: показывает, писал ли пользователь боту,
 * и какой chat_id нужно использовать для отправки.
 * Запуск из корня проекта: node scripts/check-updates.js
 */
const https = require('https');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const token = process.env.TELEGRAM_BOT_TOKEN;
https.get(`https://api.telegram.org/bot${token}/getUpdates`, (res) => {
  let data = '';
  res.on('data', (c) => (data += c));
  res.on('end', () => console.log(data));
}).on('error', (e) => console.error('NET:', e.message));
