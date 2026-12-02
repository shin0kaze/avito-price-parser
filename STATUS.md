# Статус и контекст разработки

## Цель

Node.js-парсер скидок на Авито с уведомлениями в Telegram. БД — SQLite. Запуск в GitHub Codespace (локальная сеть РФ блокирует Telegram).

## Ключевые данные

- Локальный репозиторий: `D:/nim/avito`
- GitHub: https://github.com/shin0kaze/avito-price-parser
- Codespace: `animated-succotash-7vqwgp4vqrg3xv9g`
- Путь в Codespace: `/workspaces/avito-price-parser`
- Бот: `@b4b1t0_bot` (BaBiTo), id `9265499834`
- Chat ID в `.env`: `6071823841`

## Что уже работает

- Парсер протестирован на локальном HTML из `sample/` — извлекает цену 300 ₽.
- `.env` перенесён в Codespace (SHA-256 локального и удалённого файлов совпадают).
- `sqlite3` работает в Codespace (нативный модуль собран корректно).
- БД инициализирована: таблицы `tracked_items`, `price_history`.
- Тестовый товар добавлен: id=1, «Аквариумные рыбки», URL `https://www.avito.ru/omsk/akvarium/akvariumnye_rybki_8639110945`.
- Токен бота валиден: `getMe` возвращает `ok:true`.

## Текущая проблема

`notifier.sendMessage()` возвращает:

```
ETELEGRAM: 400 Bad Request: chat not found
```

Причина: бот не может писать пользователю первым — пользователь должен сам начать диалог с ботом.

### Решение

1. В Telegram откройте бота `@b4b1t0_bot` и отправьте ему любое сообщение, например `/start`.
2. Запустите проверку входящих сообщений:

```powershell
$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\scripts\check-updates.js"))
gh codespace ssh -c animated-succotash-7vqwgp4vqrg3xv9g -- "echo $b64 | base64 -d > /tmp/check-updates.js && cd /workspaces/avito-price-parser && node /tmp/check-updates.js"
```

3. В ответе найдите `message.chat.id` и убедитесь, что он совпадает с `TELEGRAM_CHAT_ID` в `.env`.
4. Если отличается — обновите `TELEGRAM_CHAT_ID` в локальном `.env` и перенесите файл в Codespace:

```powershell
$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\.env"))
gh codespace ssh -c animated-succotash-7vqwgp4vqrg3xv9g -- "echo $b64 | base64 -d > /workspaces/avito-price-parser/.env"
```

5. Повторите тестовую отправку:

```powershell
$b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\scripts\test-notify.js"))
gh codespace ssh -c animated-succotash-7vqwgp4vqrg3xv9g -- "echo $b64 | base64 -d > /tmp/test-notify.js && cd /workspaces/avito-price-parser && node /tmp/test-notify.js"
```

## Вспомогательные скрипты

- `scripts/codespace.ps1` — утилиты Codespace: `Test-Sqlite`, `Copy-Env`, `Run-Command`.
- `scripts/add-test-item.js` — добавление тестового товара в БД.
- `scripts/test-notify.js` — тестовая отправка сообщения в Telegram.
- `scripts/check-env.js` — проверка переменных окружения из `.env` (без раскрытия токена).
- `scripts/check-bot-token.js` — проверка валидности токена через `getMe`.
- `scripts/check-updates.js` — получение входящих обновлений (`getUpdates`) для диагностики chat_id.

## Следующие шаги

1. Устранить `chat not found` (написать боту `/start`, при необходимости обновить chat_id).
2. Убедиться, что тестовое сообщение доходит в Telegram.
3. Запустить бота в Codespace и проверить работу планировщика.
4. Реализовать команды боту: `/add`, `/list`, `/remove`, `/check`.
5. Продумать автозапуск бота в Codespace после перезапуска (например, через `nohup` или `pm2`).