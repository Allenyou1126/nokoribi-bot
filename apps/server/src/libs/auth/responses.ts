import type { Context } from "hono";

/** 统一的 JSON 401；附带 Bearer challenge。 */
export function unauthorized(c: Context): Response {
    c.header("WWW-Authenticate", 'Bearer realm="nokoribi"');
    return c.json({ error: "Unauthorized" }, 401);
}

/** 统一的 JSON 403。 */
export function forbidden(c: Context): Response {
    return c.json({ error: "Forbidden" }, 403);
}

/** 统一的 JSON 400。 */
export function badRequest(c: Context, message: string): Response {
    return c.json({ error: message }, 400);
}

/** 统一的 JSON 404。 */
export function notFound(c: Context, message = "Not Found"): Response {
    return c.json({ error: message }, 404);
}

/** 统一的 JSON 409。 */
export function conflict(c: Context, message: string): Response {
    return c.json({ error: message }, 409);
}
