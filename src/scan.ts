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
      signal: AbortSignal.timeout(8000)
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
      signal: AbortSignal.timeout(10000)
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

export interface DiscoveryEngine {
  name: string
  ok: boolean
  candidates: number
  note: string
}

export const scanCity = Effect.fn("scan.scanCity")(function* (
  cityRaw: string,
  force?: boolean
): Effect.fn.Return<{ city: string; hotels: Array<ScannedHotel>; discovery: Array<DiscoveryEngine>; cached: boolean; fetchedAt: string }> {
  const city = cityRaw.toLowerCase().trim()
  const key = `scan:${city}`
  if (!force) {
    const hit = yield* readCache(key).pipe(Effect.catch(() => Effect.succeed(null)))
    if (hit && Date.now() - new Date(hit.fetchedAt).getTime() < 24 * 3600 * 1000) {
      const data = hit.data as { city: string; hotels: Array<ScannedHotel>; discovery?: Array<DiscoveryEngine>; fetchedAt?: string }
      return { city: data.city, hotels: data.hotels, discovery: data.discovery ?? [], cached: true, fetchedAt: data.fetchedAt ?? hit.fetchedAt }
    }
  }

  // 1. discover candidate booking pages via site search (queries run concurrently)
  const queries = [`site:489pro-x.com ${city} hotel`, `site:489pro-x.com/en/s/ ${city}`]
  const pages = yield* Effect.all(
    queries.map((q) => fetchText(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`)),
    { concurrency: 2 }
  )
  const seen = new Map<string, { group: string; code: string }>()
  const discovery: Array<DiscoveryEngine> = []
  for (const [i, html] of pages.entries()) {
    if (!html) {
      discovery.push({ name: `ddg-q${i + 1}`, ok: false, candidates: 0, note: "no response" })
      continue
    }
    if (html.includes("challenge to confirm")) {
      discovery.push({ name: `ddg-q${i + 1}`, ok: false, candidates: 0, note: "search engine is bot-walling this network — use the booking-URL fallback below" })
      continue
    }
    let n = 0
    for (const m of html.matchAll(/489pro-x\.com\/en\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)/g)) {
      const group = m[1]
      const code = m[2]
      if (PAGE_NAMES.has(code) || PAGE_NAMES.has(group)) continue
      const id = `${group}/${code}`
      if (!seen.has(id)) { seen.set(id, { group, code }); n++ }
    }
    discovery.push({ name: `ddg-q${i + 1}`, ok: true, candidates: n, note: n > 0 ? "ok" : "no 489pro pages in results" })
  }

  // 2. verify each candidate against the live API, geocode, persist (concurrently)
  const dt = new Date(Date.now() + 86400000).toISOString().slice(0, 10).replace(/-/g, "")
  const center = (yield* geocode(`${city}, Japan`)) ?? { lat: 36.2, lng: 138.25 }
  const hotels: Array<ScannedHotel> = yield* Effect.all(
    [...seen.values()].map(({ group, code }) =>
      Effect.gen(function* () {
        const ok = yield* verifyCode(group, code, dt)
        if (!ok) return { code, name: code, group, added: false, note: "not a valid booking page" }
        const geo = (yield* geocode(`${code}, ${city}, Japan`)) ?? center
        const name = code
          .split(/[-_]/)
          .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
          .join(" ")
        const r = yield* addProperty(city, { code, name, lat: geo.lat, lng: geo.lng, group })
        return { code, name, group, added: r.ok, note: r.ok ? "added" : r.message }
      })
    ),
    { concurrency: 4 }
  )

  const result = { city, hotels, discovery, cached: false, fetchedAt: new Date().toISOString() }
  // only cache productive scans — a blocked/empty discovery must not poison retries for 24h
  if (hotels.length > 0 || discovery.some((d) => d.ok)) {
    yield* writeCache(key, { city, hotels, discovery })
  }
  return result
})

// Direct add from a pasted 489pro-x booking URL — no search engine involved.
// Accepts https://www.489pro-x.com/en/{group}/{code}/search/... (any locale, any suffix)
export const addFromUrl = Effect.fn("scan.addFromUrl")(function* (
  cityRaw: string,
  urlRaw: string
): Effect.fn.Return<{ city: string; hotels: Array<ScannedHotel>; cached: false; fetchedAt: string }> {
  const city = cityRaw.toLowerCase().trim()
  const m = urlRaw.match(/489pro-x\.com\/(?:en|ja)\/([A-Za-z0-9_-]+)\/([A-Za-z0-9_-]+)/)
  if (!m) {
    const hotels = [{ code: "", name: "", group: "", added: false, note: "URL must look like 489pro-x.com/en/{group}/{code}/search/" }]
    return { city, hotels, cached: false as const, fetchedAt: new Date().toISOString() }
  }
  const group = m[1]
  const code = m[2]
  if (PAGE_NAMES.has(code)) {
    const hotels = [{ code, name: code, group, added: false, note: "that URL is a site section, not a hotel page" }]
    return { city, hotels, cached: false as const, fetchedAt: new Date().toISOString() }
  }
  const dt = new Date(Date.now() + 86400000).toISOString().slice(0, 10).replace(/-/g, "")
  const ok = yield* verifyCode(group, code, dt)
  if (!ok) {
    const hotels = [{ code, name: code, group, added: false, note: "booking page returned no live result" }]
    return { city, hotels, cached: false as const, fetchedAt: new Date().toISOString() }
  }
  const page = yield* fetchPropertyPage(group, code)
  const center = (yield* geocode(`${city}, Japan`)) ?? { lat: 36.2, lng: 138.25 }
  const geo = (page?.address ? yield* geocode(`${page.address}, Japan`) : null)
    ?? (page?.title ? yield* geocode(`${page.title}, ${city}, Japan`) : null)
    ?? (yield* geocode(`${code}, ${city}, Japan`))
    ?? center
  const name = page?.title || code.split(/[-_]/).map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(" ")
  const r = yield* addProperty(city, { code, name, lat: geo.lat, lng: geo.lng, group })
  const note = r.ok
    ? page?.address ? `added — verified address: ${page.address.slice(0, 80)}` : "added"
    : r.message
  return { city, hotels: [{ code, name, group, added: r.ok, note }], cached: false as const, fetchedAt: new Date().toISOString() }
})

// Fetch a property page and extract its real name + postal address (for verification)
export const fetchPropertyPage = Effect.fn("scan.fetchPropertyPage")(function* (
  group: string,
  code: string
): Effect.fn.Return<{ title: string; address: string | null } | null> {
  const html = yield* fetchText(`https://www.489pro-x.com/en/${group}/${code}/search/`)
  if (!html) return null
  const title = (html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "")
    .replace(/^(Check availability|Package List|Reservation confirmation) \| /, "").trim()
  if (!title) return null
  const body = html
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
  const am = body.match(/〒\s*(\d{3}-\d{4})\s+(.+?)\s+\d{2,4}-\d{2,4}-\d{3,4}/)
  return { title, address: am ? `${am[1]} ${am[2]}`.slice(0, 140) : null }
})
