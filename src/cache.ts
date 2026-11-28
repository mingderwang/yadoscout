import { Effect } from "effect"
import { kv } from "@vercel/kv"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

export const CACHE_TTL_MS = 6 * 60 * 60 * 1000 // 6h — availability only re-checked on force
export const CACHE_TTL_SEC = Math.round(CACHE_TTL_MS / 1000)

const CACHE_DIR = join(process.env.TMPDIR ?? "/tmp", "hotel-bookings-cache", "prices")
const kvEnabled = Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN)

export const cacheKey = (city: string, checkIn: string, checkOut: string, source: string) =>
  `${city}_${checkIn}_${checkOut}_${source}`.replace(/[^a-zA-Z0-9_-]/g, "_")

interface Entry {
  fetchedAt: string
  data: unknown
}

export const readCache = Effect.fn("cache.read")(function* (key: string): Effect.fn.Return<Entry | null> {
  if (kvEnabled) {
    const hit = yield* Effect.tryPromise({
      try: () => kv.get<Entry>(`cache:${key}`),
      catch: () => new Error("kv")
    }).pipe(Effect.catch(() => Effect.succeed(null)))
    return hit ?? null
  }
  const path = join(CACHE_DIR, `${key}.json`)
  if (!existsSync(path)) return null
  return JSON.parse(readFileSync(path, "utf8")) as Entry
})

export const writeCache = Effect.fn("cache.write")(function* (key: string, data: unknown): Effect.fn.Return<boolean> {
  const entry: Entry = { fetchedAt: new Date().toISOString(), data }
  if (kvEnabled) {
    yield* Effect.tryPromise({
      try: () => kv.set(`cache:${key}`, entry, { ex: CACHE_TTL_SEC }),
      catch: () => new Error("kv")
    }).pipe(Effect.catch(() => Effect.succeed(null)))
    return true
  }
  mkdirSync(CACHE_DIR, { recursive: true })
  writeFileSync(join(CACHE_DIR, `${key}.json`), JSON.stringify(entry, null, 2))
  return true
})

export const isFresh = (fetchedAt: string, now = Date.now()) =>
  now - new Date(fetchedAt).getTime() < CACHE_TTL_MS
