# opencode-free-usage-chip

**Версия: 0.3.0**

Чип в шапке сессии OpenCode Desktop: сколько запросов вы сделали на Free-плане, насколько вы близко к порогу, после которого лимит уже срабатывал, и точное время сброса.

![screenshot](screenshot.png)

```
⚡ 42/66 · 15ч44
```

- **42** — запросы (`steps`) с момента последнего сброса, из `experimental.session.stats`.
- **66** — самый ранний известный обрыв: минимальное число запросов, после которого реально приходила ошибка `provider.free-limit`. Считается автоматически по вашей истории, это не официальная квота.
- **15ч44** — время до сброса, взятое из `retryAfterMs` реальных ошибок лимита.

Состояния:

| Чип | Значение |
| --- | --- |
| `⚡ 20/66` зелёный | далеко до порога |
| `⚡ 45/66` жёлтый | больше 60% порога |
| `⚠ 70/66` красный | порог пройден: лимит может сработать в любой момент |
| `⛔ до 08:41` | лимит блокирует прямо сейчас (живое событие) |

Клик по чипу (или команда **Free usage: details** в палитре команд) открывает сводку: темп, прогноз до порога, последний обрыв, расход токенов.

## Установка

Нужен **OpenCode Desktop 2.4+**. GUI-API плагинов пока помечен как экспериментальный, поэтому после крупного обновления Desktop плагин может потребовать обновления.

Из npm:

```jsonc
// ~/.config/opencode/opencode.json
{
  "plugins": [
    { "package": "opencode-free-usage-chip" }
  ]
}
```

Из локальной папки:

```jsonc
{
  "plugins": [
    { "package": "C:/Users/you/.config/opencode/free-usage-chip" }
  ]
}
```

Затем `opencode-cli reload` или перезапуск приложения.

## Почему знаменатель выученный

OpenCode не отдаёт остаток бесплатных запросов: `experimental.usage.limits` на Free возвращает `null`. Квота к тому же общая на аккаунт и сеть, поэтому фиксированного числа не существует — на одной машине за две недели порог гулял примерно от 66 до 200 запросов.

Знаменатель «прошлый обрыв» пробовали и отказались: чип показывал `92/146` за минуты до того, как лимит сработал на 96. Поэтому плагин берёт **самый маленький обрыв за последние 14 дней** — самую раннюю точку, где лимит уже точно останавливал. Пройти её значит оказаться в зоне, где лимит может сработать в любой момент; именно это и означает красный цвет.

## Опции

```jsonc
{
  "package": "opencode-free-usage-chip",
  "options": {
    "limit": 0,          // 0 = учиться автоматически; >0 = зафиксировать знаменатель
    "warnRatio": 0.6,    // доля порога, с которой чип становится жёлтым
    "dangerRatio": 0.9,  // доля порога, с которой чип становится красным
    "floorDays": 14,     // за сколько дней искать самый ранний обрыв
    "warnBefore": 10,    // за сколько запросов до порога показать предупреждение
    "notify": true,      // показывать предупреждения тостами
    "warn": 60,          // абсолютные пороги, только если задан `limit`
    "danger": 90,
    "resetHourUtc": 0,   // запасной якорь сброса (00:41 UTC = 08:41 UTC+8)
    "resetMinuteUtc": 41,
    "refreshMs": 5000,   // как часто опрашивать статистику
    "historyMs": 300000, // как часто перечитывать историю обрывов
    "maxSessions": 8     // сколько сессий просматривать
  }
}
```

## Как это работает

1. Раз в `historyMs` плагин перечисляет последние сессии и читает их сообщения `idle`.
2. У сообщений с ошибкой `provider.free-limit` есть `retryAfterMs`; `time + retryAfterMs` — точный момент сброса.
3. Для каждого такого окна запрашивается `experimental.session.stats`: сколько шагов и токенов успело пройти до обрыва.
4. Минимальное число шагов становится знаменателем; якорь сброса берётся оттуда же, поэтому и обратный отсчёт, и границы окна настоящие.
5. Живая ошибка сразу переключает чип в `⛔`; следующий успешный шаг или сам сброс возвращают его обратно.
6. Темп считается за последний час и превращается в прогноз «порог через ~35 мин».

В конфиг ничего не пишется: история каждый раз перечитывается с сервера, поэтому переживает перезагрузку плагина и приложения.

## Ограничения

