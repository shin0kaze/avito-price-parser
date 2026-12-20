// Модуль Telegram-бота: интерактивные команды управления отслеживанием.
// /add <URL> — добавить товар, /list — список товаров, /remove <ID> — удалить,
// /check — запустить проверку цен немедленно.

const TelegramBot = require('node-telegram-bot-api');
const config = require('./config');
const db = require('./db');
const parser = require('./parser');
const proxy = require('./fetch/proxy');

let bot = null;

/** Экранирует спецсимволы HTML (parse_mode: HTML). */
function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const HELP_TEXT = [
  '🤖 <b>Парсер цен Авито</b>',
  '',
  'Команды:',
  '/add &lt;URL&gt; — добавить товар в отслеживание',
  '/list — показать отслеживаемые товары',
  '/remove &lt;ID&gt; — убрать товар из отслеживания',
  '/check — проверить цены прямо сейчас',
  '/help — эта справка',
  '',
  'Уведомление приходит при снижении цены.',
].join('\n');

const AVITO_URL_RE = /^https?:\/\/(?:www\.|m\.)?avito\.ru\/\S+$/i;

/**
 * Проверяет, что сообщение пришло от владельца бота (TELEGRAM_CHAT_ID).
 * Сообщения из чужих чатов игнорируются.
 * @param {Object} msg Объект сообщения Telegram.
 * @returns {boolean} true, если отправитель — владелец.
 */
function isOwner(msg) {
  return String(msg.chat.id) === String(config.telegram.chatId);
}

/** Отправляет сообщение в чат с HTML-разметкой. */
function reply(chatId, text) {
  return bot.sendMessage(chatId, text, {
    parse_mode: 'HTML',
    disable_web_page_preview: true,
  });
}

/**
 * Обрабатывает команду /add: загружает страницу товара,
 * сохраняет его в БД вместе с текущей ценой.
 */
async function handleAdd(msg, match) {
  const chatId = msg.chat.id;
  const url = match[1];

  if (!AVITO_URL_RE.test(url)) {
    await reply(chatId, '❌ Это не похоже на ссылку на товар avito.ru');
    return;
  }

  await bot.sendMessage(chatId, '⏳ Загружаю страницу товара…');
  try {
    const info = await parser.fetchItemData(url);
    const title = (info.title || 'Товар без названия').trim();
    const itemId = info.itemId || parser.extractItemId(url);

    const id = await db.addItem(url, title, itemId);
    if (id === 0) {
      // addItem возвращает 0, когда товар с таким URL уже отслеживается.
      await reply(chatId, `ℹ️ Товар уже отслеживается.\n${esc(title)}`);
      return;
    }

    // Сразу фиксируем стартовую цену, минимум и запись в истории
    await db.updatePrice(id, info.price);
    await db.updateMinPrice(id, info.price);
    await db.addPriceHistory(id, info.price);

    await reply(
      chatId,
      [
        '✅ <b>Добавлено в отслеживание</b>',
        '',
        `<b>${esc(title)}</b>`,
        `Текущая цена: <b>${info.price} ₽</b> (id: ${id})`,
        '',
        'Сообщу, когда цена снизится.',
      ].join('\n')
    );
  } catch (err) {
    // При блокировке IP сообщаем об этом прямо: обычный «сетевой сбой»
    // вводит в заблуждение, товар при этом вполне валидный.
    const blocked = require('./fetch').isBlockedError(err);
    if (blocked) {
      await reply(
        chatId,
        [
          '⚠️ Авито временно не отвечает (IP заблокирован).',
          '',
          'Товар не добавлен — попробуйте ещё раз через несколько минут.',
          'Причина: <code>' + esc(err.message) + '</code>',
        ].join('\n')
      );
      return;
    }
    await reply(chatId, `❌ Не удалось загрузить товар: ${esc(err.message)}`);
  }
}

/**
 * Обрабатывает команду /list: показывает все отслеживаемые товары.
 */
