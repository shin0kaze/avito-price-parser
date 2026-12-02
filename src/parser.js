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
 * Перебирает несколько возможных селекторов и ищет JSON-состояние страницы.
 * @param {string} html HTML-страница в виде строки.
 * @returns {number|null} Извлечённая цена или null, если не удалось найти.
 */
function extractPriceFromHtml(html) {
  const $ = cheerio.load(html);

  // Варианты селекторов, которые могут встречаться в разметке
  const selectors = [
    '[data-marker="item-price"]',
    '[itemprop="price"]',
    '[data-testid="item-price"]',
    '[class*="price"]',
  ];

  for (const selector of selectors) {
    const el = $(selector).first();
    if (el.length) {
      const content = el.attr('content') || el.text();
      const price = parsePrice(content);
      if (price) return price;
    }
  }

  // Ищем JSON-состояние страницы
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
  extractPriceFromHtml,
  parsePrice,
  sleep,
};

