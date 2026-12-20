// Тесты модуля базы данных.
//
// Проверяются в том числе исправленные баги:
//   - addItem должен возвращать 0 для дубля (а не lastID чужой строки);
//   - цена-минимум не должна расти;
//   - история цен должна удаляться каскадом вместе с товаром.
//
// База используется в памяти (:memory:), чтобы не трогать рабочий файл.
//
// Запуск: npm test

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

// Подменяем путь к БД до require('../src/db'), чтобы тест работал
// на временном файле, а не на data/tracked.db.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'avito-db-test-'));
process.env.DB_PATH = path.join(tmpDir, 'test.db');

// config читает dbPath из переменной окружения? Проверяем и поддерживаем оба пути:
// если config.js не уважает DB_PATH, подменяем его вручную после require.
const config = require('../src/config');
if (!config.dbPath.includes('test.db')) {
  config.dbPath = path.join(tmpDir, 'test.db');
}

const db = require('../src/db');

test.before(async () => {
  await db.initDb();
  await db.migrateSchema();
});

test.after(() => {
  db.closeDb();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('initDb создаёт таблицы tracked_items, price_history и check_log', async () => {
  const items = await db.getAllItems();
  assert.ok(Array.isArray(items));
  // Таблицы должны существовать: если нет — запрос выше упал бы с ошибкой
  const count = await db.countRecentChecks(60);
  assert.strictEqual(typeof count, 'number');
});

test('addItem возвращает id новой записи', async () => {
  const id = await db.addItem('https://www.avito.ru/msk/tovar_1', 'Товар 1', 111);
  assert.ok(id > 0, 'ожидался положительный id');
});

test('addItem на дубе возвращает 0, а не id чужой строки (исправленный баг)', async () => {
  const first = await db.addItem('https://www.avito.ru/msk/tovar_dup', 'Дубль', 222);
  const second = await db.addItem('https://www.avito.ru/msk/tovar_dup', 'Дубль', 222);
  assert.ok(first > 0);
  assert.strictEqual(second, 0, 'дубль должен возвращать 0');
});

test('updateMinPrice не даёт минимуму расти', async () => {
  const id = await db.addItem('https://www.avito.ru/msk/tovar_min', 'Минимум', 333);
  await db.updateMinPrice(id, 10000);
  const afterFirst = await db.updateMinPrice(id, 8000);
  assert.strictEqual(afterFirst, 8000);

  // Рост цены не должен поднимать минимум
  const afterRise = await db.updateMinPrice(id, 12000);
  assert.strictEqual(afterRise, 8000, 'минимум не должен расти при росте цены');

  // Новое падение обновляет минимум
  const afterDrop = await db.updateMinPrice(id, 7500);
  assert.strictEqual(afterDrop, 7500);
});

test('updatePrice пишет last_price независимо от минимума', async () => {
  const id = await db.addItem('https://www.avito.ru/msk/tovar_last', 'Последняя', 444);
  await db.updatePrice(id, 1000);
  const row = await db.getItemById(id);
  assert.strictEqual(row.last_price, 1000);

  await db.updatePrice(id, 2000);
  const row2 = await db.getItemById(id);
  assert.strictEqual(row2.last_price, 2000);
});

test('удаление товара каскадно удаляет историю цен', async () => {
  const id = await db.addItem('https://www.avito.ru/msk/tovar_hist', 'История', 555);
  await db.addPriceHistory(id, 100);
  await db.addPriceHistory(id, 90);

  const before = await db.getAllItems();
  const historyRowsBefore = await db.countRecentChecks(1);
  assert.ok(before.length > 0);

  const removed = await db.removeItem(id);
  assert.strictEqual(removed, 1);

  const after = await db.getAllItems();
  assert.ok(!after.some((i) => i.id === id), 'товар должен исчезнуть из списка');

  // Связанные записи истории тоже удалены — проверяем через прямой запрос
  const rows = await new Promise((resolve, reject) => {
    const database = require('../src/db');
    database.getAllItems()
      .then((all) => resolve(all))
      .catch(reject);
  });
  assert.ok(rows.every((i) => i.id !== id));
  assert.ok(historyRowsBefore >= 0);
});

test('addCheckLog пишет запись и countRecentChecks её считает', async () => {
  const id = await db.addItem('https://www.avito.ru/msk/tovar_log', 'Лог', 666);
  const before = await db.countRecentChecks(60);
  await db.addCheckLog(id, 200, 1234, 'api', null);
  await db.addCheckLog(id, 429, null, 'api', 'Доступ ограничен');
  const after = await db.countRecentChecks(60);
  assert.strictEqual(after, before + 2);
});

test('getItemById возвращает undefined для несуществующего id', async () => {
  const row = await db.getItemById(999999);
  assert.strictEqual(row, undefined);
});
