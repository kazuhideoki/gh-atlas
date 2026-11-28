import React, { useEffect, useState } from "react";
import { App } from "./App.jsx";
import { atlasRequest, pendingWrites, currentSession } from "./atlas-api.js";
const requested = new URLSearchParams(location.search).get("repo");
const encode = (bytes) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
async function api(path, method = "GET", body) {
  const response = await atlasRequest(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "接続できませんでした");
  return data;
}
function choose(repo, replace = false) {
  const url = new URL(location.href);
  url.pathname = "/";
  if (repo) url.searchParams.set("repo", repo);
  else url.searchParams.delete("repo");
  location[replace ? "replace" : "assign"](url.href);
}
async function login() {
  const state = crypto.randomUUID(),
    verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
  sessionStorage.setItem(
    "atlas-pending",
    JSON.stringify({ state, verifier, repo: requested }),
  );
  const challenge = encode(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
  const { clientId, localSession } = await api("/api/auth/config");
  if (localSession) {
    localStorage.setItem("gh-atlas-session", localSession);
    location.reload();
    return;
  }
  location.assign(
    "https://github.com/login/oauth/authorize?" +
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: location.origin + "/callback",
        scope: "repo",
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }),
  );
}
async function completeLogin() {
  const query = new URLSearchParams(location.search);
  const pending = JSON.parse(sessionStorage.getItem("atlas-pending"));
  sessionStorage.removeItem("atlas-pending");
  history.replaceState(null, "", "/callback");
  if (!pending || pending.state !== query.get("state") || !query.get("code"))
    throw Error("認証をやり直してください");
  const { session } = await api("/api/auth/exchange", "POST", {
    code: query.get("code"),
    verifier: pending.verifier,
  });
  localStorage.setItem("gh-atlas-session", session);
  choose(pending.repo, true);
}
export function Workspace() {
  const [repos, setRepos] = useState(null),
    [editing, setEditing] = useState(false),
    [name, setName] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [writing, setWriting] = useState(false);
  const session = currentSession();
  const selected = repos?.find((row) => row.repo === requested);
  async function run(action) {
    setError("");
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    const { repos: list } = await api("/api/repos");
    if (!requested && list.length) {
      choose(list[0].repo, true);
      return;
    }
    setRepos(list);
  }
  useEffect(() => {
    if (location.pathname === "/callback") void run(completeLogin);
    else if (session) void run(refresh);
    const update = () => setWriting(pendingWrites > 0);
    window.addEventListener("atlas-writing", update);
    return () => window.removeEventListener("atlas-writing", update);
  }, []);
  async function add(event) {
    event.preventDefault();
    await run(async () => {
      const data = await api("/api/repos", "POST", { repo: name.trim() });
      choose(data.repo);
    });
  }
  const controls = (
    <div className="atlas-controls">
      {session && (
        <>
          <select
            aria-label="リポジトリ"
            value={selected?.repo || ""}
            disabled={busy || writing || !repos?.length}
            onChange={(e) => choose(e.target.value)}
          >
            {!selected && <option value="">リポジトリを選択</option>}
            {repos?.map((r) => (
              <option key={r.repo}>{r.repo}</option>
            ))}
          </select>
          {selected && (
            <small>{selected.writable ? "編集可" : "読み取り専用"}</small>
          )}
          <button
            disabled={busy || writing}
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            リポジトリ管理
          </button>
        </>
      )}
    </div>
  );
  return (
    <div className="atlas-workspace">
      {!selected && (
        <header className="atlas-bar">
          <strong>gh-atlas</strong>
          {controls}
        </header>
      )}
      {error && <p role="alert">{error}</p>}
      {!session && (
        <section className="atlas-panel">
          <h1>GitHub に接続</h1>
          <button disabled={busy} onClick={() => run(login)}>
            GitHub でログイン
          </button>
        </section>
      )}
      {session && (editing || (repos && !selected)) && (
        <section className="atlas-panel">
          <h2>リポジトリ管理</h2>
          <form onSubmit={add}>
            <label>
              リポジトリ{" "}
              <input
                value={name}
                placeholder="owner/repo"
                required
                onChange={(e) => setName(e.target.value)}
              />
            </label>{" "}
            <button disabled={busy}>追加</button>
          </form>
          {repos?.map((r) => (
            <div className="atlas-row" key={r.repo}>
              <b>{r.repo}</b>
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(r.writable)}
                  disabled={busy || writing}
                  onChange={(e) => {
                    const writable = e.target.checked;
                    void run(async () => {
                      await api("/api/repos/" + r.repo, "PATCH", { writable });
                      location.reload();
                    });
                  }}
                />{" "}
                GitHub の編集を許可
              </label>
              <button
                disabled={busy || writing}
                onClick={() => {
                  if (confirm(r.repo + " の登録と保存した配置を削除しますか？"))
                    void run(async () => {
                      await api("/api/repos/" + r.repo, "DELETE");
                      choose(r.repo === requested ? null : requested, true);
                    });
                }}
              >
                登録解除
              </button>
            </div>
          ))}
        </section>
      )}
      {selected && <App key={selected.repo} repoControls={controls} />}
    </div>
  );
}
