 /**
 * Получает входящие обновления бота через метод Telegram getUpdates.
 * Нужен для диагностики: показывает, писал ли пользователь боту,
 * и какой chat_id нужно использовать для отправки.
 */
const https = require('https');
require('/workspaces/avito-price-parser/node_modules/dotenv').config({
  path: '/workspaces/avito-price-parser/.env',
});
const token = process.env.TELEGRAM_BOT_TOKEN;
https.get(`https://api.telegram.org/bot${token}/getUpdates`, (res) => {
  let data = '';
  res.on('data', (c) => data += c);
  res.on('end', () => console.log(data));
}).on('error', (e) => console.error('NET:', e.message));