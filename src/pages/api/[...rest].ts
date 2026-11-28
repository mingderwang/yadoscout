import type { APIRoute } from "astro"
import { app } from "../../server.ts"

// Elysia serves /api/* and /swagger behind a single Astro endpoint,
// so the whole app deploys as one Vercel function set.
export const ALL: APIRoute = ({ request }) => app.handle(request)
