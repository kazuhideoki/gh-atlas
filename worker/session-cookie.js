export const hostedSessionCookie = "__Host-gh-atlas-session";
export const sessionMaxAge = 8 * 60 * 60;

export function readSession(headers, name = hostedSessionCookie) {
  const cookies = (headers.get("Cookie") ?? "")
    .split(";")
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie.startsWith(name + "="));
  if (cookies.length !== 1) return null;
  const value = cookies[0].slice(name.length + 1);
  return /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value)
    ? value
    : null;
}

export function sessionCookie(value, maxAge, name = hostedSessionCookie) {
  const secure = name === hostedSessionCookie ? "; Secure" : "";
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`;
}
