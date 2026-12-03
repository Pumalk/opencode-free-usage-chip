"use strict"

const { Plugin, Slot, Command } = require("@opencode/plugin/gui")
const { createSignal, createEffect, onCleanup } = require("solid-js")

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000
const MINUTE_MS = 60_000

const DEFAULTS = {
  // 0 = learn from your own free-limit history (recommended).
  // >0 = pin a denominator and show a ratio (old behaviour).
  limit: 0,
  // Absolute thresholds, used only when `limit` is pinned.
  warn: 60,
  danger: 90,
  // Thresholds on the risk ratio, i.e. used / average observed cutoff.
  warnRatio: 0.6,
  dangerRatio: 0.9,
  // How far back the cutoffs are averaged over.
  avgDays: 30,
  // Warn this many requests before the cutoff.
  warnBefore: 10,
  // Show toasts for the warnings above.
  notify: true,
  // Fallback reset anchor, used until a real free-limit error is seen.
  resetHourUtc: 0,
  resetMinuteUtc: 41,
  refreshMs: 5_000,
  historyMs: 300_000,
  maxSessions: 20,
}

function num(value, fallback) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function anchorOfDay(ms) {
  return ((ms % DAY_MS) + DAY_MS) % DAY_MS
}

/** The next moment this time-of-day occurs (UTC), strictly after `now`. */
function boundaryAfter(now, anchor) {
  const day = Math.floor(now / DAY_MS) * DAY_MS
  const boundary = day + anchor
  return boundary > now ? boundary : boundary + DAY_MS
}

function duration(ms) {
  const total = Math.max(0, Math.floor(ms / MINUTE_MS))
  const h = Math.floor(total / 60)
  const m = total % 60
  return h > 0 ? `${h} ч ${String(m).padStart(2, "0")} мин` : `${m} мин`
}

function shortDuration(ms) {
  const total = Math.max(0, Math.floor(ms / MINUTE_MS))
  const h = Math.floor(total / 60)
  const m = total % 60
  return h > 0 ? `${h}ч${String(m).padStart(2, "0")}` : `${m}м`
}

function clock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

