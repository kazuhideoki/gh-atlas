import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CheckIcon, ChevronDownIcon, SearchIcon } from "@primer/octicons-react";
import { RegistrationDialog } from "./RegistrationDialog.jsx";
import { RepositoryRegistration } from "./RepositoryRegistration.jsx";
import { App } from "./App.jsx";
import { navigateHeaderMenu } from "./header-menu.js";
import { atlasRequest, pendingWrites } from "./atlas-api.js";
import { clearRepositoryCache } from "./repository-cache.js";
const requestedRepo = () => new URLSearchParams(location.search).get("repo");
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
  if (!response.ok)
    throw Object.assign(new Error(data.error || "接続できませんでした"), {
      installationUrl: data.installationUrl,
    });
  return data;
}
function subscribeRoute(listener) {
  window.addEventListener("popstate", listener);
  window.addEventListener("atlas-route", listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener("atlas-route", listener);
  };
}
function choose(repo, replace = false) {
  const url = new URL(location.href);
  url.pathname = "/";
  if (repo) url.searchParams.set("repo", repo);
  else url.searchParams.delete("repo");
  history[replace ? "replaceState" : "pushState"](null, "", url);
  window.dispatchEvent(new Event("atlas-route"));
}
function clearRepositoryStorage(repo) {
  const suffix = ":" + repo.toLowerCase();
  for (let index = localStorage.length - 1; index >= 0; index--) {
    const key = localStorage.key(index);
    if (
      /^task-map(?:-mode|-prs|:layout-pending)?:/.test(key) &&
      key.toLowerCase().endsWith(suffix)
    )
      localStorage.removeItem(key);
  }
}
async function login() {
  const { clientId, local } = await api("/api/auth/config");
  if (local) {
    await api("/api/auth/local-login", "POST");
    location.reload();
    return;
  }
  const state = crypto.randomUUID(),
    verifier = encode(crypto.getRandomValues(new Uint8Array(32)));
  sessionStorage.setItem(
    "atlas-pending",
    JSON.stringify({ state, verifier, repo: requestedRepo() }),
  );
  const challenge = encode(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );
  location.assign(
    "https://github.com/login/oauth/authorize?" +
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: location.origin + "/callback",
        scope: "offline_access",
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
  await api("/api/auth/exchange", "POST", {
    code: query.get("code"),
    verifier: pending.verifier,
  });
  choose(pending.repo, true);
}
function RepositoryPicker({ repos, current, disabled }) {
  const id = useId();
  const trigger = useRef(null);
  const searchInput = useRef(null);
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const matches = repos.filter(({ repo }) => repo.toLowerCase().includes(term));

  function select(repo, element) {
    element.closest("[popover]").hidePopover();
    trigger.current.focus();
    if (repo !== current) choose(repo);
  }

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
        {current ? (
          <>
            <span className="repo-select-full">{current}</span>
            <span className="repo-select-short" aria-hidden="true">
              {current.split("/").at(-1)}
            </span>
          </>
        ) : (
          "リポジトリを選択"
        )}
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
          if (event.newState !== "open") {
            setQuery("");
            return;
          }
          const rect = trigger.current.getBoundingClientRect();
          const style = event.currentTarget.style;
          style.setProperty("--repo-menu-left", `${Math.round(rect.left)}px`);
          style.setProperty(
            "--repo-menu-top",
            `${Math.round(rect.bottom + 6)}px`,
          );
        }}
        onToggle={(event) => {
          if (event.newState === "open")
            searchInput.current.focus({ preventScroll: true });
        }}
        onKeyDown={
          current
            ? undefined
            : (event) => navigateHeaderMenu(event, event.currentTarget)
        }
      >
        <h2>リポジトリ</h2>
        <form
          className="header-search-input repo-picker-search"
          onSubmit={(event) => {
            event.preventDefault();
            if (term && !disabled && matches.length)
              select(matches[0].repo, event.currentTarget);
          }}
        >
          <SearchIcon size={15} aria-hidden="true" />
          <input
            ref={searchInput}
            role="searchbox"
            inputMode="search"
            aria-label="リポジトリを絞り込む"
            placeholder="リポジトリを絞り込む"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </form>
        <div className="status-options">
          {matches.map(({ repo }) => (
            <button
              key={repo}
              type="button"
              disabled={disabled}
              aria-current={repo === current}
              onClick={(event) => select(repo, event.currentTarget)}
            >
              <CheckIcon size={16} aria-hidden="true" />
              <span>{repo}</span>
            </button>
          ))}
        </div>
        {!matches.length && (
          <p role="status">一致するリポジトリがありません。</p>
        )}
      </div>
    </div>
  );
}

