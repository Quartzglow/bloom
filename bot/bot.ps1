<#
  Bloom Bot — присылает в чат карточку «для тебя 🌸» с кнопкой «открыть».
  Кнопка — это Telegram Mini App (inline-кнопка типа web_app), которая открывает
  вашу страницу с цветком на весь экран.

  Запуск (нужен только Windows PowerShell 5.1 и интернет):
    powershell -ExecutionPolicy Bypass -File .\bot\bot.ps1 -Token "123456:ABC..." -WebAppUrl "https://ваш-сайт/index.html"

  Параметры:
    -Token       токен бота от @BotFather (или переменная окружения TG_BOT_TOKEN)
    -WebAppUrl   публичный HTTPS-адрес страницы app/index.html (или TG_WEBAPP_URL)
    -Text        текст сообщения (по умолчанию «для тебя 🌸»)
    -ButtonText  надпись на кнопке (по умолчанию «открыть»)
    -NoMenuButton  не настраивать кнопку меню слева внизу
    -Proxy       HTTP-прокси, если api.telegram.org не открывается напрямую, напр. "http://127.0.0.1:8080"
                 (или переменная окружения TG_PROXY). При включённом системном VPN обычно не нужен.
    -DryRun      только показать JSON, который будет отправлен в Telegram (токен не нужен)
