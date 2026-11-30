import { describe, expect, test } from "bun:test"
import { app } from "../src/server.ts"
import { searchPrices } from "../src/prices.ts"

const get = (path: string) => app.handle(new Request(`http://localhost${path}`))
const CI = "2099-01-05"
const CO = "2099-01-07"

describe("GET /health", () => {
  test("returns ok", async () => {
    const res = await get("/health")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })
})

describe("GET /api/prices", () => {
  test("returns live result shape with source statuses", async () => {
    const res = await get(`/api/prices?city=tokyo&checkIn=${CI}&checkOut=${CO}&source=489pro`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.city).toBe("tokyo")
    expect(body.nights).toBe(2)
    expect(Array.isArray(body.best)).toBe(true)
    expect(Array.isArray(body.sources)).toBe(true)
    expect(body.sources[0].source).toBe("489pro")
    expect(["ok", "blocked", "error", "no-properties"]).toContain(body.sources[0].status)
    expect(typeof body.fetchedAt).toBe("string")
    expect(typeof body.cached).toBe("boolean")
  })

  test("second identical request is served from cache", async () => {
    const q = `/api/prices?city=kyoto&checkIn=${CI}&checkOut=${CO}&source=489pro`
    const first = await (await get(q)).json()
    const second = await (await get(q)).json()
    expect(second.cached).toBe(true)
    expect(second).toEqual({ ...second, cached: true })
    expect(second.fetchedAt).toBe(first.fetchedAt)
  })

  test("force=1 bypasses cache and re-fetches", async () => {
    const q = `/api/prices?city=kyoto&checkIn=${CI}&checkOut=${CO}&source=489pro&force=1`
    const body = await (await get(q)).json()
    expect(body.cached).toBe(false)
  })

  test("rejects missing or malformed dates with 400", async () => {
    expect((await get("/api/prices?city=tokyo")).status).toBe(400)
    expect((await get("/api/prices?city=tokyo&checkIn=Dec 1")).status).toBe(400)
  })

  test("accepts nights-only (no checkout date) and derives checkOut", async () => {
    const res = await get(`/api/prices?city=nagoya&checkIn=${CI}&nights=3&source=489pro`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.nights).toBe(3)
    expect(body.checkOut).toBe("2099-01-08")
  })

  test("non-smoking filter returns only non-smoking rooms", async () => {
    const t = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
    const res = await get(`/api/prices?city=tokyo&checkIn=${t}&nights=1&guests=2&smoking=non&force=1`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.sources[0].status).toBe("ok")
    for (const h of body.best) expect(h.planName).toContain("[Non-smoking]")
  })

  test("history returns 7 days per hotel", async () => {
    const res = await get(`/api/prices/history?city=tokyo&nights=1`)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.nights).toBe(1)
    expect(body.hotels.length).toBeGreaterThan(0)
    for (const h of body.hotels) expect(h.days.length).toBe(7)
  })

  test("far-future dates yield empty (not fake) results", async () => {
    const res = await get(`/api/prices?city=kyoto&checkIn=${CI}&checkOut=${CO}&source=489pro`)
    const body = await res.json()
    expect(body.best).toEqual([])
    expect(body.avgPerNightJPY).toBe(0)
  })

  test("every city has properties in the directory", async () => {
    const { PROPERTIES_489PRO } = await import("../src/properties.ts")
    for (const city of Object.keys(PROPERTIES_489PRO))
      expect(PROPERTIES_489PRO[city as never].length).toBeGreaterThan(0)
  })

  test("filters by maxPrice", async () => {
    const t = new Date(Date.now() + 86400000).toISOString().slice(0, 10)
    const res = await get(`/api/prices?city=tokyo&checkIn=${t}&nights=1&maxPrice=1&force=1`)
    const body = await res.json()
    for (const h of body.best) expect(h.pricePerNightJPY).toBeLessThanOrEqual(1)
    // different budget must not return the previous (cached) filtered set
    const all = await (await get(`/api/prices?city=tokyo&checkIn=${t}&nights=1&force=1`)).json()
    expect(all.best.length).toBeGreaterThanOrEqual(body.best.length)
  })
})