export function Workspace() {
  const requested = useSyncExternalStore(subscribeRoute, requestedRepo);
  const [repos, setRepos] = useState(null),
    [editing, setEditing] = useState(false),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false),
    [writing, setWriting] = useState(false);
  const [registration, setRegistration] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [verifiedRepo, setVerifiedRepo] = useState();
  const [routeError, setRouteError] = useState("");
  const session = repos !== null;
  const checkingRoute = session && verifiedRepo !== requested && !routeError;
  const selected =
    verifiedRepo === requested && repos?.find((row) => row.repo === requested);
  useEffect(() => {
    if (verifiedRepo !== requested) return;
    const canonical = requested
      ? repos?.find((row) => row.repo.toLowerCase() === requested.toLowerCase())
          ?.repo
      : repos?.[0]?.repo;
    if (canonical && canonical !== requested) choose(canonical, true);
  }, [repos, requested, verifiedRepo]);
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
  const listRevision = useRef(0);
  const refresh = useCallback(async () => {
    const revision = ++listRevision.current;
    const target = requestedRepo();
    setVerifiedRepo(undefined);
    setRouteError("");
    try {
      const response = await atlasRequest("/api/repos");
      if (
        response.status === 401 &&
        response.headers.get("X-Atlas-Auth") === "required"
      )
        return;
      const { repos: list, error } = await response.json();
      if (!response.ok) throw Error(error || "接続できませんでした");
      if (revision === listRevision.current && target === requestedRepo()) {
        setRepos(list);
        setVerifiedRepo(target);
      }
    } catch (error) {
      if (revision === listRevision.current && target === requestedRepo())
        setRouteError(error.message);
    }
  }, []);
  useEffect(() => {
    return subscribeRoute(() => {
      void refresh();
    });
  }, [refresh]);
  useEffect(() => {
    const initialize =
      location.pathname === "/callback"
        ? async () => {
            await completeLogin();
            await refresh();
          }
        : refresh;
    void run(initialize).finally(() => setLoading(false));
    const update = () => setWriting(pendingWrites > 0);
    window.addEventListener("atlas-writing", update);
    return () => window.removeEventListener("atlas-writing", update);
  }, [refresh]);
  function logout() {
    return run(async () => {
      await api("/api/auth/logout", "POST");
      clearRepositoryCache();
      location.reload();
    });
  }
  async function add(repo) {
    const data = await api("/api/repos", "POST", { repo });
    choose(data.repo);
    setRegistering(false);
    setEditing(false);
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
        openRegistration: () => setRegistration(true),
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
          <button onClick={() => setRegistration(true)}>
            Skill・Hook の登録・解除
          </button>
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
      {routeError && (
        <p role="alert">
          {routeError} <button onClick={refresh}>再試行</button>
        </p>
      )}
      {(loading || checkingRoute) && <p role="status">接続を確認しています…</p>}
      {!session && !loading && (
        <section className="atlas-panel">
          <h1>GitHub に接続</h1>
          <button disabled={busy} onClick={() => run(login)}>
            GitHub でログイン
          </button>
        </section>
      )}
      {session && (editing || (!checkingRoute && !selected)) && (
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
          <button
            type="button"
            aria-haspopup="dialog"
            disabled={busy || writing}
            onClick={() => setRegistering(true)}
          >
            リポジトリを登録
          </button>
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
                      await refresh();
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
                      clearRepositoryCache(r.repo);
                      clearRepositoryStorage(r.repo);
                      listRevision.current++;
                      setRepos((list) =>
                        list.filter((row) => row.repo !== r.repo),
                      );
                      if (requestedRepo() === r.repo) choose(null, true);
                      else await refresh();
                    });
                }}
              >
                登録解除
              </button>
            </div>
          ))}
          {selected && (
            <button onClick={() => setRegistration(true)}>
              Skill・Hook の登録・解除
            </button>
          )}
          <button type="button" disabled={busy || writing} onClick={logout}>
            ログアウト
          </button>
        </section>
      )}
      {registration && (
        <RegistrationDialog close={() => setRegistration(false)} />
      )}
      {registering && (
        <RepositoryRegistration add={add} close={() => setRegistering(false)} />
      )}
      {selected && (
        <App
          key={[
            selected.repo,
            selected.registration_id,
            Boolean(selected.writable),
          ].join(":")}
          registrationId={selected.registration_id}
          repo={selected.repo}
          repoSelect={repoSelect}
          repoManage={repoManage}
        />
      )}
    </div>
  );
}
