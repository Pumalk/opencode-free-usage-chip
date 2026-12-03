# Changelog

## 0.4.2

- A cutoff measurement no longer shrinks after its sessions are deleted. `scanHistory()` re-measures past `provider.free-limit` windows through `session/stats`, and those totals can drop after cleanup; the plugin now keeps `max(previous, fresh)` for both steps and tokens.
- This complements the 0.4.1 in-window high-water mark. Nothing is written to disk.

## 0.4.1

- The counter no longer drops after a session is closed. OpenCode deletes closed sessions from its local database, so `session/stats` used to lose their requests (down to `0 out of 109`). The plugin now keeps the highest count seen in the current window in memory (`ctx.storage.memory`) and never goes backwards inside one window.
- Nothing is persisted to disk; the mark is reset automatically when the window changes.

## 0.4.0

- The denominator is the **average** cutoff over the last 30 days (`avgDays`) instead of the smallest one. The minimum made the chip show `70/66` in red while requests still went through.
- Nothing is written to disk: the history is kept in memory and re-read from the server.
- More sessions are scanned (`maxSessions` 20) so a month of cutoffs fits.

## 0.3.0

- Pace forecast: requests per hour over the last hour, and "cutoff in ~N min".
- Advance warning: a toast `warnBefore` requests before the cutoff, and one when it is passed (once per window).
- Token metric: every cutoff is also measured in tokens; the toast and tooltip compare the current window with the smallest token cutoff.
- Block state now clears at the reset moment, not only on the next successful step.

## 0.2.0

- The denominator is learned from real `provider.free-limit` errors instead of a constant.
- Uses the smallest recent cutoff (the earliest known stop point) rather than the last one.
- Reset anchor and window boundaries are derived from `retryAfterMs`.
- Live `⛔ до HH:MM` state and toasts.
- History is re-read from the server; no local persistence.

## 0.1.0

- Initial chip: requests used since the daily reset and a fixed personal `limit`.
