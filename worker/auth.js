import { readJsonBody } from "../lib/json-body.mjs";
import { json } from "./http.js";
import { readSession, sessionCookie } from "./session-cookie.js";

const sessionMaxAge = 7 * 24 * 60 * 60;

const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = (text) =>
  Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const utf8 = new TextEncoder();
// The cookie namespace invalidates sessions issued before the migration.
const digest = async (session) =>
  encode(
    await crypto.subtle.digest(
      "SHA-256",
      utf8.encode("github-app-cookie:" + session),
    ),
  );
const encryptionKey = (env) =>
  crypto.subtle.importKey(
    "raw",
    decode(env.GH_ATLAS_SECRET),
    "AES-GCM",
    false,
    ["encrypt", "decrypt"],
  );
export function authConfigured(env) {
  return (
    typeof env.GITHUB_APP_CLIENT_ID === "string" &&
    env.GITHUB_APP_CLIENT_ID.length > 0 &&
    typeof env.GITHUB_APP_CLIENT_SECRET === "string" &&
    env.GITHUB_APP_CLIENT_SECRET.length > 0 &&
    typeof env.GITHUB_APP_SLUG === "string" &&
    /^[a-z0-9-]+$/.test(env.GITHUB_APP_SLUG) &&
    typeof env.GH_ATLAS_OWNER_ID === "string" &&
    /^[1-9][0-9]*$/.test(env.GH_ATLAS_OWNER_ID) &&
    typeof env.GH_ATLAS_SECRET === "string" &&
    /^[A-Za-z0-9+/]{43}=$/.test(env.GH_ATLAS_SECRET)
  );
}
export function github(token, path) {
  return fetch("https://api.github.com" + path, {
    headers: {
      Authorization: "Bearer " + token,
      Accept: "application/vnd.github+json",
      "User-Agent": "gh-atlas",
    },
    redirect: "manual",
  });
}
export async function authenticate(request, env) {
  const session = readSession(request.headers);
  if (!session) return null;
  const row = await env.DB.prepare(
    "SELECT secret FROM atlas_sessions WHERE digest=? AND owner=? AND expires>?",
  )
    .bind(await digest(session), env.GH_ATLAS_OWNER_ID, Date.now())
    .first();
  if (!row) return null;
  const [iv, cipher] = row.secret.split(".");
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: decode(iv) },
      await encryptionKey(env),
      decode(cipher),
    ),
  );
}
export async function logout(request, env) {
  const session = readSession(request.headers);
  if (session) {
    await env.DB.prepare(
      "DELETE FROM atlas_sessions WHERE digest=? AND owner=?",
    )
      .bind(await digest(session), env.GH_ATLAS_OWNER_ID)
      .run();
  }
  return json({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
}

export async function exchange(request, env) {
  const { code, verifier } =
    (await readJsonBody(request, 4096, { requireJson: true })) ?? {};
  if (
    typeof code !== "string" ||
    !code ||
    typeof verifier !== "string" ||
    !/^[\w-]{43}$/.test(verifier)
  )
    return json({ error: "認証情報が不正です" }, 400);
  const redirect_uri = new URL("/callback", request.url).href;
  const result = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: env.GITHUB_APP_CLIENT_ID,
      client_secret: env.GITHUB_APP_CLIENT_SECRET,
      code,
      code_verifier: verifier,
      redirect_uri,
    }),
  });
  const grant = await result.json();
  if (
    !result.ok ||
    typeof grant.access_token !== "string" ||
    !grant.access_token.startsWith("ghu_")
  )
    return json({ error: "GitHub の認証をやり直してください" }, 401);
  const user = await github(grant.access_token, "/user");
  if (!user.ok || String((await user.json()).id) !== env.GH_ATLAS_OWNER_ID)
    return json(
      { error: "所有者の GitHub アカウントでログインしてください" },
      403,
    );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await encryptionKey(env),
    utf8.encode(grant.access_token),
  );
  const session = crypto.randomUUID();
  const now = Date.now();
  const maxAge =
    Number.isFinite(grant.expires_in) && grant.expires_in > 0
      ? Math.min(Math.floor(grant.expires_in), sessionMaxAge)
      : sessionMaxAge;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM atlas_sessions WHERE expires<=?").bind(now),
    env.DB.prepare("INSERT INTO atlas_sessions VALUES(?,?,?,?)").bind(
      await digest(session),
      env.GH_ATLAS_OWNER_ID,
      encode(iv) + "." + encode(cipher),
      now + 1000 * maxAge,
    ),
  ]);
  return json({ ok: true }, 200, {
    "Set-Cookie": sessionCookie(session, maxAge),
  });
}
