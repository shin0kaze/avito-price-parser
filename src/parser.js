// Модуль парсинга страницы Авито.
//
// Это фасад над src/fetch/*: там живут конкретные способы загрузки
// (мобильный API и HTML), здесь — единый интерфейс для остального кода.
//
// Старые функции (fetchPrice, fetchTitle, extractPriceFromHtml) сохранены
// для совместимости со скриптами диагностики.

const fetch = require('./fetch');
const html = require('./fetch/html');
const api = require('./fetch/api');

/**
 * Загружает данные товара (название и цену) выбранным способом.
 * @param {string} url URL товара на Авито.
 * @returns {Promise<{title: string|null, price: number, itemId: number|null, source: string}>}
 * @throws {Error} Если не удалось загрузить товар.
 */
async function fetchItemData(url) {
  return fetch.fetchItemData(url);
}

/**
 * Загружает страницу по URL и извлекает текущую цену (HTML-режим).
 * @param {string} url URL страницы товара.
 * @returns {Promise<number>} Промис с ценой товара.
 * @throws {Error} Если не удалось загрузить страницу или извлечь цену.
 */
async function fetchPrice(url) {
  const data = await html.fetchItemData(url);
  return data.price;
}

/**
 * Загружает страницу по URL и извлекает заголовок товара.
 * @param {string} url URL страницы товара.
 * @returns {Promise<string|null>} Промис с заголовком или null, если не найден.
 * @throws {Error} Если не удалось загрузить страницу.
 */
async function fetchTitle(url) {
  const data = await html.fetchItemData(url);
  return data.title;
}

/**
 * Возвращает Promise, который разрешается через указанное количество миллисекунд.
 * @param {number} ms Время паузы в миллисекундах.
 * @returns {Promise<void>} Промис, разрешающийся после паузы.
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  fetchItemData,
  fetchPrice,
  fetchTitle,
  extractPriceFromHtml: html.extractPriceFromHtml,
  parsePrice: html.parsePrice,
  extractItemId: api.extractItemId,
  sleep,
};
