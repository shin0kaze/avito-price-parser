/**
 * Скрипт отправляет тестовое сообщение в Telegram через модуль notifier.
 * Запуск из корня проекта: node scripts/test-notify.js
 */
const notifier = require('../src/notifier');

async function main() {
  await notifier.sendMessage('✅ Тестовое сообщение. Парсер Авито работает.');
  console.log('Сообщение отправлено');
}

main().catch((err) => {
  console.error('Ошибка отправки:', err.message);
  process.exit(1);
});
