import { Effect } from "effect"
import { addProperty } from "./db.ts"
import { readCache, writeCache } from "./cache.ts"

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"
const PAGE_NAMES = new Set([
  "search", "planlist", "booking", "member", "input", "confirm", "completed",
  "login", "help", "faq", "calendar", "corporate", "group", "news", "top", "index"
])

const sleep = (ms: number): Effect.Effect<void> =>
  Effect.tryPromise({
    try: () => new Promise<void>((resolve) => setTimeout(resolve, ms)),
    catch: () => new Error("sleep interrupted")
  }).pipe(Effect.catch(() => Effect.void)) as Effect.Effect<void>

const fetchText = Effect.fn("scan.fetchText")(function* (url: string): Effect.fn.Return<string | null> {
  const res = yield* Effect.tryPromise({
    try: () => fetch(url, {
      headers: { "User-Agent": UA, Accept: "text/html" },
      signal: AbortSignal.timeout(15000)
    }),
    catch: () => new Error("fetch failed")
  }).pipe(Effect.catch(() => Effect.succeed(null)))
  if (!res || !res.ok) return null
  return yield* Effect.tryPromise({
    try: () => res.text(),
    catch: () => new Error("body read failed")
  }).pipe(Effect.catch(() => Effect.succeed(null)))
})

// A code is valid when the live availability API answers result:true for it
// (even with zero plans — sold out is not the same as nonexistent).
const verifyCode = Effect.fn("scan.verifyCode")(function* (
  group: string,
  code: string,
  dt: string
): Effect.fn.Return<boolean> {
  const url = `https://www.489pro-x.com/api/searchPlanList/?g=${group}&f=${code}&l=en&dt=${dt}&nights=1&num=2&r_num=1`
  const res = yield* Effect.tryPromise({
    try: () => fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(15000)
    }),
    catch: () => new Error("verify fetch failed")
  }).pipe(Effect.catch(() => Effect.succeed(null)))
  if (!res || !res.ok) return false
  const j = (yield* Effect.tryPromise({
    try: () => res.json() as Promise<any>,
    catch: () => new Error("verify bad json")
  }).pipe(Effect.catch(() => Effect.succeed(null)))) as any
  return Boolean(j?.result)
})

const geocode = Effect.fn("scan.geocode")(function* (
  query: string
): Effect.fn.Return<{ lat: number; lng: number } | null> {
  yield* sleep(1100) // Nominatim usage policy: max 1 req/s
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1`
  const res = yield* Effect.tryPromise({
    try: () => fetch(url, {
      headers: { "User-Agent": "yadoscout/1.0" },
      signal: AbortSignal.timeout(15000)
    }),
    catch: () => new Error("geocode fetch failed")
  }).pipe(Effect.catch(() => Effect.succeed(null)))
  if (!res || !res.ok) return null
  const j = (yield* Effect.tryPromise({
    try: () => res.json() as Promise<any>,
    catch: () => new Error("geocode bad json")
  }).pipe(Effect.catch(() => Effect.succeed(null)))) as any
  const first = Array.isArray(j) ? j[0] : null
  if (!first || !Number.isFinite(Number(first.lat)) || !Number.isFinite(Number(first.lon))) return null
  return { lat: Number(first.lat), lng: Number(first.lon) }
})

export interface ScannedHotel {
  code: string
  name: string
  group: string
  added: boolean
  note: string
}

export const scanCity = Effect.fn("scan.scanCity")(function* (
  cityRaw: string
): Effect.fn.Return<{ city: string; hotels: Array<ScannedHotel>; cached: boolean; fetchedAt: string }> {
  const city = cityRaw.toLowerCase().trim()
  const key = `scan:${city}`
  const hit = yield* readCache(key).pipe(Effect.catch(() => Effect.succeed(null)))
  if (hit && Date.now() - new Date(hit.fetchedAt).getTime() < 24 * 3600 * 1000) {
    const data = hit.data as { city: string; hotels: Array<ScannedHotel>; fetchedAt?: string }
    return { city: data.city, hotels: data.hotels, cached: true, fetchedAt: data.fetchedAt ?? hit.fetchedAt }
  }

  // 1. discover candidate booking pages via site search
  const queries = [`site:489pro-x.com ${city} hotel`, `site:489pro-x.com/en/s/ ${city}`]
  const seen = new Map<string, { group: string; code: string }>()
  for (const q of queries) {
    const html = yield* fetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`)
    if (!html) continue
    for (const m of html.matchAll(/489pro-x\.com\/en\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)/g)) {
      const group = m[1]
      const code = m[2]
      if (PAGE_NAMES.has(code) || PAGE_NAMES.has(group)) continue
      const id = `${group}/${code}`
      if (!seen.has(id)) seen.set(id, { group, code })
    }
  }

  // 2. verify each candidate against the live API, geocode, persist
  const dt = new Date(Date.now() + 86400000).toISOString().slice(0, 10).replace(/-/g, "")
  const center = (yield* geocode(`${city}, Japan`)) ?? { lat: 36.2, lng: 138.25 }
  const hotels: Array<ScannedHotel> = []
  for (const { group, code } of seen.values()) {
    const ok = yield* verifyCode(group, code, dt)
    if (!ok) {
      hotels.push({ code, name: code, group, added: false, note: "not a valid booking page" })
      continue
    }
    const geo = (yield* geocode(`${code}, ${city}, Japan`)) ?? center
    const name = code
      .split(/[-_]/)
      .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
      .join(" ")
    const r = yield* addProperty(city, { code, name, lat: geo.lat, lng: geo.lng, group })
    hotels.push({ code, name, group, added: r.ok, note: r.ok ? "added" : r.message })
  }

  const result = { city, hotels, cached: false, fetchedAt: new Date().toISOString() }
  yield* writeCache(key, { city, hotels })
  return result
})
