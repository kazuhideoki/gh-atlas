import { readJsonBody } from "../lib/json-body.mjs";
import { json, sessionRequired } from "./http.js";
import { refreshSession } from "./session-refresh.js";
import { readSession, sessionCookie } from "./session-cookie.js";

const sessionMaxAge = 7 * 24 * 60 * 60;
const refreshMargin = 60_000;

const encode = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = (text) =>
  Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const utf8 = new TextEncoder();
// Older sessions contain a single access token and require a fresh login.
const digest = async (session) =>
  encode(
    await crypto.subtle.digest(
      "SHA-256",
      utf8.encode("github-app-refresh-cookie:" + session),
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
async function encryptTokens(env, tokens) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await encryptionKey(env),
    utf8.encode(JSON.stringify(tokens)),
  );
  return encode(iv) + "." + encode(cipher);
}

async function decryptTokens(env, secret) {
  const [iv, cipher] = secret.split(".");
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: decode(iv) },
    await encryptionKey(env),
    decode(cipher),
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
}

async function requestGrant(env, fields) {
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json" },
    body: JSON.stringify({
      client_id: env.GITHUB_APP_CLIENT_ID,
      client_secret: env.GITHUB_APP_CLIENT_SECRET,
      ...fields,
    }),
    // Use manual for Workers without the fetch_redirect_error compatibility flag.
    redirect: "manual",
    signal: AbortSignal.timeout(10_000),
  });
  if (
    (response.status >= 300 && response.status < 400) ||
    response.status === 429 ||
    response.status >= 500
  )
    throw Error("GitHub token service unavailable");
  return { ok: response.ok, grant: await response.json() };
}

function parseGrant(grant, issuedAt) {
  if (
    typeof grant?.access_token !== "string" ||
    !grant.access_token.startsWith("ghu_") ||
    typeof grant.refresh_token !== "string" ||
    !grant.refresh_token.startsWith("ghr_") ||
    !Number.isSafeInteger(grant.expires_in) ||
    grant.expires_in <= 0 ||
    !Number.isSafeInteger(grant.refresh_token_expires_in) ||
    grant.refresh_token_expires_in <= 0
  )
    return null;
  return {
    accessToken: grant.access_token,
    refreshToken: grant.refresh_token,
    accessExpires: issuedAt + grant.expires_in * 1000,
    refreshExpires: issuedAt + grant.refresh_token_expires_in * 1000,
  };
}

async function rotateTokens(env, refreshToken) {
  const issuedAt = Date.now();
  const { ok, grant } = await requestGrant(env, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  if (grant?.error === "bad_refresh_token") return null;
  const tokens = ok && parseGrant(grant, issuedAt);
  if (!tokens) throw Error("GitHub token refresh failed");
  return {
    accessToken: tokens.accessToken,
    secret: await encryptTokens(env, tokens),
  };
}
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
export async function authenticate(request, env, ctx) {
  const session = readSession(request.headers);
  if (!session) return null;
  const id = await digest(session);
  const owner = env.GH_ATLAS_OWNER_ID;
  const read = () =>
    env.DB.prepare(
      `SELECT sessions.secret, leases.expires AS lease_expires
       FROM atlas_sessions AS sessions
       LEFT JOIN atlas_session_refresh_leases AS leases USING (digest)
       WHERE sessions.digest=? AND sessions.owner=? AND sessions.expires>?`,
    )
      .bind(id, owner, Date.now())
      .first();
  const waitUntil = performance.now() + 11_000;
  do {
    const row = await read();
    if (!row) return sessionRequired({ "Set-Cookie": sessionCookie("", 0) });
    const tokens = await decryptTokens(env, row.secret);
    const now = Date.now();
    if (tokens.accessExpires > now + refreshMargin) return tokens.accessToken;
    if (!(row.lease_expires > now)) {
      const rotation = refreshSession(env.DB, id, owner, row.secret, () =>
        tokens.refreshExpires <= Date.now()
          ? null
          : rotateTokens(env, tokens.refreshToken),
      );
      // Finish persisting any rotated credentials even if the client disconnects.
      ctx?.waitUntil?.(rotation);
      const result = await rotation;
      if (result?.status === "updated") return result.accessToken;
      if (result?.status === "revoked")
        return sessionRequired({ "Set-Cookie": sessionCookie("", 0) });
      if (result?.status === "unavailable")
        return json({ error: "GitHub の認証を更新できませんでした" }, 502);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  } while (performance.now() < waitUntil);
  return json({ error: "GitHub の認証を更新中です。再試行してください" }, 503);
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
  const issuedAt = Date.now();
  let tokens;
  try {
    const { ok, grant } = await requestGrant(env, {
      code,
      code_verifier: verifier,
      redirect_uri,
    });
    tokens = ok && parseGrant(grant, issuedAt);
  } catch {
    return json(
      { error: "GitHub とログイントークンを交換できませんでした" },
      502,
    );
  }
  if (!tokens) return json({ error: "GitHub の認証をやり直してください" }, 401);
  let userId;
  try {
    const user = await github(tokens.accessToken, "/user");
    if (user.ok) userId = String((await user.json()).id);
    else if (user.status !== 401 && user.status !== 403)
      return json({ error: "GitHub アカウントを確認できませんでした" }, 502);
  } catch {
    return json({ error: "GitHub アカウントを確認できませんでした" }, 502);
  }
  if (userId !== env.GH_ATLAS_OWNER_ID)
    return json(
      { error: "所有者の GitHub アカウントでログインしてください" },
      403,
    );
  const session = crypto.randomUUID();
  const now = Date.now();
  const maxAge = Math.min(
    sessionMaxAge,
    Math.floor((tokens.refreshExpires - now) / 1000),
  );
  if (maxAge <= 0)
    return json({ error: "GitHub の認証をやり直してください" }, 401);
  try {
    const secret = await encryptTokens(env, tokens);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM atlas_sessions WHERE expires<=?").bind(now),
      env.DB.prepare("INSERT INTO atlas_sessions VALUES(?,?,?,?)").bind(
        await digest(session),
        env.GH_ATLAS_OWNER_ID,
        secret,
        now + 1000 * maxAge,
      ),
    ]);
  } catch {
    return json({ error: "ログインセッションを保存できませんでした" }, 503);
  }
  return json({ ok: true }, 200, {
    "Set-Cookie": sessionCookie(session, maxAge),
  });
}
