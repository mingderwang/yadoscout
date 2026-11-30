import { Effect } from "effect"
import { kv } from "@vercel/kv"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import seed from "./properties.json" with { type: "json" }

export interface Property {
  code: string
  name: string
  lat: number
  lng: number
  group: string
}

export type Directory = Record<string, Array<Property>>

const kvEnabled = Boolean(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN)
const DB_FILE = join(process.env.TMPDIR ?? "/tmp", "hotel-bookings-cache", "properties.json")
const KEY = "properties"

export const readDir = Effect.fn("db.read")(function* (): Effect.fn.Return<Directory> {
  if (kvEnabled) {
    const hit = yield* Effect.tryPromise({
      try: () => kv.get<Directory>(KEY),
      catch: () => new Error("kv")
    }).pipe(Effect.catch(() => Effect.succeed(null)))
    return (hit ?? seed) as Directory
  }
  if (existsSync(DB_FILE)) {
    return JSON.parse(readFileSync(DB_FILE, "utf8")) as Directory
  }
  return seed as Directory
})

export const writeDir = Effect.fn("db.write")(function* (dir: Directory): Effect.fn.Return<boolean> {
  if (kvEnabled) {
    yield* Effect.tryPromise({
      try: () => kv.set(KEY, dir),
      catch: () => new Error("kv")
    }).pipe(Effect.catch(() => Effect.succeed(null)))
    return true
  }
  mkdirSync(dirname(DB_FILE), { recursive: true })
  writeFileSync(DB_FILE, JSON.stringify(dir, null, 2))
  return true
})

export const addProperty = Effect.fn("db.add")(function* (
  city: string,
  prop: Property
): Effect.fn.Return<{ ok: boolean; message: string }> {
  const dir = yield* readDir()
  const list = dir[city] ?? []
  if (list.some((p) => p.code === prop.code)) {
    return { ok: false, message: `code "${prop.code}" already exists in ${city}` }
  }
  dir[city] = [...list, prop]
  yield* writeDir(dir)
  return { ok: true, message: `added ${prop.name} to ${city}` }
})
