import { securityHeaders } from "./content-policy.js";

export function json(data, status = 200, headers = {}) {
  return Response.json(data, {
    status,
    headers: {
      ...securityHeaders,
      "Cache-Control": "private, no-store",
      ...headers,
    },
  });
}

export function sessionRequired(headers = {}) {
  return json({ error: "ログインしてください" }, 401, {
    ...headers,
    "X-Atlas-Auth": "required",
  });
}

export function rejectsOrigin(request) {
  return (
    !["GET", "HEAD"].includes(request.method) &&
    (request.headers.get("Origin") !== new URL(request.url).origin ||
      request.headers.get("Sec-Fetch-Site") === "cross-site")
  );
}
