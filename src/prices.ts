import { Context, Effect, Layer, ManagedRuntime, Schema } from "effect"
import { City, HistoryResult, HotelHistory, HotelPrice, SearchQuery, SearchResult, Source, SourceStatus } from "./domain.ts"
import { isFresh, readCache, writeCache } from "./cache.ts"
import { readDir } from "./db.ts"

type CityT = typeof City.Type
type SourceT = typeof Source.Type
type QueryT = typeof SearchQuery.Type
type HotelT = typeof HotelPrice.Type
type ResultT = typeof SearchResult.Type
type HistoryT = typeof HistoryResult.Type
type StatusT = typeof SourceStatus.Type

export const plusDays = (iso: string, n: number) => {
  const d = new Date(iso)
  d.setDate(d.getDate() + n)
  return d.toISOString().slice(0, 10)
}

export class PriceError extends Schema.TaggedError<PriceError>()("PriceError", {
  message: Schema.String
}) {}

const UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"

// --- 489pro-x live API ---------------------------------------------------
// GET /api/searchPlanList/?g=s&f={code}&l=en&dt=YYYYMMDD&nights=N&num=P&r_num=1
// Returns { result, list: [{ id, name, min_price, ... }] } — live prices.
const fetch489pro = Effect.fn("fetch489pro")(function* (
  city: CityT,
  checkIn: string,
  nights: number,
  guests: number,
  smoking?: string
): Effect.fn.Return<{ hotels: Array<HotelT>; status: StatusT }, PriceError> {
  const dir = yield* readDir()
  const props = (dir as Record<string, Array<{ code: string; name: string; lat: number; lng: number; group: string }>>)[city] ?? []
  if (props.length === 0) {
    return {
      hotels: [],
      status: { source: "489pro", status: "no-properties", detail: `no 489pro properties in directory for ${city}` }
    }
  }
  const dt = checkIn.replace(/-/g, "")
  const hotels: Array<HotelT> = []
  let okCount = 0
  for (const p of props) {
    const url = `https://www.489pro-x.com/api/searchPlanList/?g=${p.group}&f=${p.code}&l=en&dt=${dt}&nights=${nights}&num=${guests}&r_num=1${smoking ? `&smoking=${smoking}` : ""}`
    const res = yield* Effect.tryPromise({
      try: () => fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(10000) }),
      catch: (e) => new PriceError({ message: `489pro ${p.code} fetch failed: ${String(e)}` })
    })
    if (!res.ok) continue
    const j = (yield* Effect.tryPromise({
      try: () => res.json() as Promise<any>,
      catch: () => new PriceError({ message: `489pro ${p.code} bad JSON` })
    })) as any
    if (!j?.result || !Array.isArray(j.list) || j.list.length === 0) continue
    // Filter by smoking room preference using room_list[].is_smoking (0=non-smoking, 1=smoking).
    const want = smoking === "non" ? 0 : smoking === "smoke" ? 1 : -1
    const plans = j.list.map((plan: any) => {
      const rooms = Array.isArray(plan.room_list) ? plan.room_list.filter((r: any) => r.price > 0) : []
      const match = want < 0 ? rooms : rooms.filter((r: any) => r.is_smoking === want)
      if (match.length === 0) return null
      const best = match.reduce((a: any, b: any) => (a.price <= b.price ? a : b))
      return { ...plan, min_price: best.price, roomName: best.name }
    }).filter(Boolean)
    if (plans.length === 0) continue
    const cheapest = plans.reduce((a: any, b: any) => (a.min_price <= b.min_price ? a : b))
    if (!cheapest?.min_price) continue
    okCount++
    const total = cheapest.min_price as number
    hotels.push({
      id: `489pro-${p.code}`,
      name: p.name,
      city,
      checkIn,
      nights,
      pricePerNightJPY: Math.round(total / nights),
      totalJPY: total,
      source: "489pro",
      url: `https://www.489pro-x.com/en/${p.group}/${p.code}/search/?dt=${dt}&nights=${nights}&num=${guests}`,
      goodDeal: false,
      planName: cheapest.roomName ? `${cheapest.roomName} · ${cheapest.name}` : cheapest.name,
      lat: p.lat,
      lng: p.lng
    })
  }
  return {
    hotels,
    status: okCount > 0
      ? { source: "489pro", status: "ok", detail: `${okCount}/${props.length} properties with availability` }
      : { source: "489pro", status: "ok", detail: `no availability for ${props.length} properties on ${checkIn}` }
  }
})

