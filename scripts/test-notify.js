/**
 * Скрипт отправляет тестовое сообщение в Telegram через модуль notifier.
 * Предназначен для запуска внутри Codespace после декодирования в /tmp.
 * Использует абсолютный путь к модулю notifier.
 */

const notifier = require('/workspaces/avito-price-parser/src/notifier');

/**
 * Отправляет тестовое сообщение и логирует результат.
 * @returns {Promise<void>} Промис, который разрешается после отправки.
 */
async function main() {
  await notifier.sendMessage('✅ Тестовое сообщение из Codespace. Парсер Авито работает.');
  console.log('Сообщение отправлено');
}

main().catch((err) => {
  console.error('Ошибка отправки:', err.message);
  process.exit(1);
});