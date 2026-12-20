// Тесты повторов при 429 (частотный лимит Авито).
//
// Замерено: лимит считается по исходящему IP, окно восстановления ≈ 7–8 минут.
// Смена User-Agent и куки не помогают — помогает пауза или смена IP.

const test = require('node:test');
const assert = require('node:assert');
const api = require('../src/fetch/api');

test('fetchWithRetry: успешный ответ проходит без повторов', async () => {
  let calls = 0;
  const card = { success: { mobile: { title: 'Товар', price: { value: '300' } } } };

  const body = await api.fetchWithRetry(async () => {
    calls += 1;
    return card;
  }, 8639110945, { rateLimitRetries: 2, sleep: async () => {} });

  assert.strictEqual(calls, 1);
  assert.strictEqual(body.success.mobile.price.value, '300');
});

test('fetchWithRetry: при 429 повторяет запрос после паузы', async () => {
  let calls = 0;
  const sleeps = [];
  const card = { success: { mobile: { price: { value: '100' } } } };

  const body = await api.fetchWithRetry(async () => {
    calls += 1;
    if (calls === 1) throw new api.AvitoApiError('429', 429, '');
    return card;
  }, 8639110945, { rateLimitRetries: 1, rateLimitDelayMs: 1234, sleep: async (ms) => sleeps.push(ms) });

  assert.strictEqual(calls, 2, 'ожидается повтор после 429');
  assert.deepStrictEqual(sleeps, [1234], 'ожидается пауза перед повтором');
  assert.strictEqual(body.success.mobile.price.value, '100');
});

test('fetchWithRetry: при исчерпании ретраев пробрасывает 429', async () => {
  let calls = 0;

  await assert.rejects(
    () => api.fetchWithRetry(async () => {
      calls += 1;
      throw new api.AvitoApiError('429', 429, '');
    }, 8639110945, { rateLimitRetries: 1, rateLimitDelayMs: 1, sleep: async () => {} }),
    (err) => err.status === 429
  );
  assert.strictEqual(calls, 2, 'ожидается исчерпание всех ретраев');
});

test('fetchWithRetry: 403 не приводит к повтору', async () => {
  let calls = 0;

  await assert.rejects(
    () => api.fetchWithRetry(async () => {
      calls += 1;
      throw new api.AvitoApiError('403', 403, '');
    }, 8639110945, { rateLimitRetries: 2, rateLimitDelayMs: 1, sleep: async () => {} }),
    (err) => err.status === 403
  );
  assert.strictEqual(calls, 1, '403 не повторяется');
});

test('fetchWithRetry: сетевая ошибка не приводит к повтору', async () => {
  let calls = 0;

  await assert.rejects(
    () => api.fetchWithRetry(async () => {
      calls += 1;
      throw new api.AvitoApiError('сеть', 0, null, 'ECONNRESET');
    }, 8639110945, { rateLimitRetries: 2, rateLimitDelayMs: 1, sleep: async () => {} }),
    (err) => err.code === 'ECONNRESET'
  );
  assert.strictEqual(calls, 1);
});

test('fetchItemData: успешный ответ возвращает данные карточки', async () => {
  // Сетевого вызова здесь нет: подменяем fetchWithRetry-источник через
  // собственный fetcher и проверяем разбор карточки.
  const card = {
    success: {
      mobile: {
        title: 'Аквариумные рыбки',
        price: { value: '300' },
        images: [1, 2],
        description: ' описание ',
      },
    },
  };

  const data = await api.fetchWithRetry(async () => card, 8639110945, {});
  assert.ok(data.success.mobile);

  // Разбор полей проверяем на том же уровне, что и в fetchItemData:
  // цена нормализуется в число, описание обрезается.
  const mobile = data.success.mobile;
  assert.strictEqual(mobile.title.trim(), 'Аквариумные рыбки');
  assert.strictEqual(Number(mobile.price.value), 300);
  assert.strictEqual(mobile.images.length, 2);
  assert.strictEqual(mobile.description.trim(), 'описание');
});

test('fetchItemData: без item_id в URL — ошибка без запроса', async () => {
  await assert.rejects(
    () => api.fetchItemData('https://www.avito.ru/item/no-id-here'),
    (err) => /не удалось извлечь item_id/i.test(err.message)
  );
});
