// @ts-check
import { useState, useEffect, useRef } from "react";
import { repoFetch } from "./atlas-api.js";
import {
  readRepositoryCache,
  writeRepositoryCache,
} from "./repository-cache.js";
import { createSnapshotPoller } from "../lib/snapshot-poll.mjs";
/** @typedef {import("./snapshot-types").Snapshot} Snapshot */
/** @typedef {import("./snapshot-types").SnapshotState} SnapshotState */
/**
 * @param {string} repo
 * @param {import("react").RefObject<unknown>} dependencyDrag
 * @param {import("react").RefObject<boolean>} dependencyPending
 * @param {import("react").Dispatch<import("react").SetStateAction<string>>} setNotice
 */
export function useSnapshotSync(
  repo,
  dependencyDrag,
  dependencyPending,
  setNotice,
) {
  const [state, setState] = useState(
    () =>
      /** @type {SnapshotState} */ ({
        snapshot: readRepositoryCache(repo, "snapshot"),
        working: true,
        error: "",
      }),
  );
  const [refreshSending, setRefreshSending] = useState(false);
  const refreshPending = useRef(false);
  const [refreshError, setRefreshError] = useState(
    /** @type {{at: number, message: string} | null} */ (null),
  );
  const pollSnapshot = useRef(() => {});
  const snapshotRevision = useRef(0);
  /** @param {Snapshot | null} snapshot */
  function applyActionSnapshot(snapshot) {
    if (snapshot) {
      snapshotRevision.current++;
      writeRepositoryCache(repo, "snapshot", snapshot);
      setState((state) => ({ ...state, snapshot }));
    }
    pollSnapshot.current();
  }
  useEffect(() => {
    let alive = true;
    let waitForRefresh = false;
    async function poll({ resume = false } = {}) {
      try {
        const revision = snapshotRevision.current;
        const r = await repoFetch(
          waitForRefresh ? "/api/snapshot?wait=1" : "/api/snapshot",
        );
        if (!r.ok) throw Error();
        /** @type {SnapshotState} */
        const s = await r.json();
        if (revision !== snapshotRevision.current) return 500;
        if (alive) {
          writeRepositoryCache(repo, "snapshot", s.snapshot);
          setState(s);
          setRefreshError((error) =>
            s.working ||
            (error && Date.parse(s.snapshot?.fetchedAt ?? "") >= error.at)
              ? null
              : error,
          );
          setNotice((previous) =>
            previous.startsWith("サーバーに接続できません") ? "" : previous,
          );
        }
        if (
          alive &&
          s.hosted &&
          !s.working &&
          !s.closing &&
          !dependencyDrag.current &&
          !dependencyPending.current &&
          (resume
            ? (s.resumeRefreshAfterMs ?? s.autoRefreshAfterMs) === 0
            : s.autoRefreshAfterMs === 0) &&
          document.visibilityState === "visible"
        ) {
          // The shared server lease deduplicates requests from tabs/devices.
          await repoFetch(
            `/api/refresh?automatic=1${resume ? "&resume=1" : ""}`,
            {
              method: "POST",
              headers: { "X-Task-Map": "refresh" },
            },
          );
          return 500;
        }
        waitForRefresh = s.waitForRefresh === true;
        return waitForRefresh ? 1 : s.pollAfterMs || 1500;
      } catch {
        if (alive)
          setNotice(
            "サーバーに接続できません。接続先とログイン状態を確認してください。",
          );
      }
      return 5000;
    }
    const poller = createSnapshotPoller(poll);
    pollSnapshot.current = poller.request;
    const resume = () => {
      if (document.visibilityState === "visible")
        poller.request({ resume: true });
    };
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    document.addEventListener("visibilitychange", resume);
    poller.request({ resume: true });
    return () => {
      alive = false;
      pollSnapshot.current = () => {};
      poller.stop();
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [repo, dependencyDrag, dependencyPending, setNotice]);
  async function refresh() {
    if (
      refreshPending.current ||
      state.working ||
      state.closing ||
      (state.hosted && (state.refreshAvailableAt ?? 0) > Date.now())
    )
      return;
    refreshPending.current = true;
    setRefreshSending(true);
    setRefreshError(null);
    try {
      const r = await repoFetch("/api/refresh", {
        method: "POST",
        headers: { "X-Task-Map": "refresh" },
      });
      if (r.status === 409) {
        // 自動更新や別タブとの競合は現在の状態・待ち時間で案内する。
        pollSnapshot.current();
        return;
      }
      if (!r.ok) {
        const result = await r.json();
        throw Error(result.error || "更新を開始できませんでした。");
      }
      setState((s) => ({ ...s, working: true }));
      pollSnapshot.current();
      setNotice("");
    } catch (e) {
      setRefreshError({
        message:
          (e instanceof Error && e.message) || "更新を開始できませんでした。",
        at: Date.now(),
      });
    } finally {
      refreshPending.current = false;
      setRefreshSending(false);
    }
  }

  return { state, refresh, refreshSending, refreshError, applyActionSnapshot };
}
