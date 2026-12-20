// Тесты парсера цен и модуля извлечения данных.
//
// Запуск: npm test

const test = require('node:test');
const assert = require('node:assert');

const html = require('../src/fetch/html');
const api = require('../src/fetch/api');

// --- Извлечение цены из HTML -------------------------------------------

test('extractPriceFromHtml: метатег product:price:amount', () => {
  const price = html.extractPriceFromHtml(
    '<meta property="product:price:amount" content="12500">'
  );
  assert.strictEqual(price, 12500);
});

test('extractPriceFromHtml: метатег itemprop=price с пробелами', () => {
  const price = html.extractPriceFromHtml('<meta itemprop="price" content="7 900">');
  assert.strictEqual(price, 7900);
});

test('extractPriceFromHtml: data-marker item-view/item-price', () => {
  const price = html.extractPriceFromHtml(
    '<span data-marker="item-view/item-price">45 000 ₽</span>'
  );
  assert.strictEqual(price, 45000);
});

test('extractPriceFromHtml: запасной селектор data-marker=item-price', () => {
  const price = html.extractPriceFromHtml('<span data-marker="item-price">1 234 ₽</span>');
  assert.strictEqual(price, 1234);
});

test('extractPriceFromHtml: запасной селектор data-testid', () => {
  const price = html.extractPriceFromHtml('<div data-testid="item-price">999 ₽</div>');
  assert.strictEqual(price, 999);
});

test('extractPriceFromHtml: цена из JSON-состояния страницы', () => {
  const price = html.extractPriceFromHtml(
    '<script>window.__initialData__={"price":32100}</script>'
  );
  assert.strictEqual(price, 32100);
});

test('extractPriceFromHtml: цены нет — возвращается null', () => {
  assert.strictEqual(html.extractPriceFromHtml('<div>ничего тут</div>'), null);
});

test('extractPriceFromHtml: пустая строка не падает', () => {
  assert.strictEqual(html.extractPriceFromHtml(''), null);
});

// --- parsePrice: граничные случаи --------------------------------------

test('parsePrice: разделители разрядов и символ валюты', () => {
  assert.strictEqual(html.parsePrice('12 500 ₽'), 12500);
  assert.strictEqual(html.parsePrice('1 234 567'), 1234567);
  assert.strictEqual(html.parsePrice('65 000 руб.'), 65000);
});

test('parsePrice: мусор и не-строки дают null, а не NaN', () => {
  assert.strictEqual(html.parsePrice(''), null);
  assert.strictEqual(html.parsePrice('abc'), null);
  assert.strictEqual(html.parsePrice(null), null);
  assert.strictEqual(html.parsePrice(undefined), null);
  assert.strictEqual(html.parsePrice(123), null);
});

// --- Мобильный API: извлечение item_id ---------------------------------

test('extractItemId: id в конце пути', () => {
  assert.strictEqual(
    api.extractItemId('https://www.avito.ru/omsk/akvarium/akvariumnye_rybki_8639110945'),
    8639110945
  );
});

test('extractItemId: id со знаком вопроса в конце', () => {
  assert.strictEqual(api.extractItemId('https://www.avito.ru/msk/iphone_15_123456789?src=1'), 123456789);
});

test('extractItemId: id отсутствует — null', () => {
  assert.strictEqual(api.extractItemId('https://www.avito.ru/msk/kategoriya'), null);
  assert.strictEqual(api.extractItemId('https://www.avito.ru/msk/abc_0'), null);
  assert.strictEqual(api.extractItemId(null), null);
});

// --- Мобильный API: проверка данных карточки --------------------------

test('hasCardData: полноценная карточка распознаётся', () => {
  const body = { success: { mobile: { price: { value: '300' }, title: 'Рыбки' } } };
  assert.strictEqual(api.hasCardData(body), true);
});

test('hasCardData: "успешный" пустой ответ отвергается', () => {
  // При неполных заголовках API отдаёт 200 с {"success":{"":null}} —
  // такой ответ не должен считаться данными товара.
  assert.strictEqual(api.hasCardData({ success: { '': null } }), false);
  assert.strictEqual(api.hasCardData({ success: { mobile: null } }), false);
  assert.strictEqual(api.hasCardData({ success: { mobile: { price: { value: '' } } } }), false);
  assert.strictEqual(api.hasCardData({ success: { mobile: { price: { value: '0' } } } }), false);
  assert.strictEqual(api.hasCardData({}), false);
  assert.strictEqual(api.hasCardData(null), false);
});

