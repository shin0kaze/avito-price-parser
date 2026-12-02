/**
 * Скрипт инициализации базы данных.
 * Запускается отдельно: npm run init-db
 * Создаёт файл SQLite и таблицы, если они ещё не существуют.
 */

const db = require('./db');

async function run() {
  try {
    await db.initDb();
    console.log('База данных успешно инициализирована.');
    console.log('Таблицы: tracked_items, price_history');
  } catch (err) {
    console.error('Ошибка инициализации БД:', err.message);
    process.exit(1);
  } finally {
    db.closeDb();
  }
}

run();
