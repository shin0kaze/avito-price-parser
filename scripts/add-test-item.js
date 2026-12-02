/**
 * Скрипт добавляет тестовый товар в базу данных.
 * Предназначен для запуска внутри Codespace после декодирования в /tmp.
 * Использует абсолютный путь к модулю db, чтобы не зависеть от текущей директории.
 */

const db = require('/workspaces/avito-price-parser/src/db');

/**
 * Добавляет тестовый товар и выводит список всех товаров.
 * @returns {Promise<void>} Промис, который разрешается после завершения.
 */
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