// Точка входа приложения.
// Запускает Telegram-бота (команды управления), планировщик проверки цен
// и отправляет уведомления о скидках.
//
// Устойчивость к блокировкам IP:
//   - экспоненциальный backoff с jitter после 403/429/439;
//   - circuit breaker размыкается после серии блокировок и не долбит IP;
//   - ограничитель частоты запросов;
//   - уведомление владельцу, когда канал заблокирован.

const config = require('./config');
const db = require('./db');
const parser = require('./parser');
const notifier = require('./notifier');
const bot = require('./bot');
const { CircuitBreaker, RateLimiter, computeBackoff } = require('./fetch/backoff');

let isChecking = false;

// Состояние защиты от блокировок живёт между циклами.
const breaker = new CircuitBreaker({
  failureThreshold: config.circuitBreakerThreshold,
  cooldownMs: config.circuitBreakerCooldownMs,
});

const limiter = new RateLimiter({
  maxRequests: config.rateLimitMaxRequests,
  windowMs: config.rateLimitWindowMs,
});

// Счётчик последовательных блокировок — для расчёта backoff.
let consecutiveBlocks = 0;
let lastBlockedNotifiedAt = 0;

/**
 * Рассчитывает процент скидки.
 * @param {number} oldPrice Историческая цена.
 * @param {number} newPrice Новая цена.
 * @returns {number} Процент скидки.
 */
function discountPercent(oldPrice, newPrice) {
  if (!oldPrice || oldPrice <= 0) return 0;
  return Math.round(((oldPrice - newPrice) / oldPrice) * 100);
}

/**
 * Уведомляет владельца о блокировке канала (не чаще раза в 30 минут).
 * @param {string} reason Причина блокировки.
 * @returns {Promise<void>} Промис, который разрешается после попытки отправки.
 */
async function notifyBlocked(reason) {
  if (!config.notifyOnBlocked) return;
  const now = Date.now();
  if (now - lastBlockedNotifiedAt < 30 * 60 * 1000) return;
  lastBlockedNotifiedAt = now;
  try {
    await notifier.sendMessage(
      [
        '⚠️ <b>Авито заблокировал канал</b>',
        '',
        reason,
        '',
        'Проверка цен продолжится с увеличенными паузами.',
        'Если блокировка не отпускает — нужен другой IP-канал (резидентный прокси).',
      ].join('\n')
    );
  } catch (err) {
    console.error(`Не удалось отправить уведомление о блокировке: ${err.message}`);
  }
}

/**
 * Выполняет один цикл проверки всех отслеживаемых товаров.
 * Если проверка уже выполняется, повторный вызов игнорируется.
 * @returns {Promise<Object>} Сводка: { skipped, total, notified, failed, blocked }.
 */
async function checkAllItems() {
  if (isChecking) {
    console.log('Проверка уже выполняется, пропускаем этот запуск.');
    return { skipped: true };
  }

  isChecking = true;
  console.log(`[${new Date().toISOString()}] Начало проверки (режим: ${config.fetchMode})...`);

  const summary = { skipped: false, total: 0, notified: 0, failed: 0, blocked: 0 };

  try {
    const items = await db.getAllItems();
    summary.total = items.length;
    console.log(`Найдено товаров: ${items.length}`);

    if (breaker.isOpen) {
      const minutes = Math.ceil(breaker.remainingCooldownMs / 60000);
      console.log(`Circuit breaker разомкнут, пропускаем цикл (${minutes} мин до восстановления).`);
      summary.blocked = items.length;
      await notifyBlocked(`Канал заблокирован, пауза ${minutes} мин.`);
      return summary;
    }

    for (const item of items) {
      try {
        const result = await parser.fetchItemData(item.url);
        const currentPrice = result.price;

        console.log(
          `Товар "${item.title || item.url}": цена ${currentPrice} ₽ (источник: ${result.source}, минимум: ${item.min_price ?? '—'} ₽)`
        );

        // Якорь для сравнения — исторический минимум, а не предыдущая цена.
        // Иначе рост цены «съедает» уведомления о возврате к скидке.
        const anchor = item.min_price !== null && item.min_price !== undefined ? item.min_price : item.last_price;
        const percent = anchor ? discountPercent(anchor, currentPrice) : 0;

        if (
          anchor !== null &&
          anchor !== undefined &&
          currentPrice < anchor &&
          percent >= config.minDiscountPercent
        ) {
          const message = notifier.formatDealNotification(item, anchor, currentPrice, percent);
          try {
            await notifier.sendMessage(message);
            summary.notified += 1;
            console.log(`Отправлено уведомление о скидке для товара id=${item.id}`);
          } catch (notifyErr) {
            // Проблема доставки не должна блокировать сохранение истории цен
            console.error(`Не удалось отправить уведомление для id=${item.id}: ${notifyErr.message}`);
          }
        }

        // Обновляем цену, минимум и историю
        await db.updatePrice(item.id, currentPrice);
        await db.updateMinPrice(item.id, currentPrice);
        await db.addPriceHistory(item.id, currentPrice);
        await db.addCheckLog(item.id, 200, currentPrice, result.source, null);

        consecutiveBlocks = 0;
      } catch (err) {
        summary.failed += 1;
        const status = err.status || (err.cause && err.cause.status) || null;
        await db.addCheckLog(item.id, status, null, config.fetchMode, err.message);

        // Товар с некорректным URL (без item_id) — это ошибка данных, а не
        // блокировка IP. Ждать backoff и размыкать breaker здесь нечего.
        const badUrl = /Не удалось извлечь item_id/.test(err.message || '');
        if (badUrl) {
          console.error(
            `Товар id=${item.id} имеет некорректный URL (${item.url}) — пропускаем. Исправьте URL через /remove и /add.`
          );
        } else if (require('./fetch').isBlockedError(err)) {
          summary.blocked += 1;
          consecutiveBlocks += 1;
          const opened = breaker.recordBlocked();
          const delay = computeBackoff(consecutiveBlocks, {
            baseMs: config.backoffBaseMs,
            maxMs: config.backoffMaxMs,
          });
          console.warn(
            `Блокировка IP (${status}), попытка ${consecutiveBlocks}. Пауза ${Math.round(delay / 1000)} сек.`
          );
          if (opened) {
            console.error('Circuit breaker разомкнут: канал заблокирован, пропускаем следующие циклы.');
            await notifyBlocked('Получено несколько блокировок подряд (403/429).');
          }
          await parser.sleep(delay);
        } else {
          console.error(`Ошибка обработки товара id=${item.id}: ${err.message}`);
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
 * @returns {Promise<void>} Промис, который разрешается после первого запуска.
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
  await db.migrateSchema();
  console.log('База данных инициализирована.');

  // Telegram-бот с командами управления
  await bot.startBot(checkAllItems);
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

if (require.main === module) {
  main().catch((err) => {
    console.error('Критическая ошибка при запуске:', err);
    process.exit(1);
  });
}

module.exports = { checkAllItems, discountPercent, breaker, limiter };
