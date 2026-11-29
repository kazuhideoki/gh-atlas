import React, { useEffect, useId, useRef, useState } from "react";
import { CheckIcon, ChevronDownIcon } from "@primer/octicons-react";
import { App } from "./App.jsx";
import { navigateHeaderMenu } from "./header-menu.js";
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
function RepositoryPicker({ repos, current, disabled }) {
  const id = useId();
  const trigger = useRef(null);
  return (
    <div className="repo-select-wrap">
      <button
        ref={trigger}
        type="button"
        className="repo-select"
        aria-label={current ? `リポジトリ（${current}）` : "リポジトリを選択"}
        aria-keyshortcuts={current ? "Meta+Shift+K" : undefined}
        popoverTarget={id}
        disabled={disabled}
      >
        {current || "リポジトリを選択"}
        <ChevronDownIcon
          size={14}
          className="repo-select-chevron"
          aria-hidden="true"
        />
      </button>
      <div
        id={id}
        className="header-menu-panel repo-menu-panel"
        popover="auto"
        role="dialog"
        aria-label="リポジトリを選択"
        onBeforeToggle={(event) => {
          if (event.newState !== "open") return;
          const rect = trigger.current.getBoundingClientRect();
          const style = event.currentTarget.style;
          style.setProperty("--repo-menu-left", `${Math.round(rect.left)}px`);
          style.setProperty(
            "--repo-menu-top",
            `${Math.round(rect.bottom + 6)}px`,
          );
        }}
        onKeyDown={
          current
            ? undefined
            : (event) => navigateHeaderMenu(event, event.currentTarget)
        }
      >
        <h2>リポジトリ</h2>
        <div className="status-options">
          {repos?.map(({ repo }) => (
            <button
              key={repo}
              type="button"
              disabled={disabled}
              aria-current={repo === current}
              onClick={(event) => {
                event.currentTarget.closest("[popover]").hidePopover();
                trigger.current.focus();
                if (repo !== current) choose(repo);
              }}
            >
              <CheckIcon size={16} aria-hidden="true" />
              <span>{repo}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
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
  const repoSelect = session ? (
    <RepositoryPicker
      repos={repos}
      current={selected?.repo}
      disabled={busy || writing || !repos?.length}
    />
  ) : null;
  const repoManage = session
    ? {
        open: editing,
        disabled: busy || writing,
        writable: Boolean(selected?.writable),
        toggle: () => setEditing((current) => !current),
      }
    : null;
  return (
    <div className="atlas-workspace">
      {!selected && (
        <header className="atlas-bar">
          <strong>gh-atlas</strong>
          {session && (
            <div className="atlas-controls">
              {repoSelect}
              <button
                disabled={busy || writing}
                aria-expanded={editing}
                onClick={() => setEditing(!editing)}
              >
                リポジトリ管理
              </button>
            </div>
          )}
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
          <div className="atlas-panel-heading">
            <h2>リポジトリ管理</h2>
            {selected && editing && (
              <button
                type="button"
                className="atlas-panel-close"
                onClick={() => setEditing(false)}
              >
                閉じる
              </button>
            )}
          </div>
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
      {selected && (
        <App
          key={selected.repo}
          repoSelect={repoSelect}
          repoManage={repoManage}
        />
      )}
    </div>
  );
}
