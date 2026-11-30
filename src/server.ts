import { cors } from "@elysiajs/cors"
import swagger from "@elysiajs/swagger"
import { Elysia, t } from "elysia"
import { priceHistory, searchPrices } from "./prices.ts"
import { addProperty, readDir } from "./db.ts"
import { addFromUrl, scanCity } from "./scan.ts"
import { ManagedRuntime, Effect, Layer } from "effect"
import { createHash, timingSafeEqual } from "node:crypto"

const dbRuntime = ManagedRuntime.make(Layer.empty)
const runDb = <A,>(eff: Effect.Effect<A>) => (dbRuntime as unknown as { runPromise: (e: Effect.Effect<A>) => Promise<A> }).runPromise(eff)

// --- admin auth: single shared password, stateless signed cookie ---------
const adminPassword = () => process.env.ADMIN_PASSWORD ?? ""
const adminToken = () =>
  createHash("sha256").update(`yadoscout:${adminPassword()}`).digest("hex")

const safeEqual = (a: string, b: string) => {
  const ab = Buffer.from(a, "utf8")
  const bb = Buffer.from(b, "utf8")
  return ab.length === bb.length && timingSafeEqual(ab, bb)
}

const isAdmin = (request: Request) => {
  if (!adminPassword()) return false
  const m = (request.headers.get("cookie") ?? "").match(/(?:^|;\s*)yado_admin=([^;]+)/)
  return Boolean(m && safeEqual(decodeURIComponent(m[1]), adminToken()))
}

const adminCookie = (token: string, maxAge: number) =>
  `yado_admin=${encodeURIComponent(token)}; HttpOnly; Path=/; Max-Age=${maxAge}; SameSite=Lax`

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

