# opencode-free-usage-chip

**Версия: 0.4.2**

Чип в шапке сессии OpenCode Desktop: сколько запросов вы сделали на Free-плане, насколько вы близко к среднему порогу, после которого лимит срабатывал, и точное время сброса.

![screenshot](screenshot.png)

```
⚡ 87/113 · 13ч56
```

- **87** — запросы (`steps`) с момента последнего сброса, из `experimental.session.stats`.
- **113** — средний порог: среднее число запросов, после которого за последние 30 дней приходила ошибка `provider.free-limit`. Считается автоматически по вашей истории, это не официальная квота.
- **13ч56** — время до сброса, взятое из `retryAfterMs` реальных ошибок лимита.

Состояния:

| Чип | Значение |
| --- | --- |
| `⚡ 40/113` зелёный | далеко до среднего порога |
| `⚡ 87/113` жёлтый | больше 60% среднего порога |
| `⚠ 120/113` красный | выше среднего: лимит может сработать в любой момент |
| `⛔ до 08:41` | лимит блокирует прямо сейчас (живое событие) |

Клик по чипу (или команда **Free usage: details** в палитре команд) открывает сводку: темп, прогноз до порога, последний обрыв, расход токенов.

## Установка

Нужен **OpenCode Desktop 2.4+**. GUI-API плагинов пока помечен как экспериментальный, поэтому после крупного обновления Desktop плагин может потребовать обновления.

Пока пакет не опубликован в npm, установка — из локальной папки:

```jsonc
// ~/.config/opencode/opencode.json
{
  "plugins": [
    { "package": "C:/Users/you/.config/opencode/free-usage-chip" }
  ]
}
```

После публикации в npm можно будет указать только имя пакета:

```jsonc
{
  "plugins": [
    { "package": "opencode-free-usage-chip" }
  ]
}
```

Затем `opencode-cli reload` или перезапуск приложения.

## Почему знаменатель выученный

OpenCode не отдаёт остаток бесплатных запросов: `experimental.usage.limits` на Free возвращает `null`. Квота к тому же общая на аккаунт и сеть, поэтому фиксированного числа не существует — на одной машине за две недели порог гулял примерно от 66 до 200 запросов.

Брать минимум оказалось плохо: чип показывал `70/66` и краснел, хотя запросы продолжали проходить — «70 из 66» читается как ошибка. Поэтому плагин берёт **среднее по всем обрывам за последние 30 дней**. Это середина диапазона: ниже неё вы в запасе, выше — лимит, скорее всего, уже близко.

## Почему счётчик и обрывы не уменьшаются

Закрытые сессии OpenCode удаляются из локальной базы, поэтому `session/stats` со временем начинает показывать меньше запросов, чем вы реально потратили — вплоть до `0 из 109` после завершения большой сессии. Плагин запоминает максимум, увиденный в текущем окне, и внутри одного окна счётчик не идёт назад: даже если сессия исчезла, её запросы остаются учтёнными. Отметка живёт в памяти плагина (`ctx.storage.memory`), на диск ничего не пишется, а с новым окном начинается заново.

То же правило применяется к самим измерениям обрывов: если сессии с ошибкой `free-limit` удалить, повторный расчёт через `session/stats` может вернуть меньше шагов. Плагин берёт максимум из прежнего и нового значения, поэтому однажды зафиксированный обрыв уже не уменьшается.

## Опции

```jsonc
{
  "package": "opencode-free-usage-chip",
  "options": {
    "limit": 0,          // 0 = учиться автоматически; >0 = зафиксировать знаменатель
    "warnRatio": 0.6,    // доля порога, с которой чип становится жёлтым
    "dangerRatio": 0.9,  // доля порога, с которой чип становится красным
    "avgDays": 30,       // за сколько дней усредняются обрывы
    "warnBefore": 10,    // за сколько запросов до порога показать предупреждение
    "notify": true,      // показывать предупреждения тостами
    "warn": 60,          // абсолютные пороги, только если задан `limit`
    "danger": 90,
    "resetHourUtc": 0,   // запасной якорь сброса (00:41 UTC = 08:41 UTC+8)
    "resetMinuteUtc": 41,
    "refreshMs": 5000,   // как часто опрашивать статистику
    "historyMs": 300000, // как часто перечитывать историю обрывов
    "maxSessions": 20    // сколько сессий просматривать
  }
}
```

## Как это работает

1. Раз в `historyMs` плагин перечисляет последние сессии и читает их сообщения `idle`.
2. У сообщений с ошибкой `provider.free-limit` есть `retryAfterMs`; `time + retryAfterMs` — точный момент сброса.
3. Для каждого такого окна запрашивается `experimental.session.stats`: сколько шагов и токенов успело пройти до обрыва.
4. Среднее число шагов за `avgDays` становится знаменателем; якорь сброса берётся из тех же ошибок, поэтому и обратный отсчёт, и границы окна настоящие.
5. Живая ошибка сразу переключает чип в `⛔`; следующий успешный шаг или сам сброс возвращают его обратно.
6. Темп считается за последний час и превращается в прогноз «порог через ~1 ч».

Плагин ничего не пишет на диск — ни в конфиг, ни во временные файлы. История каждый раз перечитывается с сервера, а отметка максимума живёт в памяти плагина, поэтому мусора после себя не остаётся.

