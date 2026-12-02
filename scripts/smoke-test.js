/**
 * Смоук-тест локального окружения: БД + парсер.
 * Запуск из корня проекта: node scripts/smoke-test.js
 */
const db = require('../src/db');
const parser = require('../src/parser');

async function main() {
  // 1) База данных
  await db.initDb();
  console.log('DB: init OK');

  const id = await db.addItem(
    'https://www.avito.ru/omsk/akvarium/akvariumnye_rybki_8639110945',
    'Аквариумные рыбки'
  );
  console.log('DB: addItem ->', id === 0 ? 'уже есть' : `id=${id}`);

  const items = await db.getAllItems();
  console.log('DB: всего товаров =', items.length);

  // 2) Парсер на тестовом товаре из STATUS.md
  try {
    const info = await parser.fetchItemInfo(
      'https://www.avito.ru/omsk/akvarium/akvariumnye_rybki_8639110945'
    );
    console.log('PARSER OK:', JSON.stringify(info).slice(0, 300));
  } catch (e) {
    console.log(
      'PARSER ERR:',
      e.message,
      e.response ? `(status ${e.response.status})` : '(нет HTTP-ответа)'
    );
  } finally {
    db.closeDb();
  }
}

main().catch((e) => {
  console.error('SMOKE FAIL:', e.message);
  process.exit(1);
});