- Официального остатка квоты не существует: число после слэша — самый ранний **наблюдавшийся** обрыв, а не обещание.
- Другие устройства на том же аккаунте/сети расходуют тот же пул, поэтому обрыв может прийти раньше обычного.
- Интерфейс плагина на русском.

## Лицензия

MIT

---

<details>
<summary><b>English version</b></summary>

# opencode-free-usage-chip

**Version: 0.3.0**

A tiny chip in the OpenCode Desktop session header that shows how many requests you have made on the Free plan today, how close you are to the point where the limit has stopped you before, and the exact time of the reset.

```
⚡ 42/66 · 15ч44
```

- **42** — model requests (`steps`) since the last reset, from `experimental.session.stats`.
- **66** — the earliest cutoff ever observed: the smallest number of requests after which a real `provider.free-limit` error occurred. Learned automatically from your own history; not an official quota.
- **15ч44** — time until the reset, taken from `retryAfterMs` on real limit errors.

States:

| Chip | Meaning |
| --- | --- |
| `⚡ 20/66` green | well below the cutoff |
| `⚡ 45/66` amber | past 60% of the cutoff |
| `⚠ 70/66` red | past the cutoff: the limit can fire at any moment |
| `⛔ до 08:41` | the limit is blocking you right now (live event) |

Click the chip (or run **Free usage: details** from the command palette) for the full picture: pace, forecast, last cutoff and token usage.

### Install

Requires **OpenCode Desktop 2.4+**. The GUI plugin API is still marked experimental, so a future Desktop update may need a plugin update.

From npm:

```jsonc
// ~/.config/opencode/opencode.json
{
  "plugins": [
    { "package": "opencode-free-usage-chip" }
  ]
}
```

From a local checkout:

```jsonc
{
  "plugins": [
    { "package": "C:/Users/you/.config/opencode/free-usage-chip" }
  ]
}
```

Then run `opencode-cli reload` or restart the app.

### Why the denominator is learned

OpenCode does not expose a remaining-free-requests API: `experimental.usage.limits` returns `null` on the Free plan. The allowance also appears to be shared per account and network, so it is not a fixed number — on one machine the cutoff ranged roughly from 66 to 200 requests over two weeks.

A "last cutoff" denominator was tried and rejected: the chip showed `92/146` minutes before the limit actually hit at 96. So the plugin uses the **smallest cutoff in the last 14 days** — the earliest point the limit is known to have stopped you. Passing it means the limit can fire at any moment, which is exactly what the red state says.

### Options

```jsonc
{
  "package": "opencode-free-usage-chip",
  "options": {
    "limit": 0,          // 0 = learn automatically; >0 = pin a denominator
    "warnRatio": 0.6,    // share of the cutoff that turns the chip amber
    "dangerRatio": 0.9,  // share that turns it red
    "floorDays": 14,     // how far back the smallest cutoff is taken from
    "warnBefore": 10,    // toast this many requests before the cutoff
    "notify": true,      // show warning toasts
    "warn": 60,          // absolute thresholds, used only when `limit` is pinned
    "danger": 90,
    "resetHourUtc": 0,   // fallback reset anchor (00:41 UTC = 08:41 UTC+8)
    "resetMinuteUtc": 41,
    "refreshMs": 5000,   // usage poll
    "historyMs": 300000, // how often the free-limit history is rescanned
    "maxSessions": 8     // sessions scanned for past free-limit errors
  }
}
```

### How it learns

1. Every `historyMs` the plugin lists recent sessions and reads their `idle` messages.
2. Messages whose error is `provider.free-limit` carry `retryAfterMs`; `time + retryAfterMs` is the exact reset moment.
3. For each such window it asks `experimental.session.stats` how many steps and tokens were used before the cutoff.
4. The smallest step count becomes the denominator; the reset anchor comes from the same errors, so the countdown and window boundaries are real.
5. A live error switches the chip to `⛔` immediately; the next successful step, or the reset itself, switches it back.
6. The pace is measured over the last hour and turns into a "cutoff in ~35 min" forecast.

Nothing is stored in a config file: history is re-read from the server, so it survives plugin reloads and app restarts.

### Limitations

- There is no official remaining-quota value to display; the number after the slash is the earliest **observed** cutoff, not a promise.
- Other devices on the same account/network consume the same pool, so a cutoff can arrive earlier than usual.
- UI strings are in Russian.

### License

MIT

</details>
