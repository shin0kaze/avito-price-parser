// Модуль работы с базой данных SQLite.
// Хранит список отслеживаемых товаров, историю цен и лог проверок.

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const config = require('./config');

let db;

function getDb() {
  if (!db) {
    // В свежем клоне каталог data/ может не быть — создаём заранее,
    // иначе sqlite3 не сможет открыть файл БД
    fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });
    db = new sqlite3.Database(config.dbPath);
    db.run('PRAGMA journal_mode = WAL');
    // Включаем внешние ключи: при удалении товара история цен
    // удаляется каскадом (ON DELETE CASCADE в схеме price_history)
    db.run('PRAGMA foreign_keys = ON');
  }
  return db;
}

/**
 * Инициализирует таблицы в базе данных, если они ещё не существуют.
 * Создаёт таблицы `tracked_items`, `price_history` и `check_log`.
 * @returns {Promise<void>} Промис, который разрешается после успешной инициализации.
 * @throws {Error} Если произошла ошибка при создании таблиц.
 */
function initDb() {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.serialize(() => {
      database.run(`
        CREATE TABLE IF NOT EXISTS tracked_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          url TEXT UNIQUE NOT NULL,
          title TEXT,
          last_price INTEGER,
          min_price INTEGER,
          item_id INTEGER,
          created_at TEXT DEFAULT (datetime('now')),
          updated_at TEXT DEFAULT (datetime('now'))
        )
      `);
      database.run(`
        CREATE TABLE IF NOT EXISTS price_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          item_id INTEGER NOT NULL,
          price INTEGER NOT NULL,
          checked_at TEXT DEFAULT (datetime('now')),
          FOREIGN KEY (item_id) REFERENCES tracked_items (id) ON DELETE CASCADE
        )
      `);
      // Лог попыток проверки: нужен, чтобы видеть блокировки и вести учёт
      // частоты обращений к Авито.
      database.run(`
        CREATE TABLE IF NOT EXISTS check_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          item_id INTEGER,
          status INTEGER,
          price INTEGER,
          source TEXT,
          error TEXT,
          checked_at TEXT DEFAULT (datetime('now'))
        )
      `, (err) => {
        if (err) {
          reject(err);
          return;
        }
        // База могла быть создана раньше (старая схема без min_price/item_id).
        // CREATE TABLE IF NOT EXISTS для существующей таблицы ничего не делает,
        // поэтому недостающие колонки добавляем отдельно.
        applySchemaMigrations()
          .then(resolve)
          .catch(reject);
      });
    });
  });
}

/**
 * Миграция схемы для баз, созданных до появления новых полей.
 * SQLite не умеет ADD COLUMN, если колонка уже есть — проверяем заранее.
 * @returns {Promise<void>} Промис, который разрешается после миграции.
 */
function migrateSchema() {
  return applySchemaMigrations();
}

/**
 * Внутренняя миграция: добавляет недостающие колонки в tracked_items.
 * @returns {Promise<void>} Промис, который разрешается после миграции.
 */
function applySchemaMigrations() {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.all('PRAGMA table_info(tracked_items)', (err, rows) => {
      if (err) {
        reject(err);
        return;
      }
      const columns = new Set((rows || []).map((r) => r.name));
      const additions = [
        ['min_price', 'INTEGER'],
        ['item_id', 'INTEGER'],
      ].filter(([name]) => !columns.has(name));

      database.serialize(() => {
        for (const [name, type] of additions) {
          database.run(`ALTER TABLE tracked_items ADD COLUMN ${name} ${type}`);
        }
        database.run('CREATE INDEX IF NOT EXISTS idx_check_log_checked_at ON check_log (checked_at)');
      });

      // ALTER TABLE не поддерживает колбэк через serialize — дожидаемся
      // завершения серии через финальный запрос.
      database.run('SELECT 1', (e) => (e ? reject(e) : resolve()));
    });
  });
}

/**
 * Добавляет товар в таблицу отслеживаемых товаров.
 *
 * ВНИМАНИЕ: при конфликте по UNIQUE sqlite3 возвращает `lastID` равным
 * идентификатору последней успешно вставленной строки, а не 0. Поэтому
 * признак «уже существует» определяется по `changes`, а не по `lastID`.
 *
 * @param {string} url URL товара на Авито.
 * @param {string|null} [title=null] Название товара (необязательно).
 * @param {number|null} [avitoItemId=null] Идентификатор товара в Авито.
 * @returns {Promise<number>} Промис с идентификатором вставленной записи или `0`, если запись уже существует.
 * @throws {Error} Если произошла ошибка при выполнении SQL-запроса.
 */
function addItem(url, title = null, avitoItemId = null) {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.run(
      'INSERT OR IGNORE INTO tracked_items (url, title, item_id) VALUES (?, ?, ?)',
      [url, title, avitoItemId],
      function (err) {
        if (err) reject(err);
        // changes === 0 означает, что строка не вставлена (дубль по UNIQUE).
        // lastID в этом случае содержит id чужой строки — его использовать нельзя.
        else resolve(this.changes > 0 ? this.lastID : 0);
      }
    );
  });
}

/**
 * Получает все отслеживаемые товары из таблицы.
 * @returns {Promise<Array<Object>>} Промис с массивом объектов товаров.
 * @throws {Error} Если произошла ошибка при выполнении SQL-запроса.
 */