export const app = new Elysia()
  .use(cors())
  .use(
    swagger({
      path: "/swagger",
      documentation: {
        info: { title: "YadoScout", version: "0.1.0" },
        tags: [{ name: "prices", description: "Hotel price search" }]
      }
    })
  )
  .get("/health", () => ({ ok: true }), {
    detail: { tags: ["prices"], summary: "Health check" }
  })
  .get("/api/admin-check", () => ({ version: "admin-v1" }))
  .get("/api/admin/me", ({ request }) => ({
    admin: isAdmin(request),
    configured: Boolean(adminPassword())
  }), {
    detail: { tags: ["admin"], summary: "Admin session status" }
  })
  .post(
    "/api/admin/login",
    async ({ body, request }) => {
      void request
      const pw = adminPassword()
      if (!pw) return json({ error: "ADMIN_PASSWORD is not set on the server" }, 500)
      if (!safeEqual(String(body.password ?? ""), pw))
        return json({ error: "invalid password" }, 401)
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "Set-Cookie": adminCookie(adminToken(), 7 * 24 * 3600)
        }
      })
    },
    {
      body: t.Object({ password: t.String() }),
      detail: { tags: ["admin"], summary: "Admin login" }
    }
  )
  .post("/api/admin/logout", () => {
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "Set-Cookie": adminCookie("", 0)
      }
    })
  }, {
    detail: { tags: ["admin"], summary: "Admin logout" }
  })
  .get("/api/cities", async () => {
    const dir = (await runDb(readDir())) as Record<
      string,
      Array<{ lat?: unknown; lng?: unknown }>
    >
    return {
      cities: Object.entries(dir).map(([city, props]) => {
        const pts = props.filter(
          (p) => Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng))
        )
        const center =
          pts.length > 0
            ? {
                lat: pts.reduce((s, p) => s + Number(p.lat), 0) / pts.length,
                lng: pts.reduce((s, p) => s + Number(p.lng), 0) / pts.length
              }
            : { lat: null, lng: null }
        return { city, count: props.length, ...center }
      })
    }
  })
  .post(
    "/api/cities/scan",
    async ({ body, request }) => {
      if (!isAdmin(request)) return json({ error: "admin login required" }, 401)
      const city = String(body.city ?? "").trim().toLowerCase()
      if (!city) return json({ error: "city is required" }, 400)
      try {
        return await runDb(scanCity(city, body.force === true))
      } catch (e) {
        return json({ error: String(e) }, 500)
      }
    },
    {
      body: t.Object({ city: t.String(), force: t.Optional(t.Boolean()) }),
      detail: { tags: ["admin"], summary: "Scan a city for 489pro hotels and cache them" }
    }
  )
  .post(
    "/api/cities/add-url",
    async ({ body, request }) => {
      if (!isAdmin(request)) return json({ error: "admin login required" }, 401)
      const city = String(body.city ?? "").trim().toLowerCase()
      if (!city) return json({ error: "city is required" }, 400)
      try {
        return await runDb(addFromUrl(city, String(body.url ?? "")))
      } catch (e) {
        return json({ error: String(e) }, 500)
      }
    },
    {
      body: t.Object({ city: t.String(), url: t.String() }),
      detail: { tags: ["admin"], summary: "Add one hotel from its booking-page URL (no search engine)" }
    }
  )
  .get("/api/properties", async ({ query }) => {
    const dir = await runDb(readDir())
    const city = query.city ? String(query.city) : undefined
    return city && dir[city] ? { [city]: dir[city] } : dir
  })
  .post(
    "/api/properties",
    async ({ body, request }) => {
      if (!isAdmin(request)) return json({ error: "admin login required" }, 401)
      const city = String(body.city ?? "")
      const code = String(body.code ?? "").trim()
      const name = String(body.name ?? "").trim()
      const lat = Number(body.lat)
      const lng = Number(body.lng)
      const group = String(body.group ?? "s").trim() || "s"
      if (!city || !code || !name || !Number.isFinite(lat) || !Number.isFinite(lng))
        return json({ error: "city, code, name, lat, lng are required" }, 400)
      const r = await runDb(addProperty(city, { code, name, lat, lng, group }))
      return r.ok ? r : json(r.message, 400)
    },
    {
      body: t.Object({
        city: t.String(),
        code: t.String(),
        name: t.String(),
        lat: t.Number(),
        lng: t.Number(),
        group: t.Optional(t.String())
      }),
      detail: { tags: ["admin"], summary: "Add a hotel (new city or existing)" }
    }
  )
  .get(
    "/api/prices",
    async ({ query }) => {
      const checkIn = String(query.checkIn ?? "")
      const checkOut = query.checkOut ? String(query.checkOut) : undefined
      const city = String(query.city ?? "tokyo")
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(checkIn) ||
        (checkOut && !/^\d{4}-\d{2}-\d{2}$/.test(checkOut))
      )
        return json({ error: "checkIn must be YYYY-MM-DD (checkOut optional)" }, 400)
      try {
        return await searchPrices({
          city: city as never,
          checkIn,
          checkOut,
          nights: query.nights ? Number(query.nights) : undefined,
          guests: query.guests ? Number(query.guests) : undefined,
          smoking: query.smoking ? String(query.smoking) : undefined,
          maxPrice: query.maxPrice ? Number(query.maxPrice) : undefined,
          source: query.source ? (query.source as never) : undefined,
          force: query.force === "1" || query.force === "true"
        })
      } catch (e) {
        return json({ error: String(e) }, 500)
      }
    },
    {
      detail: {
        tags: ["prices"],
        summary: "Search hotel prices",
        description: "Live 489pro-x prices for a city and date range. Cached 6h; pass force=1 to bypass cache and re-check availability. Sorted by nightly price with good-deal flags."
      },
      query: t.Object({
        city: t.Optional(t.String()),
        checkIn: t.Optional(t.String()),
        checkOut: t.Optional(t.String()),
        nights: t.Optional(t.String()),
        guests: t.Optional(t.String()),
        smoking: t.Optional(t.String()),
        maxPrice: t.Optional(t.String()),
        source: t.Optional(t.String()),
        force: t.Optional(t.String())
      })
    }
  )
  .get(
    "/api/prices/history",
    async ({ query }) => {
      const city = String(query.city ?? "tokyo")
      try {
        return await priceHistory(
          city as never,
          query.nights ? Number(query.nights) : 1,
          query.guests ? Number(query.guests) : 2,
          query.force === "1" || query.force === "true"
        )
      } catch (e) {
        return json({ error: String(e) }, 500)
      }
    },
    {
      detail: {
        tags: ["prices"],
        summary: "7-day price history per hotel",
        description: "Min price per night for the next 7 days (today..+6) per hotel in the city's directory. 0 = no availability that day."
      },
      query: t.Object({
        city: t.Optional(t.String()),
        nights: t.Optional(t.String()),
        guests: t.Optional(t.String()),
        force: t.Optional(t.String())
      })
    }
  )