function stamp(ms) {
  return new Date(ms).toLocaleString([], {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function tokens(n) {
  if (!Number.isFinite(n) || n <= 0) return "0"
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`
  return String(n)
}

function plural(n, one, few, many) {
  const mod10 = n % 10
  const mod100 = n % 100
  if (mod10 === 1 && mod100 !== 11) return one
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few
  return many
}

function requests(n) {
  return `${n} ${plural(n, "запрос", "запроса", "запросов")}`
}

function rate(n) {
  return `~${n} ${plural(n, "шаг", "шага", "шагов")}/час`
}

function isFreeLimit(err) {
  if (!err) return false
  if (err.type === "provider.free-limit") return true
  const body = err.response && err.response.body
  return typeof body === "string" && body.includes("FreeUsageLimitError")
}

module.exports = Plugin.define({
  setup(ctx) {
    const o = { ...DEFAULTS }
    for (const key of Object.keys(DEFAULTS)) {
      if (ctx.options && ctx.options[key] !== undefined) {
        o[key] = key === "notify" ? Boolean(ctx.options[key]) : num(ctx.options[key], DEFAULTS[key])
      }
    }
    o.refreshMs = Math.max(2_000, o.refreshMs)
    o.historyMs = Math.max(30_000, o.historyMs)
    o.limit = Math.max(0, o.limit)
    o.avgDays = Math.max(1, o.avgDays)
    o.warnBefore = Math.max(0, o.warnBefore)
    o.maxSessions = Math.max(1, Math.min(30, o.maxSessions))

    const [used, setUsed] = createSignal(0)
    const [totalTokens, setTotalTokens] = createSignal(0)
    const [failed, setFailed] = createSignal(false)
    const [tick, setTick] = createSignal(0)
    // Real reset anchor (ms of day), learned from a free-limit error.
    const [anchor, setAnchor] = createSignal(
      Date.UTC(1970, 0, 1, o.resetHourUtc, o.resetMinuteUtc, 0, 0) % DAY_MS,
    )
    // Every observed cutoff, oldest first: { at, resetAt, steps, tokens }.
    const [cutoffs, setCutoffs] = createSignal([])
    // Requests per hour over the last hour of activity.
    const [pace, setPace] = createSignal(null)
    // True right after a live free-limit error, cleared by the next good step.
    const [blocked, setBlocked] = createSignal(false)

    let stopped = false
    let inFlight = false
    let scanning = false
    let timer = null
    let historyTimer = null
    let paceTimer = null
    let refreshTimer = null
    let lastToastAt = 0
    let blockedUntil = 0
    let prevUsed = null
    let warnedWindow = 0
    let lastWindow = 0

    const totalsCache = new Map()

    const resetAt = (now) => boundaryAfter(now, anchor())
    const windowStart = (now) => resetAt(now) - DAY_MS

    // Highest count seen in the current window, kept in the plugin's memory.
    // A finished session can be deleted from the database, but its requests were
    // still spent, so the counter must not fall back to zero inside one window.
    // storage.memory returns [store, setStore]: the first item is the reactive
    // value itself, the second one is a setter that takes an updater function.
    let mark = null
    try {
      const pair = ctx.storage.memory("window-mark", { initial: { window: 0, used: 0, tokens: 0 } })
      if (Array.isArray(pair) && pair[0] && typeof pair[1] === "function") {
        mark = { value: pair[0], write: pair[1] }
      }
    } catch {
      mark = null
    }

    const readMark = (win) => {
      if (!mark) return null
      try {
        const m = mark.value
        if (!m || m.window !== win) return null
        return { used: Math.max(0, Number(m.used) || 0), tokens: Math.max(0, Number(m.tokens) || 0) }
      } catch {
        return null
      }
    }

    const writeMark = (win, u, t) => {
      if (!mark) return
      try {
        // The storage setter takes a store updater, not a plain object.
        mark.write((d) => {
          d.window = win
          d.used = u
          d.tokens = t
        })
      } catch {
        /* the mark is optional */
      }
    }

    // Only cutoffs with a measured step count are usable as a reference.
    const known = () => cutoffs().filter((h) => Number.isFinite(h.steps) && h.steps > 0)

    const recentCutoffs = () => {
      const hits = known()
      const since = Date.now() - o.avgDays * DAY_MS
      const recent = hits.filter((h) => h.at >= since)
      return recent.length ? recent : hits
    }

    const mean = (values) =>
      values.length ? Math.round(values.reduce((sum, v) => sum + v, 0) / values.length) : 0

    // The average cutoff over the last `avgDays`: the typical place the limit hits.
    const stepBase = () => mean(recentCutoffs().map((h) => h.steps))

    // The same average measured in tokens, for comparison.
    const tokenBase = () =>
      mean(
        recentCutoffs()
          .filter((h) => Number.isFinite(h.tokens) && h.tokens > 0)
          .map((h) => h.tokens),
      )

    const lastCutoff = () => {
      const hits = known()
      return hits.length ? hits[hits.length - 1] : null
    }

    // Time to the cutoff at the current pace, or null when it will not happen.
    const forecast = (now, u, floor) => {
      const p = pace()
      if (!p || !(p > 0) || u >= floor) return null
      const eta = ((floor - u) / p) * HOUR_MS
      return eta < resetAt(now) - now ? eta : null
    }

    const details = () => {
      const now = Date.now()
      const reset = resetAt(now)
      const start = windowStart(now)
      const u = used()
      const lines = [`Запросов с ${clock(start)}: ${u}`]

      if (blocked()) lines.push(`Лимит исчерпан, сброс в ${clock(reset)}.`)

      if (o.limit > 0) {
        lines.push(`Ручной лимит: ${o.limit}, осталось ~${Math.max(0, o.limit - u)}`)
      } else {
        const f = stepBase()
        const last = lastCutoff()
        if (f) {
          lines.push(
            u >= f
              ? `В среднем лимит срабатывает на ${f} запросах — вы уже выше среднего.`
              : `Средний порог ${f} запросов за ${o.avgDays} дн., осталось ~${f - u}.`,
          )
        }
        if (last) lines.push(`Последний обрыв: ${last.steps} запросов (${stamp(last.at)})`)

        const p = pace()
        if (p !== null) {
          const eta = f ? forecast(now, u, f) : null
          if (eta) lines.push(`Темп: ${rate(p)} → порог через ${duration(eta)}`)
          else if (u < f) lines.push(`Темп: ${rate(p)} — до сброса порог не наступит`)
          else lines.push(`Темп: ${rate(p)}`)
        }

        const tf = tokenBase()
        if (tf) {
          const t = totalTokens()
          lines.push(
            `Токенов за окно: ${tokens(t)} (порог по токенам ${tokens(tf)})`,
          )
        } else {
          lines.push(`Токенов за окно: ${tokens(totalTokens())}`)
        }
      }

      lines.push(`Сброс: ${clock(reset)} (через ${duration(reset - now)})`)
      lines.push("Точной квоты OpenCode не публикует: она общая на аккаунт и сеть.")
      if (failed()) lines.push("Не удалось обновить статистику — проверьте сервер OpenCode.")
      return lines.join("\n")
    }

    // The toast collapses newlines, so it gets a one-line summary.
    const summary = () => {
      const now = Date.now()
      const reset = resetAt(now)
      const u = used()
      const parts = [`${requests(u)} с ${clock(windowStart(now))}`]

      if (blocked()) {
        parts.push(`лимит исчерпан, сброс в ${clock(reset)}`)
      } else if (o.limit > 0) {
        parts.push(`ручной лимит ${o.limit}, осталось ~${Math.max(0, o.limit - u)}`)
      } else {
        const f = stepBase()
        const last = lastCutoff()
        if (f) parts.push(u >= f ? `средний порог ${f} пройден` : `порог ${f}, осталось ~${f - u}`)

        const p = pace()
        const eta = p && f ? forecast(now, u, f) : null
        if (eta) parts.push(`${rate(p)}, порог через ${duration(eta)}`)

        if (last) parts.push(`последний обрыв ${last.steps} (${stamp(last.at)})`)
      }

      parts.push(`сброс ${clock(reset)} через ${shortDuration(reset - now)}`)

      const tf = tokenBase()
      if (tf) parts.push(`токены ${tokens(totalTokens())}/${tokens(tf)}`)
      return parts.join(" · ")
    }

    const toast = (title, description, variant) => {
      if (!o.notify) return
      try {
        ctx.toast.show({ title, description, variant })
      } catch {
        /* toast is optional */
      }
    }

    // One warning per window, only on a real transition, never on plugin load.
    const maybeWarn = (now, u) => {
      if (o.limit > 0) return
      const f = stepBase()
      if (!f) return
      const win = windowStart(now)
      if (warnedWindow === win || prevUsed === null) return

      if (u >= f && prevUsed < f) {
        warnedWindow = win
        toast(
          "Запросов больше среднего порога",
          `В среднем лимит срабатывает на ${f} запросах. Выше — он может сработать в любой момент.`,
          "warning",
        )
      } else if (o.warnBefore > 0 && u >= f - o.warnBefore && prevUsed < f - o.warnBefore) {
        warnedWindow = win
        const eta = forecast(now, u, f)
        toast(
          "Скоро средний порог бесплатных запросов",
          `Осталось ~${f - u} запросов до порога ${f}.` +
            (eta ? ` При текущем темпе — ${duration(eta)}.` : ""),
          "info",
        )
      }
    }

    const windowTotals = async (from, to) => {
      const res = await ctx.client.experimental.session.stats({ from, to, tools: "none" })
      const data = res && res.data ? res.data : res
      const t = (data && data.tokens) || {}
      const cache = t.cache || {}
      return {
        steps: Number(data && data.steps ? data.steps : 0),
        tokens:
          Number(t.input || 0) + Number(t.output || 0) + Number(t.reasoning || 0) +
          Number(cache.read || 0) + Number(cache.write || 0),
      }
    }

    const refresh = async () => {
      if (stopped || inFlight) return
      inFlight = true
      try {
        const now = Date.now()
        if (blocked() && now >= blockedUntil) {
          setBlocked(false)
          blockedUntil = 0
        }
        const totals = await windowTotals(windowStart(now), now)
        const win = windowStart(now)
        const saved = readMark(win)

        // Never go backwards inside one window: a finished session can be
        // removed from the database, but the requests were still spent.
        const u = Math.max(totals.steps, saved ? saved.used : 0)
        const t = Math.max(totals.tokens, saved ? saved.tokens : 0)
        setUsed(u)
        setTotalTokens(t)
        setFailed(false)
        writeMark(win, u, t)

        if (win !== lastWindow) {
          lastWindow = win
          prevUsed = null
        }
        maybeWarn(now, u)
        prevUsed = u
      } catch (err) {
        setFailed(true)
      } finally {
        inFlight = false
        setTick((v) => v + 1)
      }
    }

    // Requests per hour over the last hour, clamped to the current window.
    const measurePace = async () => {
      if (stopped) return
      try {
        const now = Date.now()
        const from = Math.max(now - HOUR_MS, windowStart(now))
        const hours = (now - from) / HOUR_MS
        if (hours < 1 / 60) return
        const totals = await windowTotals(from, now)
        setPace(Math.round(totals.steps / hours))
      } catch {
        /* keep the previous pace */
      }
    }

    // Reads every session's idle messages and keeps the ones that ended with a
    // free-limit error. Each one carries retryAfterMs, i.e. the real reset time.
    const scanHistory = async () => {
      if (stopped || scanning) return
      scanning = true
      try {
        const sessions = await ctx.client.session.list({ limit: o.maxSessions, order: "desc" })
        const list = (sessions && sessions.data) || []
        const groups = new Map()

        for (const session of list) {
          let res
          try {
            res = await ctx.client.message.list({
              sessionID: session.id,
              type: "idle",
              order: "desc",
              limit: 30,
            })
          } catch {
            continue
          }
          for (const message of (res && res.data) || []) {
            const err = message && message.error
            if (!isFreeLimit(err)) continue
            const retry = Number(err.retryAfterMs)
            const at = Number(message.time && message.time.created) || 0
            // A daily reset is hours away; anything longer is a hard block, not a window.
            if (!(retry > 0) || retry > 2 * DAY_MS || !at) continue
            const reset = at + retry
            const key = Math.round(reset / MINUTE_MS)
            const prev = groups.get(key)
            // Keep the first hit of a window: that is where the quota actually ran out.
            if (!prev || at < prev.at) groups.set(key, { key, at, resetAt: reset })
          }
        }

        const previous = new Map(cutoffs().map((h) => [h.key, h]))

        // A closed session is deleted from the database, so a re-measurement can
        // come back smaller than before. Never lower a known cutoff: the requests
        // were spent even if their session is gone.
        const keepMax = (fresh, prev) => {
          if (!Number.isFinite(fresh)) return prev
          if (!Number.isFinite(prev)) return fresh
          return Math.max(fresh, prev)
        }

        for (const hit of groups.values()) {
          const cacheKey = `${hit.resetAt - DAY_MS}:${hit.at}`
          const prev = previous.get(hit.key)
          const prevSteps = prev && Number.isFinite(prev.steps) ? prev.steps : null
          const prevTokens = prev && Number.isFinite(prev.tokens) ? prev.tokens : null

          if (totalsCache.has(cacheKey)) {
            const cached = totalsCache.get(cacheKey)
            hit.steps = keepMax(cached.steps, prevSteps)
            hit.tokens = keepMax(cached.tokens, prevTokens)
            continue
          }
          try {
            const totals = await windowTotals(hit.resetAt - DAY_MS, hit.at)
            hit.steps = keepMax(totals.steps, prevSteps)
            hit.tokens = keepMax(totals.tokens, prevTokens)
            totalsCache.set(cacheKey, { steps: hit.steps, tokens: hit.tokens })
          } catch {
            // Keep the previous measurement so the average does not jump.
            hit.steps = prevSteps
            hit.tokens = prevTokens
          }
        }

        const hits = [...groups.values()].sort((a, b) => a.resetAt - b.resetAt)
        setCutoffs(hits)

        const newest = hits[hits.length - 1]
        if (newest) setAnchor(Math.round(anchorOfDay(newest.resetAt) / 1000) * 1000)
      } catch {
        /* keep the previous history */
      } finally {
        scanning = false
        setTick((v) => v + 1)
      }
    }

    const noteHit = (at, retryAfterMs) => {
      const retry = Number(retryAfterMs)
      const now = Date.now()
      if (!(retry > 0) || retry > 2 * DAY_MS) return
      const reset = at + retry
      if (reset <= now) return
      setAnchor(Math.round(anchorOfDay(reset) / 1000) * 1000)
      blockedUntil = reset
      setBlocked(true)

      // Remember this cutoff right away: the session may be deleted before the
      // next history scan, and then the measurement would be lost.
      const key = Math.round(reset / MINUTE_MS)
      const hit = { key, at: now, resetAt: reset, steps: used(), tokens: totalTokens() }
      setCutoffs((prev) =>
        prev.some((h) => h.key === key)
          ? prev
          : [...prev, hit].sort((a, b) => a.resetAt - b.resetAt),
      )
      if (now - lastToastAt > 60_000) {
        lastToastAt = now
        toast(
          "Free-модели заблокированы",
          `Лимит сработал на ${used()} запросах. ` +
            `Сброс в ${clock(reset)}, через ${duration(reset - now)}.`,
          "warning",
        )
      }
    }

    const scheduleRefresh = (delay = 1_500) => {
      if (refreshTimer) return
      refreshTimer = setTimeout(() => {
        refreshTimer = null
        void refresh()
        void scanHistory()
      }, delay)
    }

    const listen = async () => {
      const controller = new AbortController()
      onCleanup(() => controller.abort())
      while (!stopped) {
        try {
          const stream = ctx.client.event.subscribe({
            types: [
              "session.execution.failed",
              "session.step.failed",
              "session.retry.scheduled",
              "session.step.ended",
              "session.execution.succeeded",
              "session.execution.started",
            ],
            signal: controller.signal,
          })
          for await (const event of stream) {
            if (stopped) return
            const type = event && event.type
            const err = event && event.data && event.data.error
            if (err && isFreeLimit(err)) {
              noteHit(Number(event.created) || Date.now(), err.retryAfterMs)
              scheduleRefresh(500)
            } else if (type === "session.step.ended" || type === "session.execution.succeeded") {
              if (blocked()) {
                setBlocked(false)
                blockedUntil = 0
              }
              scheduleRefresh(2_000)
            } else if (type === "session.execution.started") {
              scheduleRefresh(2_000)
            }
          }
        } catch {
          /* server restart: retry below */
        }
        if (stopped) return
        await new Promise((resolve) => setTimeout(resolve, 5_000))
      }
    }

    timer = setInterval(() => void refresh(), o.refreshMs)
    historyTimer = setInterval(() => void scanHistory(), o.historyMs)
    paceTimer = setInterval(() => void measurePace(), MINUTE_MS)
    void refresh()
    void scanHistory()
    void measurePace()
    void listen()

    const showDetails = () => {
      const f = o.limit > 0 ? o.limit : stepBase()
      const ratio = f ? used() / f : 0
      toast(
        `Free usage: ${used()}${f ? `/${f}` : ""}`,
        summary(),
        ratio >= o.dangerRatio ? "warning" : "info",
      )
      void refresh()
      void scanHistory()
      void measurePace()
    }

    onCleanup(() => {
      stopped = true
      clearInterval(timer)
      clearInterval(historyTimer)
      clearInterval(paceTimer)
      if (refreshTimer) clearTimeout(refreshTimer)
    })

    ctx.add(Command, {
      id: "usage",
      title: "Free usage: details",
      description: "Requests used since the daily reset",
      section: "general",
      run: showDetails,
    })

    ctx.add(Slot, {
      at: "session.header",
      order: 12,
      render: (input) => {
        const el = document.createElement("button")
        el.type = "button"
        el.setAttribute("aria-label", "Free requests used")
        el.style.cssText =
          "display:inline-flex;align-items:center;gap:5px;margin:0;padding:2px 8px;" +
          "border:1px solid var(--border, rgba(128,128,128,0.2));border-radius:999px;" +
          "background:transparent;font-family:inherit;font-size:11px;line-height:1.2;" +
          "white-space:nowrap;cursor:pointer;opacity:" + (input.active ? "1" : "0.72")

        const glyph = document.createElement("span")
        glyph.textContent = "⚡"
        glyph.style.cssText = "font-size:10px;line-height:1"

        const text = document.createElement("span")
        text.style.cssText = "font-variant-numeric:tabular-nums"

        const extra = document.createElement("span")
        extra.style.cssText = "opacity:0.65;font-size:10px;font-variant-numeric:tabular-nums"

        el.append(glyph, text, extra)
        el.addEventListener("click", showDetails)

        createEffect(() => {
          tick()
          const u = used()
          const now = Date.now()
          const reset = resetAt(now)
          const pinned = o.limit > 0

          if (blocked()) {
            glyph.textContent = "⛔"
            text.textContent = `до ${clock(reset)}`
            extra.textContent = ""
            el.style.color = "var(--error, #f87171)"
            el.title = details()
            return
          }

          const f = pinned ? o.limit : stepBase()
          const ratio = f ? u / f : 0
          const past = !pinned && f > 0 && u >= f

          glyph.textContent = past ? "⚠" : "⚡"
          text.textContent = pinned ? `${u}/${o.limit}` : f ? `${u}/${f}` : String(u)
          extra.textContent = input.compact ? "" : `· ${shortDuration(reset - now)}`

          let color
          if (pinned) {
            color =
              u >= o.danger ? "var(--error, #f87171)"
                : u >= o.warn ? "var(--warning, #fbbf24)"
                  : "var(--success, #22c55e)"
          } else {
            color =
              ratio >= o.dangerRatio ? "var(--error, #f87171)"
                : ratio >= o.warnRatio ? "var(--warning, #fbbf24)"
                  : f ? "var(--success, #22c55e)" : "var(--text-muted, rgba(128,128,128,0.8))"
          }
          el.style.color = failed() ? "var(--text-muted, rgba(128,128,128,0.65))" : color
          el.title = details()
        })

        return el
      },
    })
  },
})