## Ограничения

- Официального остатка квоты не существует: число после слэша — среднее по **наблюдавшимся** обрывам, а не обещание.
- Другие устройства на том же аккаунте/сети расходуют тот же пул, поэтому обрыв может прийти раньше обычного.
- Интерфейс плагина на русском.

## Лицензия

MIT

---

<details>
<summary><b>English version</b></summary>

# opencode-free-usage-chip

**Version: 0.4.2**

A tiny chip in the OpenCode Desktop session header that shows how many requests you have made on the Free plan today, how close you are to the average point where the limit has stopped you, and the exact time of the reset.

```
⚡ 87/113 · 13ч56
```

- **87** — model requests (`steps`) since the last reset, from `experimental.session.stats`.
- **113** — the average cutoff: the mean number of requests after which a real `provider.free-limit` error occurred over the last 30 days. Learned automatically from your own history; not an official quota.
- **13ч56** — time until the reset, taken from `retryAfterMs` on real limit errors.

States:

| Chip | Meaning |
| --- | --- |
| `⚡ 40/113` green | well below the average cutoff |
| `⚡ 87/113` amber | past 60% of the average cutoff |
| `⚠ 120/113` red | above average: the limit can fire at any moment |
| `⛔ до 08:41` | the limit is blocking you right now (live event) |

Click the chip (or run **Free usage: details** from the command palette) for the full picture: pace, forecast, last cutoff and token usage.

### Install

Requires **OpenCode Desktop 2.4+**. The GUI plugin API is still marked experimental, so a future Desktop update may need a plugin update.

Until the package is published to npm, install from a local checkout:

```jsonc
// ~/.config/opencode/opencode.json
{
  "plugins": [
    { "package": "C:/Users/you/.config/opencode/free-usage-chip" }
  ]
}
```

Once it is on npm, the package name alone will be enough:

```jsonc
{
  "plugins": [
    { "package": "opencode-free-usage-chip" }
  ]
}
```

Then run `opencode-cli reload` or restart the app.

### Why the denominator is learned

OpenCode does not expose a remaining-free-requests API: `experimental.usage.limits` returns `null` on the Free plan. The allowance also appears to be shared per account and network, so it is not a fixed number — on one machine the cutoff ranged roughly from 66 to 200 requests over two weeks.

Using the minimum turned out badly: the chip showed `70/66` in red while requests still went through, and "70 out of 66" reads like a bug. So the plugin uses the **average of all cutoffs in the last 30 days**. That is the middle of the range: below it you have headroom, above it the limit is probably close.

### Why the counter and cutoffs never go down

OpenCode deletes closed sessions from its local database, so `session/stats` eventually reports fewer requests than you actually spent — down to `0 out of 109` after a large session is closed. The plugin remembers the highest count seen in the current window and never lets the counter fall back inside one window: even if a session disappears, its requests stay counted. The mark lives in the plugin's memory (`ctx.storage.memory`); nothing is written to disk, and a new window starts it over.

The same rule applies to the measured cutoffs themselves: if the sessions that produced a `free-limit` error are deleted, a re-measurement through `session/stats` can return fewer steps. The plugin keeps `max(previous, fresh)`, so a cutoff already recorded never shrinks.

### Options

```jsonc
{
  "package": "opencode-free-usage-chip",
  "options": {
    "limit": 0,          // 0 = learn automatically; >0 = pin a denominator
    "warnRatio": 0.6,    // share of the cutoff that turns the chip amber
    "dangerRatio": 0.9,  // share that turns it red
    "avgDays": 30,       // how far back the cutoffs are averaged over
    "warnBefore": 10,    // toast this many requests before the cutoff
    "notify": true,      // show warning toasts
    "warn": 60,          // absolute thresholds, used only when `limit` is pinned
    "danger": 90,
    "resetHourUtc": 0,   // fallback reset anchor (00:41 UTC = 08:41 UTC+8)
    "resetMinuteUtc": 41,
    "refreshMs": 5000,   // usage poll
    "historyMs": 300000, // how often the free-limit history is rescanned
    "maxSessions": 20    // sessions scanned for past free-limit errors
  }
}
```

### How it learns

1. Every `historyMs` the plugin lists recent sessions and reads their `idle` messages.
2. Messages whose error is `provider.free-limit` carry `retryAfterMs`; `time + retryAfterMs` is the exact reset moment.
3. For each such window it asks `experimental.session.stats` how many steps and tokens were used before the cutoff.
4. The average step count over `avgDays` becomes the denominator; the reset anchor comes from the same errors, so the countdown and window boundaries are real.
5. A live error switches the chip to `⛔` immediately; the next successful step, or the reset itself, switches it back.
6. The pace is measured over the last hour and turns into a "cutoff in ~1 h" forecast.

The plugin writes nothing to disk — no config, no temporary files. History is re-read from the server, and the high-water mark lives in the plugin's memory, so nothing is left behind.

### Limitations

- There is no official remaining-quota value to display; the number after the slash is the average of **observed** cutoffs, not a promise.
- Other devices on the same account/network consume the same pool, so a cutoff can arrive earlier than usual.
- UI strings are in Russian.

### License

MIT

</details>