#>
param(
  [string]$Token = $env:TG_BOT_TOKEN,
  [string]$WebAppUrl = $env:TG_WEBAPP_URL,
  [string]$Text = "для тебя 🌸",
  [string]$ButtonText = "открыть",
  [string]$Proxy = $env:TG_PROXY,
  [switch]$NoMenuButton,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

function Log([string]$msg, [string]$color = 'Gray') {
  Write-Host ("[{0}] {1}" -f (Get-Date).ToString('HH:mm:ss'), $msg) -ForegroundColor $color
}

function Get-ErrorText($err) {
  try {
    $resp = $err.Exception.Response
    if ($resp) {
      $sr = New-Object IO.StreamReader($resp.GetResponseStream())
      $body = $sr.ReadToEnd()
      if ($body) { return $body }
    }
  } catch {}
  return $err.Exception.Message
}

# POST JSON в метод Bot API (тело — UTF-8 байты, иначе кириллица и эмодзи ломаются в PS 5.1)
function Invoke-Telegram([string]$Method, $Payload = $null, [int]$TimeoutSec = 30) {
  $uri = "https://api.telegram.org/bot$Token/$Method"
  $req = @{ Uri = $uri; TimeoutSec = $TimeoutSec }
  if ($Proxy) { $req.Proxy = $Proxy }
  if ($null -eq $Payload) {
    $req.Method = 'Get'
    return Invoke-RestMethod @req
  }
  $json = $Payload | ConvertTo-Json -Depth 10 -Compress
  $req.Method = 'Post'
  $req.ContentType = 'application/json; charset=utf-8'
  $req.Body = [Text.Encoding]::UTF8.GetBytes($json)   # UTF-8 байты, иначе кириллица и эмодзи ломаются в PS 5.1
  return Invoke-RestMethod @req
}

# Сообщение с inline-кнопкой web_app: именно такая кнопка открывает Mini App
function New-CardPayload([long]$ChatId) {
  $btn = [ordered]@{ text = $ButtonText; web_app = [ordered]@{ url = $WebAppUrl } }
  $row = [object[]]@($btn)
  $kb = , $row                               # [[ { ... } ]] — массив рядов кнопок
  return [ordered]@{
    chat_id = $ChatId
    text = $Text
    reply_markup = [ordered]@{ inline_keyboard = $kb }
  }
}

function New-MenuPayload() {
  return [ordered]@{
    menu_button = [ordered]@{
      type = 'web_app'
      text = $ButtonText
      web_app = [ordered]@{ url = $WebAppUrl }
    }
  }
}

# ---------- режим проверки: печатаем JSON и выходим ----------
if ($DryRun) {
  if (-not $WebAppUrl) { $WebAppUrl = 'https://example.netlify.app/index.html' }
  Write-Host '--- sendMessage ---'
  Write-Host ((New-CardPayload 123456789) | ConvertTo-Json -Depth 10)
  Write-Host '--- setChatMenuButton ---'
  Write-Host ((New-MenuPayload) | ConvertTo-Json -Depth 10)
  exit 0
}

# ---------- проверки перед запуском ----------
if (-not $Token -or $Token -notmatch '^\d+:[A-Za-z0-9_-]+$') {
  Write-Host ''
  Write-Host 'Не указан или не похож на настоящий токен бота.' -ForegroundColor Red
  Write-Host 'Возьмите токен у @BotFather (команда /newbot или /token) и запустите:' -ForegroundColor Yellow
  Write-Host '  powershell -ExecutionPolicy Bypass -File .\bot\bot.ps1 -Token "123456:ABC..." -WebAppUrl "https://ваш-сайт/index.html"' -ForegroundColor Yellow
  Write-Host ''
  exit 1
}
if (-not $WebAppUrl -or $WebAppUrl -notmatch '^https://') {
  Write-Host ''
  Write-Host 'Не указан WebAppUrl или он не начинается с https://.' -ForegroundColor Red
  Write-Host 'Telegram открывает Mini App только по публичному HTTPS-адресу.' -ForegroundColor Yellow
  Write-Host 'Пример: -WebAppUrl "https://ваш-сайт.netlify.app/index.html"' -ForegroundColor Yellow
  Write-Host ''
  exit 1
}

# ---------- проверяем токен ----------
try {
  $me = Invoke-Telegram 'getMe'
  Log ("Бот на связи: @" + $me.result.username + " (" + $me.result.first_name + ")") 'Green'
} catch {
  Log ("Не удалось войти в бота. Проверьте токен и интернет. Ответ: " + (Get-ErrorText $_)) 'Red'
  exit 1
}

# ---------- кнопка меню слева внизу (необязательно, но удобно) ----------
if (-not $NoMenuButton) {
  try {
    $r = Invoke-Telegram 'setChatMenuButton' (New-MenuPayload)
    if ($r.ok) { Log 'Кнопка меню настроена — цветок можно открыть и из меню слева внизу.' 'DarkGray' }
  } catch {
    Log ("Кнопку меню настроить не удалось (не критично): " + (Get-ErrorText $_)) 'DarkYellow'
  }
}

function Send-Card([long]$ChatId) {
  try {
    $r = Invoke-Telegram 'sendMessage' (New-CardPayload $ChatId)
    if ($r.ok) { Log ("Карточка «$Text» отправлена в чат $ChatId") 'Green' }
    else { Log ("Telegram отказал: " + ($r | ConvertTo-Json -Compress -Depth 5)) 'Red' }
  } catch {
    Log ("Не удалось отправить карточку: " + (Get-ErrorText $_)) 'Red'
  }
}

function Send-Plain([long]$ChatId, [string]$msg) {
  try {
    $r = Invoke-Telegram 'sendMessage' ([ordered]@{ chat_id = $ChatId; text = $msg })
  } catch {
    Log ("Не удалось ответить в чат $ChatId : " + (Get-ErrorText $_)) 'Red'
  }
}

# ---------- пропускаем старые сообщения, накопившиеся пока бот был выключен ----------
$offset = 0
try {
  $old = Invoke-Telegram 'getUpdates?offset=-1&limit=1&timeout=0'
  $arr = @($old.result)
  if ($arr.Count -gt 0 -and $null -ne $arr[0]) { $offset = [long]$arr[0].update_id + 1 }
} catch {}

Log 'Бот запущен. Откройте чат с ботом и отправьте /start (или просто любое сообщение).' 'Cyan'
Log 'Остановить: Ctrl+C.  Команды в чате: /start — карточка с цветком, /id — ваш chat_id, /help — подсказка.' 'DarkGray'

$errors = 0
while ($true) {
  try {
    $resp = Invoke-Telegram ("getUpdates?timeout=25&offset={0}&allowed_updates=%5B%22message%22%5D" -f $offset) $null 45
    $errors = 0
    $updates = @($resp.result)
    foreach ($u in $updates) {
      if ($null -eq $u) { continue }
      $offset = [long]$u.update_id + 1
      $m = $u.message
      if ($null -eq $m) { continue }
      $chatId = [long]$m.chat.id
      $txt = ''
      if ($m.text) { $txt = ([string]$m.text).Trim() }
      Log ("Сообщение от chat_id=$chatId : " + ($(if ($txt.Length -gt 60) { $txt.Substring(0, 60) + '…' } else { $txt }))) 'DarkGray'
      if ($txt -match '^/start') {
        Send-Card $chatId
      } elseif ($txt -match '^/id') {
        Send-Plain $chatId ("Ваш chat_id: $chatId")
      } elseif ($txt -match '^/help') {
        Send-Plain $chatId ("Я присылаю цветок 🌸 — нажмите кнопку «$ButtonText» под сообщением. /start — показать ещё раз, /id — узнать chat_id.")
      } elseif ($txt.StartsWith('/')) {
        Send-Plain $chatId ("Не знаю такую команду. Отправьте /start — пришлю цветок с кнопкой «$ButtonText».")
      } else {
        Send-Card $chatId
      }
    }
  } catch {
    $errors++
    $et = Get-ErrorText $_
    if ($errors -le 2 -or ($errors % 10) -eq 0) {
      Log ("Сеть/Telegram: $et — повторяю через пару секунд…") 'DarkYellow'
    }
    Start-Sleep -Seconds 2
    if ($errors -gt 60) { Log 'Слишком много ошибок подряд, выхожу.' 'Red'; exit 1 }
  }
}