function getAllItems() {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.all('SELECT * FROM tracked_items ORDER BY id', (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

/**
 * Обновляет последнюю известную цену товара и время обновления.
 * @param {number} itemId Идентификатор товара.
 * @param {number} newPrice Новая цена.
 * @returns {Promise<void>} Промис, который разрешается после успешного обновления.
 * @throws {Error} Если произошла ошибка при выполнении SQL-запроса.
 */
function updatePrice(itemId, newPrice) {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.run(
      "UPDATE tracked_items SET last_price = ?, updated_at = datetime('now') WHERE id = ?",
      [newPrice, itemId],
      function (err) {
        if (err) reject(err);
        else resolve();
      }
    );
  });
}

/**
 * Обновляет исторический минимум цены товара.
 *
 * Минимум хранится отдельно от last_price: если цена выросла, last_price
 * перезаписывается вверх, и сравнение «новое < старое» перестаёт срабатывать.
 * Сравнение с минимумом корректно отражает «цена ниже, чем когда-либо была».
 *
 * @param {number} itemId Идентификатор товара.
 * @param {number} price Текущая цена.
 * @returns {Promise<number|null>} Промис с новым минимумом или null, если цена не улучшила минимум.
 * @throws {Error} Если произошла ошибка при выполнении SQL-запроса.
 */
function updateMinPrice(itemId, price) {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.run(
      `UPDATE tracked_items
          SET min_price = CASE
                WHEN min_price IS NULL THEN ?
                WHEN ? < min_price THEN ?
                ELSE min_price
            END,
            updated_at = datetime('now')
        WHERE id = ?`,
      [price, price, price, itemId],
      function (err) {
        if (err) reject(err);
        else {
          database.get('SELECT min_price FROM tracked_items WHERE id = ?', [itemId], (e, row) => {
            if (e) reject(e);
            else resolve(row ? row.min_price : null);
          });
        }
      }
    );
  });
}

/**
 * Добавляет запись в историю цен.
 * @param {number} itemId Идентификатор товара.
 * @param {number} price Цена, которую нужно записать в историю.
 * @returns {Promise<void>} Промис, который разрешается после успешной вставки.
 * @throws {Error} Если произошла ошибка при выполнении SQL-запроса.
 */
function addPriceHistory(itemId, price) {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.run(
      'INSERT INTO price_history (item_id, price) VALUES (?, ?)',
      [itemId, price],
      function (err) {
        if (err) reject(err);
        else resolve();
      }
    );
  });
}

/**
 * Удаляет товар из отслеживания по идентификатору.
 * @param {number} itemId Идентификатор товара.
 * @returns {Promise<number>} Промис с количеством удалённых строк (0 или 1).
 * @throws {Error} Если произошла ошибка при выполнении SQL-запроса.
 */
function removeItem(itemId) {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.run('DELETE FROM tracked_items WHERE id = ?', [itemId], function (err) {
      if (err) reject(err);
      else resolve(this.changes);
    });
  });
}

/**
 * Возвращает товар по идентификатору.
 * @param {number} itemId Идентификатор товара.
 * @returns {Promise<Object|undefined>} Промис с объектом товара или `undefined`, если товар не найден.
 * @throws {Error} Если произошла ошибка при выполнении SQL-запроса.
 */
function getItemById(itemId) {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.get('SELECT * FROM tracked_items WHERE id = ?', [itemId], (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

/**
 * Записывает результат попытки проверки цены в лог.
 * @param {number|null} itemId Идентификатор товара (null для служебных записей).
 * @param {number|null} status HTTP-статус ответа (null при ошибке сети).
 * @param {number|null} price Полученная цена.
 * @param {string|null} source Источник данных: api | html.
 * @param {string|null} error Текст ошибки.
 * @returns {Promise<void>} Промис, который разрешается после вставки.
 */
function addCheckLog(itemId, status, price, source, error) {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.run(
      'INSERT INTO check_log (item_id, status, price, source, error) VALUES (?, ?, ?, ?, ?)',
      [itemId, status, price, source, error ? String(error).slice(0, 500) : null],
      (err) => (err ? reject(err) : resolve())
    );
  });
}

/**
 * Считает количество запросов к Авито за последние N минут.
 * Используется для контроля частоты обращений.
 * @param {number} [minutes=60] Размер окна в минутах.
 * @returns {Promise<number>} Промис с количеством записей в логе.
 */
function countRecentChecks(minutes = 60) {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.get(
      `SELECT COUNT(*) AS c FROM check_log
        WHERE checked_at >= datetime('now', ?)`,
      [`-${Math.max(1, Math.floor(minutes))} minutes`],
      (err, row) => {
        if (err) reject(err);
        else resolve(row ? row.c : 0);
      }
    );
  });
}

/**
 * Закрывает соединение с базой данных, если оно открыто.
 *
 * sqlite3 закрывает соединение асинхронно, поэтому возвращаем промис:
 * иначе следующий вызов getDb() может получить ещё не закрытое соединение
 * (и потерять записанные в него изменения).
 *
 * @returns {Promise<void>} Промис, который разрешается после закрытия соединения.
 */
function closeDb() {
  if (!db) return Promise.resolve();
  const closing = db;
  db = null;
  return new Promise((resolve) => {
    closing.close(() => resolve());
  });
}

module.exports = {
  initDb,
  migrateSchema,
  addItem,
  getAllItems,
  updatePrice,
  updateMinPrice,
  addPriceHistory,
  removeItem,
  getItemById,
  addCheckLog,
  countRecentChecks,
  closeDb,
};
