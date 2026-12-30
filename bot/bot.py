#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Bloom Bot (Python 3.8+, только стандартная библиотека).

Присылает в чат карточку «для тебя 🌸» с inline-кнопкой «открыть» (web_app),
которая открывает Telegram Mini App с цветком.

Запуск:
    python bot.py --token "123456:ABC..." --url "https://ваш-сайт/index.html"
Токен и адрес можно задать переменными окружения TG_BOT_TOKEN и TG_WEBAPP_URL.
"""
import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

API = "https://api.telegram.org/bot{token}/{method}"


def call(token, method, payload=None, timeout=40, query=None):
    url = API.format(token=token, method=method)
    if query:
        url += "?" + urllib.parse.urlencode(query)
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
    req = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")
        raise RuntimeError(f"HTTP {e.code}: {body}")


def card(chat_id, text, button, url):
    return {
        "chat_id": chat_id,
        "text": text,
        "reply_markup": {
            "inline_keyboard": [[{"text": button, "web_app": {"url": url}}]]
        },
    }


def menu(url, button):
    return {"menu_button": {"type": "web_app", "text": button, "web_app": {"url": url}}}


def main():
    ap = argparse.ArgumentParser(description="Bloom Bot — карточка с кнопкой-цветком")
    ap.add_argument("--token", default=os.environ.get("TG_BOT_TOKEN", ""))
    ap.add_argument("--url", default=os.environ.get("TG_WEBAPP_URL", ""))
    ap.add_argument("--text", default="для тебя 🌸")
    ap.add_argument("--button", default="открыть")
    ap.add_argument("--no-menu", action="store_true", help="не настраивать кнопку меню")
    args = ap.parse_args()

    if not args.token or ":" not in args.token:
        sys.exit("Не указан токен: --token \"123456:ABC...\" (получить у @BotFather)")
    if not args.url.startswith("https://"):
        sys.exit("Нужен публичный HTTPS-адрес: --url \"https://ваш-сайт/index.html\"")

    try:
        me = call(args.token, "getMe")
        print(f"[ok] Бот на связи: @{me['result']['username']}")
    except Exception as e:
        sys.exit(f"Не удалось войти в бота: {e}")

    if not args.no_menu:
        try:
            call(args.token, "setChatMenuButton", menu(args.url, args.button))
            print("[ok] Кнопка меню настроена")
        except Exception as e:
            print(f"[warn] Кнопку меню настроить не вышло (не критично): {e}")

    print("Бот запущен. Напишите боту /start (или любое сообщение). Ctrl+C — остановить.")
    offset = 0
    try:
        old = call(args.token, "getUpdates", query={"offset": -1, "limit": 1, "timeout": 0})
        if old.get("result"):
            offset = old["result"][-1]["update_id"] + 1
    except Exception:
        pass

    errors = 0
    while True:
        try:
            resp = call(
                args.token,
                "getUpdates",
                timeout=45,
                query={"timeout": 25, "offset": offset, "allowed_updates": json.dumps(["message"])},
            )
            errors = 0
            for u in resp.get("result", []):
                offset = u["update_id"] + 1
                m = u.get("message")
                if not m:
                    continue
                chat_id = m["chat"]["id"]
                txt = (m.get("text") or "").strip()
                print(f"[msg] chat_id={chat_id}: {txt[:60]!r}")
                try:
                    if txt.startswith("/start"):
                        call(args.token, "sendMessage", card(chat_id, args.text, args.button, args.url))
                    elif txt.startswith("/id"):
                        call(args.token, "sendMessage", {"chat_id": chat_id, "text": f"Ваш chat_id: {chat_id}"})
                    elif txt.startswith("/help"):
                        call(args.token, "sendMessage", {
                            "chat_id": chat_id,
                            "text": f"Я присылаю цветок 🌸 — нажмите кнопку «{args.button}» под сообщением. /start — показать ещё раз.",
                        })
                    elif txt.startswith("/"):
                        call(args.token, "sendMessage", {
                            "chat_id": chat_id,
                            "text": f"Не знаю такую команду. Отправьте /start — пришлю цветок с кнопкой «{args.button}».",
                        })
                    else:
                        call(args.token, "sendMessage", card(chat_id, args.text, args.button, args.url))
                except Exception as e:
                    print(f"[err] не удалось ответить в {chat_id}: {e}")
        except KeyboardInterrupt:
            print("\nПока!")
            break
        except Exception as e:
            errors += 1
            if errors <= 2 or errors % 10 == 0:
                print(f"[warn] {e} — повторяю через 2 с…")
            time.sleep(2)
            if errors > 60:
                sys.exit("Слишком много ошибок подряд, выхожу.")


if __name__ == "__main__":
    main()
