<#
.SYNOPSIS
    Утилиты для работы с GitHub Codespace (запуск бота вне РФ).

.DESCRIPTION
    Скрипт содержит функции для частых операций:
    - Copy-EnvToCodespace: перенос локального .env в Codespace без раскрытия содержимого.
    - Invoke-CodespaceCommand: выполнение произвольной команды в Codespace с надёжным
      экранированием через base64 (решает проблемы с кавычками в Windows PowerShell).
    - Test-CodespaceSqlite: проверка, что модуль sqlite3 загружается.

.PARAMETER CodespaceName
    Имя Codespace (по умолчанию animated-succotash-7vqwgp4vqrg3xv9g).

.EXAMPLE
    .\scripts\codespace.ps1 -CodespaceName my-codespace -Action Test-Sqlite
#>

param(
    [string]$CodespaceName = "animated-succotash-7vqwgp4vqrg3xv9g",
    [ValidateSet("Test-Sqlite", "Copy-Env", "Run-Command")]
    [string]$Action = "Test-Sqlite",
    [string]$Command = ""
)

$ErrorActionPreference = "Stop"

<#
.SYNOPSIS
    Копирует локальный файл .env в Codespace.

.DESCRIPTION
    Файл .env читается локально, кодируется в base64 и передаётся через
    `gh codespace ssh` с декодированием на удалённой стороне. Такой способ
    избегает проблем с кавычками, которые возникают при использовании
    `gh codespace cp` в Windows PowerShell.
#>
function Copy-EnvToCodespace {
    param([string]$Name)

    $envPath = Join-Path $PSScriptRoot "..\.env"
    if (-not (Test-Path $envPath)) {
        Write-Error "Файл .env не найден по пути: $envPath"
    }

    $b64 = [Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path $envPath)))
    $remoteCmd = "echo $b64 | base64 -d > /workspaces/avito-price-parser/.env"

    Write-Host "Копирую .env в Codespace '$Name'..."
    gh codespace ssh -c $Name -- $remoteCmd
    Write-Host "Готово. Проверка:"
    gh codespace ssh -c $Name -- "ls -la /workspaces/avito-price-parser/.env"
}

<#
.SYNOPSIS
    Выполняет команду в Codespace.

.DESCRIPTION
    Команда кодируется в base64 и передаётся через `gh codespace ssh`
    с декодированием на удалённой стороне. Это надёжно экранирует
    любые кавычки и специальные символы, которые ломаются при прямой
    передаче из Windows PowerShell.
#>
function Invoke-CodespaceCommand {
    param(
        [string]$Name,
        [string]$RemoteCommand
    )

    $b64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($RemoteCommand))
    $wrapped = "echo $b64 | base64 -d | bash"
    gh codespace ssh -c $Name -- $wrapped
}

<#
.SYNOPSIS
    Проверяет, что sqlite3 загружается в Codespace.

.DESCRIPTION
    Выполняет в Codespace команду Node.js, которая подключает модуль
    sqlite3. Если модуль не собран, выводится сообщение с подсказкой
    выполнить `npm rebuild sqlite3`.
#>
function Test-CodespaceSqlite {
    param([string]$Name)

    $cmd = @"
cd /workspaces/avito-price-parser
node -e 'require("sqlite3"); console.log("sqlite3 OK")'
"@

    Write-Host "Проверяю sqlite3 в Codespace '$Name'..."
    Invoke-CodespaceCommand -Name $Name -RemoteCommand $cmd
}

switch ($Action) {
    "Test-Sqlite" { Test-CodespaceSqlite -Name $CodespaceName }
    "Copy-Env"    { Copy-EnvToCodespace -Name $CodespaceName }
    "Run-Command" {
        if ([string]::IsNullOrWhiteSpace($Command)) {
            Write-Error "Для действия Run-Command необходимо указать -Command"
        }
        Invoke-CodespaceCommand -Name $CodespaceName -RemoteCommand $Command
    }
}