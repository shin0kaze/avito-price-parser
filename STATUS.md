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

## Обновление 2026-12-20 (позднее вечером): HTML-заглушка QRATOR

- Коммит `cbb6081` в ветку `feature/api-fetch-backoff-fix` (PR #1), 8 коммитов, 19 файлов.
- Найдено: под баном Авито (QRATOR) отдаёт HTML-страницу
  «Доступ ограничен: проблема с IP» — раньше она превращалась в невнятную
  ошибку разбора JSON, блокировка не замечалась, backoff и circuit breaker
  не включались.
- Добавлена функция `isBlockedPage` (src/fetch/api.js), вызов в api.js и html.js,
  4 теста. Тестов: 49, все зелёные.
- Живые замеры (8 запросов, пауза 4 с): 2 успеха (200 + application/json,
  цена 300, title «Аквариумные рыбки»), 6 блокировок (429 + text/html,
  isBlockedPage=true).
- Важное уточнение: заглушка приходит со статусом 429, а не 200.
  При статусе 200 тело — настоящий JSON. Прежний вывод про «200 с HTML» неточен.
- User-Agent влияет на ответ: мобильный AvitoAndroidApp дал 200 с JSON,
  браузерный UA в тот же момент дал 429 с заглушкой. Но сразу после успеха
  серия запросов подряд снова давала 429 с тем же мобильным UA —
  решает репутация IP, а не заголовки.

## Обновление 2026-12-20 (21:15–21:35): поддержка прокси

- Коммит (в ветку `feature/api-fetch-backoff-fix`, PR #1).
- Добавлен модуль `src/fetch/proxy.js`: `parseProxyUrl`, `getProxySettings`,
  `detectAmneziaLocalProxy`, `isPortListening`, `createProxyAgent`,
  `withProxy`, `describeProxy`.
- Схемы: `http`, `https`, `socks`, `socks4`, `socks5`, `socks5h`
  (у `socks5h` DNS тоже идёт через прокси). Авторизация `user:pass@`.
  Пароль в логах маскируется как `user:***@`.
- `src/config.js`: новая переменная `AVITO_PROXY_URL`.
- `src/fetch/api.js` (`fetchCard`) и `src/fetch/html.js` (`requestHtml`)
  переведены на async и ходят через `proxy.withProxy(...)`.
  При недоступном/неверном прокси парсер не падает — работает напрямую.
- Автоопределение: если `AVITO_PROXY_URL` не задан, проверяется
  `127.0.0.1:10808` (локальный прокси Amnezia Premium, Xray SOCKS5).
  Результат кэшируется. Включается в GUI: Настройки → Локальный прокси.
- Зависимости: `https-proxy-agent ^5.0.1`, `socks-proxy-agent ^6.2.1`.
- Тесты: `tests/proxy.test.js` — 12 тестов. Всего 62, все зелёные.
- Живая проверка: автоопределение вернуло `socks5://127.0.0.1:10808`,
  запрос к m.avito.ru прошёл через прокси (в логе SOCKS-сервера
  `CONNECT 176.114.124.16:443`). Ответ 403 — ожидаемо, IP не изменился.
- `scripts/test-proxy-server.js` — минимальный SOCKS5-прокси для локальных
  проверок. Не запущен в фоне: порт 10808 должен оставаться свободным,
  иначе он замаскирует реальный прокси Amnezia.
- Разбор вариантов обхода бана (вывод):
  * смена IP (прокси / другой сервер Amnezia) — единственное, что меняет
    репутацию IP; паузы и User-Agent не помогают;
  * API Amnezia (`gw.amnezia.org`) недоступно для автоматизации: запросы
    идут через зашифрованную Go-библиотеку libagw 1.0.8, исходников нет;
  * прямой выход в обход VPN невозможен (нет root, `ip route add` →
    `Operation not permitted`), туннелирование DNS/HTTP не помогает;
  * zapret — обход DPI, бан по IP не решает;
  * публичные прокси из открытых списков непригодны: TCP открывается,
    на CONNECT ответа нет.
- Не проверено: снятие бана через прокси с российским IP end-to-end —
  рабочего внешнего прокси с российским адресом не было.

## Обновление 2026-12-20 (22:45–23:40): итоговый диагноз бана + авто-ротация IP

### Диагноз (замерено вживую)

- **Лимит Авито (QRATOR) считается по исходящему IP**, а не по User-Agent и не по кукам.
  - Серия 20 запросов с интервалом 10 с → 0 успешных, 20 × 429.
  - Пауза: t+5 → 429, t+6 → 429, t+7 → 429, **t+8 → 200** ⇒ окно восстановления ≈ 7–8 минут.
  - Ёмкость одного IP: 10 запросов с интервалом 5 с → `200 429 429 429 429 429 200 429`.
  - Смена UA не помогает: свежие `AvitoAndroidApp/8.12.5 / 8.12.6 / 8.13.0 / 8.13.1` → 429 с первого запроса.
  - Cookie jar (`srv_id`, `_avisc`, `_adcc`) → 1×200, затем 7×429.
  - **Смена IP снимает блокировку мгновенно**: NL-IP дал 200 `application/json`
    сразу после исчерпания RU-IP, без паузы.
  - Десктопный UA → 403 всегда (отдельная причина), мобильный → 200 на неисчерпанном IP.

### Реализация в парсере

- `src/fetch/userAgent.js` — пул из 7 мобильных User-Agent (`UserAgentPool`).
- `src/fetch/api.js` — экспортируемая чистая функция `fetchWithRetry(fetcher, itemId, options)`:
  повтор при 429 с паузой и ротацией UA; 403 и сетевые ошибки не повторяются.
- `src/fetch/rotateIp.js` — **авто-ротация IP через Amnezia**:
  `decodeConfig`, `extractXrayConfig`, `fetchGatewayConfig`, `rotateToCountry`,
  `probeExitIp`, `nextCountry`.
- `src/fetch/index.js` — при 429 вызывается `rotateIpAfterRateLimit()`: перебор стран
  по кругу → перезапуск Xray на том же SOCKS5-порту 10808 → повтор запроса.
- `src/config.js` — `rateLimitRetries`, `rateLimitRetryDelayMs`, `rotateIpOnRateLimit`,
  `rotateIpCountries`, `rotateIpMaxAttempts`.
- Тесты: `tests/api.test.js` (7), `tests/userAgent.test.js` (8), `tests/rotateIp.test.js` (8),
  `tests/proxy.test.js` — **всего 85, все зелёные**.

### Проверено вживую

- `rotateIp.fetchGatewayConfig('nl')` → gateway ответил `http_status=201`,
  конфиг декодирован, hostName `179.254.119.105`, outbound `139.28.217.250` (NL).
- `rotateIp.rotateToCountry('nl')` → **5.0 с**, exit IP `139.28.217.250`.
- Запрос к `m.avito.ru/api/1/card/items/8639110945` через прокси → **200 application/json**.

### Не проверено

- Авто-ротация в полном цикле парсера (429 → смена страны → 200) — тест шёл,
  но итоговый прогон не подтверждён на момент записи.
- Стабильность ротации в длинном цикле: проверен только одиночный случай NL.
- Единый лимит у `www.avito.ru` (JSON-ошибка) и `m.avito.ru` (HTML QRATOR) — вся
  диагностика велась на `m.avito.ru`.
