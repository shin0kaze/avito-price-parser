// Модуль работы с базой данных SQLite.
// Хранит список отслеживаемых товаров и историю цен.

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');
const config = require('./config');

let db;

function getDb() {
  if (!db) {
    // В свежем клоне каталога data/ может не быть — создаём заранее,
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
 * Создаёт таблицы `tracked_items` и `price_history`.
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
      `, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  });
}

/**
 * Добавляет товар в таблицу отслеживаемых товаров.
 * Если товар с таким URL уже существует, добавление игнорируется.
 * @param {string} url URL товара на Авито.
 * @param {string|null} [title=null] Название товара (необязательно).
 * @returns {Promise<number>} Промис с идентификатором вставленной записи или `0`, если запись уже существует.
 * @throws {Error} Если произошла ошибка при выполнении SQL-запроса.
 */
function addItem(url, title = null) {
  const database = getDb();
  return new Promise((resolve, reject) => {
    database.run(
      'INSERT OR IGNORE INTO tracked_items (url, title) VALUES (?, ?)',
      [url, title],
      function (err) {
        if (err) reject(err);
        else resolve(this.lastID);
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
    database.all('SELECT * FROM tracked_items', (err, rows) => {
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
      'UPDATE tracked_items SET last_price = ?, updated_at = datetime(\'now\') WHERE id = ?',
      [newPrice, itemId],
      function (err) {
        if (err) reject(err);
        else resolve();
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
 * Закрывает соединение с базой данных, если оно открыто.
 * @returns {void}
 */
function closeDb() {
  if (db) {
    db.close();
    db = null;
  }
}

module.exports = {
  initDb,
  addItem,
  getAllItems,
  updatePrice,
  addPriceHistory,
  removeItem,
  getItemById,
  closeDb,
};

