// Модуль парсинга страницы Авито.
// Загружает HTML и извлекает текущую цену.

const axios = require('axios');
const cheerio = require('cheerio');
const config = require('./config');

/**
 * Извлекает числовое значение из строки с ценой.
 * Убирает все символы, кроме цифр, и преобразует в число.
 * @param {string} str Строка, содержащая цену (например, "12 500 ₽").
 * @returns {number|null} Число или null, если цифры не найдены или число некорректно.
 */
function parsePrice(str) {
  if (typeof str !== 'string') return null;
  const digits = str.replace(/[^\d]/g, '');
  if (!digits) return null;
  const price = Number(digits);
  return Number.isFinite(price) ? price : null;
}

/**
 * Пытается извлечь цену из статичной HTML-разметки.
 * Использует надёжные источники: метатеги и data-marker.
 * @param {string} html HTML-страница в виде строки.
 * @returns {number|null} Извлечённая цена или null, если не удалось найти.
 */
function extractPriceFromPage($) {
  // 1) Метатег с ценой — самый надёжный источник
  const metaPrice = $('meta[property="product:price:amount"]').attr('content');
  if (metaPrice) {
    const price = parsePrice(metaPrice);
    if (price) return price;
  }

  // 2) Метатег из микроразметки schema.org
  const itempropPrice = $('meta[itemprop="price"]').attr('content');
  if (itempropPrice) {
    const price = parsePrice(itempropPrice);
    if (price) return price;
  }

  // 3) Элемент разметки Авито с data-marker
  const markerPrice = $('[data-marker="item-view/item-price"]').first().text();
  if (markerPrice) {
    const price = parsePrice(markerPrice);
    if (price) return price;
  }

  // 4) Запасные селекторы (если вёрстка изменится)
  const fallbackSelectors = [
    '[data-marker="item-price"]',
    '[data-testid="item-price"]',
  ];
  for (const selector of fallbackSelectors) {
    const el = $(selector).first();
    if (el.length) {
      const content = el.attr('content') || el.text();
      const price = parsePrice(content);
      if (price) return price;
    }
  }
  // 5) JSON-состояние страницы
  const scripts = $('script');
  let jsonPrice = null;
  scripts.each((i, el) => {
    const text = $(el).html();
    if (!text || jsonPrice) return;
    if (text.includes('__initialData__') || text.includes('initialState') || text.includes('price')) {
      const match = text.match(/"price\w*":\s*(\d+)/);
      if (match) {
        jsonPrice = Number(match[1]);
      }
    }
  });

  return jsonPrice;
}

/**
 * Обёртка для совместимости: принимает HTML-строку.
 * @param {string} html HTML-страница в виде строки.
 * @returns {number|null} Извлечённая цена или null, если не удалось найти.
 */
function extractPriceFromHtml(html) {
  return extractPriceFromPage(cheerio.load(html));
}

/**
 * Загружает страницу по URL и извлекает название и цену товара одним запросом.
 * @param {string} url URL страницы товара.
 * @returns {Promise<{title: string|null, price: number}>} Промис с названием и ценой.
 * @throws {Error} Если не удалось загрузить страницу или извлечь цену.
 */
async function fetchItemInfo(url) {
  const response = await axios.get(url, {
    headers: config.headers,
    timeout: config.httpTimeoutMs,
    maxRedirects: 3,
    validateStatus: (status) => status >= 200 && status < 400,
  });

  const $ = cheerio.load(response.data);
  const title =
    $('[data-marker="item-title"]').first().text().trim() ||
    $('title').first().text().trim() ||
    null;

  const price = extractPriceFromPage($);
  if (!price) {
    throw new Error(`Не удалось извлечь цену из страницы: ${url}`);
  }
  return { title, price };
}

/**
 * Загружает страницу по URL и извлекает текущую цену.
 * @param {string} url URL страницы товара.
 * @returns {Promise<number>} Промис с ценой товара.
 * @throws {Error} Если не удалось загрузить страницу или извлечь цену.
 */
async function fetchPrice(url) {
  const response = await axios.get(url, {
    headers: config.headers,
    timeout: config.httpTimeoutMs,
    maxRedirects: 3,
    validateStatus: (status) => status >= 200 && status < 400,
  });

  const price = extractPriceFromHtml(response.data);
  if (!price) {
    throw new Error(`Не удалось извлечь цену из страницы: ${url}`);
  }
  return price;
}

/**
 * Загружает страницу по URL и извлекает заголовок товара.
 * @param {string} url URL страницы товара.
 * @returns {Promise<string|null>} Промис с заголовком или null, если не найден.
 * @throws {Error} Если не удалось загрузить страницу.
 */
async function fetchTitle(url) {
  const response = await axios.get(url, {
    headers: config.headers,
    timeout: config.httpTimeoutMs,
    maxRedirects: 3,
    validateStatus: (status) => status >= 200 && status < 400,
  });

  const $ = cheerio.load(response.data);
  const title =
    $('title').text().trim() ||
    $('[data-marker="item-title"]').text().trim() ||
    null;

  return title;
}

/**
 * Возвращает Promise, который разрешается через указаноe количество миллисекунд.
 * @param {number} ms Время паузы в миллисекундах.
 * @returns {Promise<void>} Промис, разрешающийся после паузы.
 */
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  fetchPrice,
  fetchTitle,
  fetchItemInfo,
  extractPriceFromHtml,
  parsePrice,
  sleep,
};

