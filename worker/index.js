import { route } from "./router.js";

export default {
  async fetch(request, env, ctx) {
    // Sites dispatch enforces owner-only access for every route, including assets
    // and API. Do not deploy this Worker behind a public route/alternate origin.
    if (new URL(request.url).pathname.startsWith("/api/"))
      return route(request, env, ctx).catch(() =>
        Response.json({ error: "処理を完了できませんでした" }, { status: 503 }),
      );
    if (!["GET", "HEAD"].includes(request.method))
      return new Response("Method not allowed", { status: 405 });
    const response = await env.ASSETS.fetch(request);
    const acceptsHtml = request.headers.get("accept")?.includes("text/html");

    if (
      response.status !== 404 ||
      !acceptsHtml ||
      !["GET", "HEAD"].includes(request.method)
    ) {
      return response;
    }

    const indexUrl = new URL(request.url);
    indexUrl.pathname = "/index.html";
    indexUrl.search = "";
    return env.ASSETS.fetch(new Request(indexUrl, request));
  },
};