test('normalizePrice: приводит к числу и отбрасывает мусор', () => {
  assert.strictEqual(api.normalizePrice('300'), 300);
  assert.strictEqual(api.normalizePrice('1 200 ₽'), 1200);
  assert.strictEqual(api.normalizePrice(''), null);
  assert.strictEqual(api.normalizePrice(null), null);
  assert.strictEqual(api.normalizePrice('abc'), null);
  assert.strictEqual(api.normalizePrice('0'), null);
});

// --- Ошибки API: классификация блокировок -----------------------------

test('AvitoApiError: isBlocked определяет 403/429/439', () => {
  assert.strictEqual(new api.AvitoApiError('x', 403).isBlocked, true);
  assert.strictEqual(new api.AvitoApiError('x', 429).isBlocked, true);
  assert.strictEqual(new api.AvitoApiError('x', 439).isBlocked, true);
  assert.strictEqual(new api.AvitoApiError('x', 404).isBlocked, false);
  assert.strictEqual(new api.AvitoApiError('x', 200).isBlocked, false);
});

test('AvitoApiError: ошибка извлечения item_id не считается блокировкой', () => {
  // Товар с некорректным URL — ошибка данных, а не бан IP.
  // Для неё не нужен backoff и не должен размыкаться circuit breaker.
  const err = new api.AvitoApiError('Не удалось извлечь item_id из URL: https://www.avito.ru/loop/1', 0, null);
  assert.strictEqual(err.isBlocked, false);
});

test('fetchItemData в api-режиме падает с понятной ошибкой на URL без item_id', async () => {
  await assert.rejects(
    () => api.fetchItemData('https://www.avito.ru/loop/1'),
    (err) => {
      assert.match(err.message, /Не удалось извлечь item_id/);
      assert.strictEqual(err.isBlocked, false);
      return true;
    }
  );
});

test('AvitoApiError: обрыв соединения (socket hang up) считается блокировкой', () => {
  // Под баном Авито рвёт соединение без ответа. Если это не считать
  // блокировкой, backoff и circuit breaker не включатся и парсер
  // будет долбить заблокированный IP.
  const hangUp = new api.AvitoApiError('Сетевая ошибка Avito API: socket hang up', 0, null, 'ECONNRESET');
  assert.strictEqual(hangUp.isBlocked, true);
});

test('AvitoApiError: таймаут не считается блокировкой', () => {
  // Таймаут может означать просто медленный ответ, а не бан
  const timeout = new api.AvitoApiError('Таймаут запроса к Avito API', 0, null, 'ETIMEDOUT');
  assert.strictEqual(timeout.isBlocked, false);
});

test('isBlockedError в фасаде распознаёт сетевой обрыв', () => {
  const fetchFacade = require('../src/fetch');
  assert.strictEqual(
    fetchFacade.isBlockedError(new api.AvitoApiError('socket hang up', 0, null, 'ECONNRESET')),
    true
  );
  assert.strictEqual(
    fetchFacade.isBlockedError(new api.AvitoApiError('таймаут', 0, null, 'ETIMEDOUT')),
    false
  );
  assert.strictEqual(fetchFacade.isBlockedError(new api.AvitoApiError('404', 404, null, null)), false);
});

// --- HTML-заглушка QRATOR при бане (HTTP 200 вместо JSON) --------------

test('isBlockedPage: распознаёт заглушку «Доступ ограничен»', () => {
  const stub = '<!DOCTYPE html><html><head><title>Доступ ограничен</title></head>' +
    '<body><h1>Доступ ограничен: проблема с IP</h1></body></html>';
  assert.strictEqual(api.isBlockedPage(stub), true);
});

test('isBlockedPage: настоящий JSON не считается заглушкой', () => {
  const body = { success: { mobile: { price: { value: '300' } } } };
  assert.strictEqual(api.isBlockedPage(JSON.stringify(body)), false);
  assert.strictEqual(api.isBlockedPage('{"error":"что-то"}'), false);
});

test('isBlockedPage: пустая и не-строковая вводная — не заглушка', () => {
  assert.strictEqual(api.isBlockedPage(''), false);
  assert.strictEqual(api.isBlockedPage(null), false);
  assert.strictEqual(api.isBlockedPage(undefined), false);
  assert.strictEqual(api.isBlockedPage(12345), false);
});

test('isBlockedError: заглушка QRATOR считается блокировкой', () => {
  const fetchFacade = require('../src/fetch');
  const err = new api.AvitoApiError('Доступ ограничен: проблема с IP', 429, '<html>');
  assert.strictEqual(fetchFacade.isBlockedError(err), true);
});