export class PriceService extends Context.Service<PriceService, {
  search(q: QueryT): Effect.Effect<ResultT, PriceError>
  history(city: CityT, nights: number, guests: number, force?: boolean): Effect.Effect<HistoryT, PriceError>
}>()("hotel-bookings/prices/PriceService") {
  static readonly layer = Layer.effect(
    PriceService,
    Effect.gen(function* () {
      const search = Effect.fn("PriceService.search")(function* (q: QueryT): Effect.fn.Return<ResultT, PriceError> {
        const nights = Math.max(
          1,
          q.nights ?? Math.round((new Date(q.checkOut ?? q.checkIn).getTime() - new Date(q.checkIn).getTime()) / 86400000)
        )
        const checkOut = q.checkOut ?? plusDays(q.checkIn, nights)
        const guests = q.guests ?? 2
        const sources: Array<SourceT> = ["489pro"]
        const key = ["live", q.city, q.checkIn, nights, guests, q.smoking ?? "any", q.maxPrice ?? "any", sources.join(",")].join("_")

        if (!q.force) {
          const hit = yield* readCache(key).pipe(Effect.catch(() => Effect.succeed(null)))
          if (hit && isFresh(hit.fetchedAt)) {
            return { ...(hit.data as ResultT), cached: true }
          }
        }

        const hotels: Array<HotelT> = []
        const statuses: Array<StatusT> = []
        for (const s of sources) {
          const r = yield* fetch489pro(q.city, q.checkIn, nights, guests, q.smoking)
          hotels.push(...r.hotels)
          statuses.push(r.status)
        }
        const sorted = [...hotels].sort((a, b) => a.pricePerNightJPY - b.pricePerNightJPY)
        const avg = sorted.length ? sorted.reduce((s, h) => s + h.pricePerNightJPY, 0) / sorted.length : 0
        const marked = sorted.map((h) => ({ ...h, goodDeal: avg > 0 && h.pricePerNightJPY < avg * 0.9 }))
        const filtered = q.maxPrice ? marked.filter((h) => h.pricePerNightJPY <= q.maxPrice!) : marked
        const result: ResultT = {
          city: q.city,
          checkIn: q.checkIn,
          checkOut,
          nights,
          best: filtered.slice(0, 25),
          avgPerNightJPY: Math.round(avg),
          sources: statuses,
          cached: false,
          fetchedAt: new Date().toISOString(),
          note:
            "Live data. Results cache for 6h; availability is only re-checked when force=1."
        }
        yield* writeCache(key, result)
        return result
      })
      const history = Effect.fn("PriceService.history")(function* (
        city: CityT,
        nights: number,
        guests: number,
        force?: boolean
      ): Effect.fn.Return<HistoryT, PriceError> {
        const key = ["history", city, nights, guests].join("_")
        if (!force) {
          const hit = yield* readCache(key).pipe(Effect.catch(() => Effect.succeed(null)))
          if (hit && isFresh(hit.fetchedAt)) return { ...(hit.data as HistoryT), cached: true }
        }
        const today = new Date().toISOString().slice(0, 10)
        const hotels: Array<typeof HotelHistory.Type> = []
        const dir2 = yield* readDir()
        const histProps = (dir2 as Record<string, Array<{ code: string; name: string; lat: number; lng: number; group: string }>>)[city] ?? []
        for (const p of histProps) {
          const dayResults = yield* Effect.all(
            Array.from({ length: 7 }, (_, i) => plusDays(today, i)).map((checkIn) =>
              Effect.map(fetch489pro(city, checkIn, nights, guests), (r) => ({
                checkIn,
                h: r.hotels.find((x) => x.id === `489pro-${p.code}`)
              }))
            ),
            { concurrency: 7 }
          )
          const days = dayResults.map(({ checkIn, h }) => ({
            checkIn,
            pricePerNightJPY: h ? h.pricePerNightJPY : 0,
            totalJPY: h ? h.totalJPY : 0
          }))
          hotels.push({
            id: `489pro-${p.code}`,
            name: p.name,
            city,
            url: `https://www.489pro-x.com/en/${p.group}/${p.code}/search/?nights=${nights}&num=${guests}`,
            lat: p.lat,
            lng: p.lng,
            days
          })
        }
        const result: HistoryT = {
          city,
          nights,
          hotels,
          cached: false,
          fetchedAt: new Date().toISOString()
        }
        yield* writeCache(key, result)
        return result
      })
      return PriceService.of({ search, history })
    })
  )
}

export const runtime = ManagedRuntime.make(PriceService.layer)

export const searchPrices = (q: QueryT) =>
  runtime.runPromise(
    Effect.gen(function* () {
      const svc = yield* PriceService
      return yield* svc.search(q)
    })
  )

export const priceHistory = (city: CityT, nights: number, guests: number, force?: boolean) =>
  runtime.runPromise(
    Effect.gen(function* () {
      const svc = yield* PriceService
      return yield* svc.history(city, nights, guests, force)
    })
  )