describe("Admin auth", () => {
  test("properties POST requires login, login/logout round-trips", async () => {
    process.env.ADMIN_PASSWORD = "test-secret-123"
    expect((await (await get("/api/admin/me")).json()).admin).toBe(false)
    expect(
      await get("/api/properties", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ city: "x", code: "y", name: "z", lat: 1, lng: 2 })
      })
    ).toBeDefined()
    const denied = await app.handle(
      new Request("http://localhost/api/properties", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ city: "x", code: "y", name: "z", lat: 1, lng: 2 })
      })
    )
    expect(denied.status).toBe(401)
    const bad = await app.handle(
      new Request("http://localhost/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "nope" })
      })
    )
    expect(bad.status).toBe(401)
    const login = await app.handle(
      new Request("http://localhost/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "test-secret-123" })
      })
    )
    expect(login.status).toBe(200)
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? ""
    expect(cookie).toContain("yado_admin=")
    const me = await app.handle(new Request("http://localhost/api/admin/me", { headers: { cookie } }))
    expect((await me.json()).admin).toBe(true)
    const code = `adm-${Date.now()}`
    const added = await app.handle(
      new Request("http://localhost/api/properties", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ city: "adm-city", code, name: "Adm Hotel", lat: 1, lng: 2 })
      })
    )
    expect(added.status).toBe(200)
    const logout = await app.handle(
      new Request("http://localhost/api/admin/logout", { method: "POST", headers: { cookie } })
    )
    expect(logout.status).toBe(200)
    delete process.env.ADMIN_PASSWORD
  })
})

describe("City scan", () => {
  test("scan requires login and returns verified hotels", async () => {
    const denied = await app.handle(
      new Request("http://localhost/api/cities/scan", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ city: "osaka" })
      })
    )
    expect(denied.status).toBe(401)
    process.env.ADMIN_PASSWORD = "test-secret-123"
    const login = await app.handle(
      new Request("http://localhost/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "test-secret-123" })
      })
    )
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? ""
    const res = await app.handle(
      new Request("http://localhost/api/cities/scan", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ city: "osaka" })
      })
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.city).toBe("osaka")
    expect(Array.isArray(body.hotels)).toBe(true)
    expect(typeof body.cached).toBe("boolean")
    delete process.env.ADMIN_PASSWORD
  }, 120000)
})

describe("Add from URL", () => {
  test("add-url requires login and rejects bad URLs", async () => {
    const denied = await app.handle(
      new Request("http://localhost/api/cities/add-url", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ city: "osaka", url: "https://www.489pro-x.com/en/s/namba/search/" })
      })
    )
    expect(denied.status).toBe(401)
    process.env.ADMIN_PASSWORD = "test-secret-123"
    const login = await app.handle(
      new Request("http://localhost/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password: "test-secret-123" })
      })
    )
    const cookie = login.headers.get("set-cookie")?.split(";")[0] ?? ""
    const bad = await app.handle(
      new Request("http://localhost/api/cities/add-url", {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ city: "osaka", url: "https://example.com/nope" })
      })
    )
    expect(bad.status).toBe(200)
    expect((await bad.json()).hotels[0].added).toBe(false)
    delete process.env.ADMIN_PASSWORD
  }, 60000)
})

describe("Swagger", () => {
  test("serves UI and OpenAPI JSON with force param", async () => {
    expect((await get("/swagger")).status).toBe(200)
    const spec = await (await get("/swagger/json")).json()
    expect(spec.info.title).toBe("YadoScout")
    const params = Object.keys(spec.paths["/api/prices"].get.parameters ?? spec.paths["/api/prices"].get ?? {})
    const body = JSON.stringify(spec)
    expect(body).toContain("force")
    expect(spec.paths["/health"]).toBeDefined()
  })
})

describe("PriceService (Effect)", () => {
  test("search returns empty (not fake) when no availability", async () => {
    const r = await searchPrices({ city: "osaka", checkIn: CI, checkOut: CO, source: "489pro", force: true })
    expect(r.best).toEqual([])
    expect(r.avgPerNightJPY).toBe(0)
  })

  test("far-future dates yield no fabricated prices", async () => {
    const r = await searchPrices({ city: "tokyo", checkIn: CI, checkOut: CO, source: "489pro" })
    for (const h of r.best) expect(h.pricePerNightJPY).toBeGreaterThan(0)
  })
})