async function handleList(msg) {
  const chatId = msg.chat.id;
  const items = await db.getAllItems();

  if (!items.length) {
    await reply(chatId, '📭 Список пуст.\nДобавьте первый товар: /add &lt;ссылка на товар Авито&gt;');
    return;
  }

  const lines = items.map((it) => {
    const title = esc((it.title || 'Без названия').trim());
    const price = it.last_price != null ? `<b>${it.last_price} ₽</b>` : 'цена ещё не проверена';
    const min = it.min_price != null ? ` · минимум ${it.min_price} ₽` : '';
    return `<b>${it.id}.</b> ${title} — ${price}${min}\n${it.url}`;
  });

  // Telegram ограничивает сообщение 4096 символами — режем на части
  const chunks = [];
  let current = '';
  for (const line of lines) {
    const candidate = current ? `${current}\n\n${line}` : line;
    if (candidate.length > 3500) {
      chunks.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) chunks.push(current);

  await bot.sendMessage(chatId, `📋 Отслеживается товаров: ${items.length}`);
  for (const chunk of chunks) {
    await reply(chatId, chunk);
  }
}

/**
 * Обрабатывает команду /remove: удаляет товар по идентификатору.
 */
async function handleRemove(msg, match) {
  const chatId = msg.chat.id;
  const id = Number(match[1]);

  const changes = await db.removeItem(id);
  if (changes > 0) {
    await reply(chatId, `✅ Товар <b>${id}</b> удалён из отслеживания.`);
  } else {
    await reply(chatId, `❓ Товар с id=${id} не найден. Посмотрите список: /list`);
  }
}

/**
 * Обрабатывает команду /check: запускает внеплановую проверку цен.
 * @param {Object} msg Сообщение Telegram.
 * @param {Function} onCheck Функция запуска цикла проверки (из index.js).
 */
async function handleCheck(msg, onCheck) {
  const chatId = msg.chat.id;
  await bot.sendMessage(chatId, '⏳ Проверяю цены…');

  const summary = await onCheck();
  if (summary.skipped) {
    await reply(chatId, '⏳ Проверка уже выполняется, дождитесь завершения.');
    return;
  }

  await reply(
    chatId,
    [
      '✅ <b>Проверка завершена</b>',
      `Товаров: ${summary.total}`,
      `Уведомлений о скидках: ${summary.notified}`,
      `Ошибок: ${summary.failed}`,
      summary.blocked ? `Блокировок Авито: ${summary.blocked}` : null,
    ]
      .filter((line) => line !== null)
      .join('\n')
  );
}

/**
 * Запускает бота с обработкой команд.
 * @param {Function} onCheck Функция цикла проверки для команды /check.
 * @returns {Promise<TelegramBot>} Инстанс бота.
 * @throws {Error} Если TELEGRAM_BOT_TOKEN не задан.
 */
async function startBot(onCheck) {
  if (bot) return bot;
  if (!config.telegram.botToken) {
    throw new Error('TELEGRAM_BOT_TOKEN не задан. Проверьте файл .env');
  }

  // autoStart: false — polling запускаем сами, после того как настроили агент.
  bot = new TelegramBot(config.telegram.botToken, { polling: { autoStart: false } });

  // Telegram из этой сети напрямую недоступен (проверено: curl без прокси
  // упирается в таймаут, через SOCKS5 — 200). Поэтому подключаем бота
  // через тот же локальный прокси, что и запросы к Авито.
  //
  // Агент надо передавать через options.request: библиотека ходит через
  // пакет request, у которого агент — это опция запроса, а не опция
  // конструктора TelegramBot.
  try {
    const settings = await proxy.getProxySettings();
    if (settings) {
      const agent = proxy.createProxyAgent(settings);
      if (agent) {
        bot.options.request = Object.assign({}, bot.options.request, { agent });
        console.log(`[bot] Telegram через прокси: ${proxy.describeProxy(settings)}`);
      }
    }
  } catch (err) {
    console.error(`[bot] Не удалось настроить прокси для Telegram: ${err.message}`);
  }

  await bot.startPolling();

  // Меню команд в интерфейсе Telegram (не критично, ошибку игнорируем)
  bot
    .setMyCommands([
      { command: 'add', description: 'Добавить товар по URL' },
      { command: 'list', description: 'Список отслеживаемых товаров' },
      { command: 'remove', description: 'Удалить товар по ID' },
      { command: 'check', description: 'Проверить цены сейчас' },
      { command: 'help', description: 'Справка' },
    ])
    .catch(() => {});

  // Ошибки polling (сеть, 409-конфликт) логируем, но не роняем процесс
  bot.on('polling_error', (err) => {
    console.error(`[bot] Ошибка polling: ${err.message}`);
  });

  bot.onText(/^\/start(?:@\w+)?\s*$/i, (msg) => {
    if (!isOwner(msg)) return;
    console.log('[bot] /start от владельца');
    reply(msg.chat.id, HELP_TEXT);
  });
  bot.onText(/^\/help(?:@\w+)?\s*$/i, (msg) => {
    if (!isOwner(msg)) return;
    console.log('[bot] /help от владельца');
    reply(msg.chat.id, HELP_TEXT);
  });
  bot.onText(/^\/add(?:@\w+)?\s+(\S+)\s*$/i, async (msg, match) => {
    if (!isOwner(msg)) return;
    console.log(`[bot] /add ${match[1]}`);
    try {
      await handleAdd(msg, match);
    } catch (err) {
      console.error('[bot] /add:', err.message);
    }
  });
  bot.onText(/^\/list(?:@\w+)?\s*$/i, async (msg) => {
    if (!isOwner(msg)) return;
    console.log('[bot] /list от владельца');
    try {
      await handleList(msg);
    } catch (err) {
      console.error('[bot] /list:', err.message);
    }
  });
  bot.onText(/^\/remove(?:@\w+)?\s+(\d+)\s*$/i, async (msg, match) => {
    if (!isOwner(msg)) return;
    console.log(`[bot] /remove ${match[1]}`);
    try {
      await handleRemove(msg, match);
    } catch (err) {
      console.error('[bot] /remove:', err.message);
    }
  });
  bot.onText(/^\/check(?:@\w+)?\s*$/i, async (msg) => {
    if (!isOwner(msg)) return;
    console.log('[bot] /check от владельца');
    try {
      await handleCheck(msg, onCheck);
    } catch (err) {
      console.error('[bot] /check:', err.message);
    }
  });

  return bot;
}

/** Останавливает polling бота (при завершении работы). */
function stopBot() {
  if (bot) {
    bot.stopPolling().catch(() => {});
    bot = null;
  }
}

module.exports = { startBot, stopBot };
