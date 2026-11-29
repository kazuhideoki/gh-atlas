import { securityHeaders } from "./content-policy.js";
import { json } from "./http.js";
import { prepareDatabase } from "./schema.js";
import { route } from "./router.js";

export function createWorker(assets) {
  const index = assets.get("/index.html");

  return {
    async fetch(request, env, ctx) {
      const { pathname } = new URL(request.url);
      // Sites dispatch enforces owner-only access before invoking the Worker.
      if (pathname.startsWith("/api/")) {
        try {
          await prepareDatabase(env.DB);
          return await route(request, env, ctx);
        } catch {
          return json({ error: "処理を完了できませんでした" }, 503);
        }
      }

      const response = (body, status, headers = {}) =>
        new Response(request.method === "HEAD" ? null : body, {
          status,
          headers: { ...securityHeaders, ...headers },
        });
      if (!["GET", "HEAD"].includes(request.method))
        return response("Method not allowed", 405, { Allow: "GET, HEAD" });

      const asset =
        pathname === "/" || pathname === "/callback"
          ? index
          : (assets.get(pathname) ??
            (request.headers.get("Accept")?.includes("text/html")
              ? index
              : null));
      if (!asset) return response("Not found", 404);
      return response(asset.body, 200, {
        "Content-Type": asset.type,
        "Cache-Control":
          asset.type === "text/html"
            ? "private, no-store"
            : "private, max-age=31536000, immutable",
      });
    },
  };
}
