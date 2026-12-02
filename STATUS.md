# Статус и контекст разработки

## Цель

Node.js-парсер скидок на Авито с уведомлениями в Telegram. БД — SQLite.

## Среда (обновлено 2026-12-03)

- Локальная машина: Fedora Silverblue, проект в `~/Projects/AvitoParser`
- Node.js изолирован в distrobox-контейнере `node` (Node v22.23.1, npm 10.9.8)
- GitHub: https://github.com/shin0kaze/avito-price-parser
- Прежний Codespace: `animated-succotash-7vqwgp4vqrg3xv9g` (актуальность не проверялась)
- Бот: `@b4b1t0_bot` (BaBiTo), id `9265499834`
- Chat ID в `.env`: `6071823841`

## Что сделано (MVP)

- Проект перенесён с Win 10 / Codespace на локальный Linux-контейнер.
- Зависимости ставятся внутри контейнера: кэш npm в `/var/tmp/npm-cache`
  (в домашнюю папку не пишет), `node_modules` в каталоге проекта (60 МБ, в .gitignore).
- Каталог `data/` создаётся автоматически при первом запуске (sqlite3 больше не падает в свежем клоне).
- Реализованы команды бота: `/add <URL>`, `/list`, `/remove <ID>`, `/check`, `/start`, `/help` —
  принимаются только от владельца (`TELEGRAM_CHAT_ID`), чужие чаты игнорируются.
- `/add` фиксирует стартовую цену и запись в истории одним HTTP-запросом (`parser.fetchItemInfo`).
- `/check` и планировщик возвращают сводку `{total, notified, failed}`.
- SQLite: включены внешние ключи — `/remove` удаляет историю цен каскадом.
- Экранирование HTML в названиях товаров — разметка Telegram не ломается на символах `<>&`.
- Все `scripts/*` переписаны с абсолютных путей Codespace на локальные (запуск из корня проекта).
- README дополнен: команды бота, запуск в контейнере Silverblue.
- Тесты: `scripts/smoke-test.js` (БД + парсер), `tmp/*` (одноразовая диагностика).

## Известные ограничения

- **Авито отвечает 429/439 (антибот, JS-челлендж) на не-браузерные клиенты (axios).**
  Живой парсинг не работает не только локально, но и не работал бы из любой сети;
  в Codespace его тоже ни разу не проверяли живьём (тестировали на HTML из `sample/`).
  Логика извлечения цены проверена на заглушках: все 3 источника (meta product:price,
  data-marker, JSON в скриптах) извлекаются корректно.
  README проекта принципиально не обходит капчу и не использует обходные пути.
  Вариант на будущее: headless-браузер (playwright/puppeteer) — требует решения владельца.
- **api.telegram.org блокирован из сетей РФ** (подтверждено curl'ом с этой машины: timeout).
  Для локального запуска бота нужен VPN/прокси на хосте; альтернатива — запуск в Codespace.

## Что осталось до живого запуска (действия владельца)

1. Заполнить `TELEGRAM_BOT_TOKEN` в `.env` (у @BotFather: /mybots → API Token).
2. Написать `/start` боту `@b4b1t0_bot` (иначе будет «chat not found» — бот не может писать первым).
3. Включить VPN/прокси на хосте (пока api.telegram.org недоступен из этой сети).
4. Проверить токен: `distrobox enter node -- node ~/Projects/AvitoParser/scripts/check-bot-token.js` → `ok:true`.
5. Проверить chat_id: `node scripts/check-updates.js` — сравнить `message.chat.id` с `.env`.
6. Тестовая отправка: `node scripts/test-notify.js` — сообщение должно прийти в Telegram.
7. Запуск: `distrobox enter node -- sh -c 'cd ~/Projects/AvitoParser && npm start'`.

## Запуск

```bash
distrobox enter node -- sh -c 'cd ~/Projects/AvitoParser && npm start'
```

Автозапуск после перезагрузки (pm2 / systemd-user) не реализован — не требовался для MVP.
