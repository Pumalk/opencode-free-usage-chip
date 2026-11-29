# opencode-free-usage-chip

A tiny chip in the OpenCode Desktop session header that shows how many requests you have made on the Free plan today, how close you are to the point where the limit has stopped you before, and the exact time of the reset.

![screenshot](screenshot.png)

```
⚡ 42/66 · 15ч44
```

- **42** — model requests (`steps`) since the last reset, from `experimental.session.stats`.
- **66** — the earliest cutoff ever observed: the smallest number of requests after which a real `provider.free-limit` error occurred. Learned automatically, not an official quota.
- **15ч44** — time until the reset, taken from `retryAfterMs` on real limit errors.

Other states:

| Chip | Meaning |
| --- | --- |
| `⚡ 20/66` green | well below the cutoff |
| `⚡ 45/66` amber | past 60% of the cutoff |
| `⚠ 70/66` red | past the cutoff: the limit can fire at any moment |
| `⛔ до 08:41` | the limit is blocking you right now (live event) |

Click the chip (or run **Free usage: details** from the command palette) for the full picture: pace, forecast, last cutoff, token usage, and every cutoff observed so far.

## Install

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

## Why the denominator is learned

OpenCode does not expose a remaining-free-requests API: `experimental.usage.limits` returns `null` on the Free plan. The allowance also appears to be shared per account and network, so it is not a fixed number. Measured cutoffs on one machine over two weeks:

```
197, 140, 98, 66, 82, 97
```

A "last cutoff" denominator is tempting and wrong: the chip once showed `92/146` minutes before the limit actually hit at 96. So the plugin uses the **smallest recent cutoff** — the earliest point the limit is known to have stopped you. Passing it means the limit can fire at any moment, which is exactly what the red state says.

## Options

```jsonc
{
  "package": "opencode-free-usage-chip",
  "options": {
    "limit": 0,          // 0 = learn automatically; >0 = pin a denominator and show a ratio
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

## How it learns

1. Every `historyMs` the plugin lists recent sessions and reads their `idle` messages.
2. Messages whose error is `provider.free-limit` carry `retryAfterMs`; `time + retryAfterMs` is the exact reset moment.
3. For each such window it asks `experimental.session.stats` how many steps and tokens were used before the cutoff.
4. The smallest step count becomes the denominator; the reset anchor comes from the same errors, so the countdown and window boundaries are real.
5. A live error switches the chip to `⛔` immediately; the next successful step, or the reset itself, switches it back.
6. The pace is measured over the last hour and turns into a "cutoff in ~35 min" forecast.

Nothing is stored in a config file: history is re-read from the server, so it survives plugin reloads and app restarts.

## Limitations

- There is no official remaining-quota value to display; the number after the slash is the earliest **observed** cutoff, not a promise.
- Other devices on the same account/network consume the same pool, so a cutoff can arrive earlier than usual.
- UI strings are in Russian.

## License

MIT
