import { cors } from "@elysiajs/cors"
import swagger from "@elysiajs/swagger"
import { Elysia, t } from "elysia"
import { priceHistory, searchPrices } from "./prices.ts"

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

