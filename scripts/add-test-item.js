/**
 * Скрипт добавляет тестовый товар в базу данных.
 * Запуск из корня проекта: node scripts/add-test-item.js
 */
const db = require('../src/db');

async function main() {
  await db.addItem(
    'https://www.avito.ru/omsk/akvarium/akvariumnye_rybki_8639110945',
    'Аквариумные рыбки'
  );

  const items = await db.getAllItems();
  console.log(JSON.stringify(items, null, 2));

  db.closeDb();
}

main().catch((err) => {
  console.error(err);
  db.closeDb();
  process.exit(1);
});
