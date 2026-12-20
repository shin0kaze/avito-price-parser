# Статус и контекст разработки

## Цель

Node.js-парсер скидок на Авито с уведомлениями в Telegram. БД — SQLite.

## Среда (обновлено 2026-12-20)

- Локальная машина: Fedora Silverblue, проект в `~/Projects/AvitoParser`
- Node.js изолирован в distrobox-контейнере `node` (Node v22.23.1, npm 10.9.8)
- GitHub: https://github.com/shin0kaze/avito-price-parser
- Прежний Codespace: `animated-succotash-7vqwgp4vqrg3xv9g` (актуальность не проверялась)
- Бот: `@b4b1t0_bot` (BaBiTo), id `9265499834`
- Chat ID в `.env`: `6071823841`
- Рабочая копия для разработки: `/home/ourmars/.openclaw/workspace/avito-price-parser`
- Ветка разработки: `feature/api-fetch-backoff-fix` (база `master` = `f7d995c`)

## Что сделано (MVP)

- Проект перенесён с Win 10 / Codespace на локальный Linux-контейнер.
- Зависимости ставятся внутри контейнера: кэш npm в `/var/tmp/npm-cache`
  (в домашнюю папку не пишет), `node_modules` в каталоге проекта (60 МБ, в .gitignore).
- Каталог `data/` создаётся автоматически при первом запуске (sqlite3 больше не падает в свежем клоне).
- Реализованы команды бота: `/add <URL>`, `/list`, `/remove <ID>`, `/check`, `/start`, `/help` —
  принимаются только от владельца (`TELEGRAM_CHAT_ID`), чужие чаты игнорируются.
- `/add` фиксирует стартовую цену и запись в истории одним HTTP-запросом.
- `/check` и планировщик возвращают сводку `{total, notified, failed, blocked}`.
- SQLite: включены внешние ключи — `/remove` удаляет историю цен каскадом.
- Экранирование HTML в названиях товаров — разметка Telegram не ломается на символах `<>&`.
- Все `scripts/*` переписаны с абсолютных путей Codespace на локальные (запуск из корня проекта).
- README дополнен: команды бота, запуск в контейнере Silverblue.
- Тесты: `scripts/smoke-test.js` (БД + парсер), `tmp/*` (одноразовая диагностика).

## Что сделано 2026-12-20 (ветка `feature/api-fetch-backoff-fix`)

### Исправленные баги

| Баг | Было | Стало |
|---|---|---|
| `db.addItem` на дубле | возвращал `lastID` (id чужой строки) → проверка `if (id === 0)` в боте была мёртвой, бот отвечал «✅ Добавлено» на уже отслеживаемом товаре | возвращает `0` через `this.changes > 0 ? this.lastID : 0`; бот отвечает «ℹ️ Уже отслеживается» |
| Якорь цены | сравнение с `last_price` — рост цены перезаписывал якорь вверх, уведомления терялись | якорь — исторический минимум `min_price`; `updateMinPrice` не даёт минимуму расти |
| Порог скидки | уведомление о любом падении цены | `MIN_DISCOUNT_PERCENT` — уведомление только при снижении не меньше порога |
| `parsePrice` | склеивал все цифры подряд | возвращает `null` вместо `NaN` на мусоре и не-строках |
| `axios` в `src/fetch/html.js` | падал в Node с `ReferenceError: fetch is not defined` при `require('./src/fetch')` | заменён на нативный `https` с обработкой редиректов и таймаутов |
| Пауза между запросами | фиксированная 15–45 с | фиксированная + случайная пауза, экспоненциальный backoff с jitter, circuit breaker, rate limiter |

### Новые возможности

- **Мобильный API Авито** (`src/fetch/api.js`) — основной способ загрузки:
  `GET https://m.avito.ru/api/1/card/items/{item_id}`, нативный `https`, браузерные заголовки.
  Разбор ответа: `success.mobile.title`, `success.mobile.price.value`.
