import type { APIRoute } from "astro"
import { app } from "../../server.ts"

// Forward /swagger and /swagger/json to the Elysia Swagger plugin.
export const ALL: APIRoute = ({ request }) => app.handle(request)
