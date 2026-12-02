// Точка входа приложения.
// Запускает Telegram-бота (команды управления), планировщик проверки цен
// и отправляет уведомления о скидках.

const config = require('./config');
const db = require('./db');
const parser = require('./parser');
const notifier = require('./notifier');
const bot = require('./bot');

let isChecking = false;

/**
 * Выполняет один цикл проверки всех отслеживаемых товаров.
 * Если проверка уже выполняется, повторный вызов игнорируется.
 * @returns {Promise<Object>} Сводка: { skipped, total, notified, failed }.
 */
async function checkAllItems() {
  if (isChecking) {
    console.log('Проверка уже выполняется, пропускаем этот запуск.');
    return { skipped: true };
  }

  isChecking = true;
  console.log(`[${new Date().toISOString()}] Начало проверки...`);

  const summary = { skipped: false, total: 0, notified: 0, failed: 0 };

  try {
    const items = await db.getAllItems();
    summary.total = items.length;
    console.log(`Найдено товаров: ${items.length}`);

    for (const item of items) {
      try {
        // Загружаем текущую цену
        const currentPrice = await parser.fetchPrice(item.url);

        console.log(
          `Товар "${item.title || item.url}": текущая цена ${currentPrice} ₽ (последняя сохранённая: ${item.last_price ?? '—'} ₽)`
        );

        // Если цена снизилась — уведомляем
        if (item.last_price !== null && currentPrice < item.last_price) {
          const message = notifier.formatDealNotification(item, item.last_price, currentPrice);
          try {
            await notifier.sendMessage(message);
            summary.notified += 1;
            console.log(`Отправлено уведомление о скидке для товара id=${item.id}`);
          } catch (notifyErr) {
            // Проблема доставки не должна блокировать сохранение истории цен
            console.error(`Не удалось отправить уведомление для id=${item.id}: ${notifyErr.message}`);
          }
        }

        // Обновляем цену и добавляем в историю
        await db.updatePrice(item.id, currentPrice);
        await db.addPriceHistory(item.id, currentPrice);
      } catch (err) {
        summary.failed += 1;
        console.error(`Ошибка обработки товара id=${item.id}: ${err.message}`);
        // Если запрос завершился 403/429 — увеличим паузу, чтобы не блокировали
        if (err.response && (err.response.status === 403 || err.response.status === 429)) {
          console.warn('Получен 403/429, увеличиваем паузу перед следующим запросом.');
          await parser.sleep(30000); // 30 секунд дополнительно
        }
      }

      // Вежливая пауза между запросами: фиксированная + случайная
      const delay = config.minRequestDelayMs + Math.random() * config.maxRandomDelayMs;
      console.log(`Пауза ${Math.round(delay / 1000)} сек перед следующим товаром...`);
      await parser.sleep(delay);
    }
  } catch (err) {
    console.error('Ошибка в основном цикле:', err.message);
  } finally {
    isChecking = false;
    console.log(`[${new Date().toISOString()}] Проверка завершена.`);
  }

  return summary;
}

/**
 * Точка входа приложения.
 * Проверяет настройки, инициализирует БД, запускает бота,
 * выполняет первый цикл проверки и настраивает периодический запуск.
 * @returns {Promise<void>} Промис, разрешающийся после первого запуска.
 */
async function main() {
  // Проверяем обязательные настройки
  if (!config.telegram.botToken) {
    console.error('Ошибка: TELEGRAM_BOT_TOKEN не задан. Создайте файл .env и укажите токен.');
    process.exit(1);
  }
  if (!config.telegram.chatId) {
    console.error('Ошибка: TELEGRAM_CHAT_ID не задан. Создайте файл .env и укажите ID чата.');
    process.exit(1);
  }

  // Инициализируем БД
  await db.initDb();
  console.log('База данных инициализирована.');

  // Telegram-бот с командами управления
  bot.startBot(checkAllItems);
  console.log('Telegram-бот запущен. Команды: /add /list /remove /check /help');

  // Первый запуск сразу
  await checkAllItems();

  // Далее по расписанию
  const intervalMs = config.checkIntervalMinutes * 60 * 1000;
  setInterval(async () => {
    await checkAllItems();
  }, intervalMs);

  console.log(`Планировщик запущен. Проверка каждые ${config.checkIntervalMinutes} минут.`);
}

// Обработка корректного завершения
process.on('SIGINT', () => {
  console.log('Завершение работы...');
  bot.stopBot();
  db.closeDb();
  process.exit(0);
});

main().catch((err) => {
  console.error('Критическая ошибка при запуске:', err);
  process.exit(1);
});