- **HTML-режим** (`src/fetch/html.js`) — запасной способ, извлечение цены из метатегов,
  `data-marker` и JSON-состояния страницы.
- **Фасад** `src/fetch/index.js` — режимы `FETCH_MODE=api|html|auto`, класс `FetchError`,
  функция `isBlockedError` (403/429/439).
- **Защита от блокировок** (`src/fetch/backoff.js`): `computeBackoff` (экспонента + потолок + jitter),
  `CircuitBreaker` (размыкается после N блокировок подряд), `RateLimiter` (окно запросов).
- **Схема БД**: поля `min_price` и `item_id` в `tracked_items`, новая таблица `check_log`,
  автомиграция для старых баз (`migrateSchema`).
- **Уведомление о блокировке** — владельцу уходит сообщение, когда канал разомкнут
  (не чаще раза в 30 минут).
- **`.env.example`** со всеми переменными и комментариями.
- **39 тестов** на `node:test` (`tests/parser.test.js`, `tests/db.test.js`, `tests/backoff.test.js`),
  включая регрессии на каждый исправленный баг.

### Измеренные факты (живые запросы)

- `GET https://m.avito.ru/api/1/card/items/8639110945` → **HTTP 200**, ~118 КБ,
  `success.mobile.title = "Аквариумные рыбки"`, `success.mobile.price.value = "300"`.
- Мобильный API отдаёт цену и заголовок без капчи и без JS-челленджа.
- Бан IP **не перманентный**: после серии 429 запросы снова возвращают 200 через минуты.
- Ранее замеренные пределы: 20 запросов подряд с паузой 1 с → 20×429;
  с паузой 20 с → 429, 200, 429, 429.
- `m.avito.ru` стоит за QRATOR; `api.avito.ru` — отдельный gateway
  (`{"message":"no Route matched with those values"}`), не используется.
- HTML-режим на этой же сети отдаёт 429 — подтверждает, что API-режим правильнее основным.

## Известные ограничения

- **Блокировка IP остаётся главным ограничением.** Паузы, backoff и circuit breaker
  снижают её частоту, но не устраняют: при устойчивом бане нужен другой IP-канал
  (резидентный прокси или VPS в другом регионе).
- **api.telegram.org блокирован из сетей РФ** (подтверждено curl'ом с этой машины: timeout).
  Для локального запуска бота нужен VPN/прокси на хосте; альтернатива — запуск в Codespace.
- **В режиме `auto` fallback при бане бесполезен** — оба канала идут через один IP.
- Живой запуск с реальным `TELEGRAM_BOT_TOKEN` не выполнялся: токенов на машине нет.
- `npm audit` показывает уязвимости в `node-telegram-bot-api` → `request` и `sqlite3` —
  обновление зависимостей не входило в задачу и не выполнялось.
- Точный порог бана Авито не измерен (зафиксирован только факт 20×429 при паузе 1 с).

## Что осталось до живого запуска (действия владельца)

1. Заполнить `TELEGRAM_BOT_TOKEN` в `.env` (у @BotFather: /mybots → API Token).
2. Написать `/start` боту `@b4b1t0_bot` (иначе будет «chat not found» — бот не может писать первым).
3. Включить VPN/прокси на хосте (пока api.telegram.org недоступен из этой сети).
4. Проверить токен: `node scripts/check-bot-token.js` → `ok:true`.
5. Проверить chat_id: `node scripts/check-updates.js` — сравнить `message.chat.id` с `.env`.
6. Тестовая отправка: `node scripts/test-notify.js` — сообщение должно прийти в Telegram.
7. Запуск: `npm start`.

## Запуск

```bash
distrobox enter node -- sh -c 'cd ~/Projects/AvitoParser && npm start'
```

Автозапуск после перезагрузки (pm2 / systemd-user) не реализован — не требовался для MVP.

## Тесты

```bash
npm test    # 39 тестов на node:test
npm run smoke-test
```
