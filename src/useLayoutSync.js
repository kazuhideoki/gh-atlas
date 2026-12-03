import { useRepositoryApi } from "./RepositoryApi.js";
import { useEffect, useRef, useState } from "react";
import { createLayoutSync } from "../lib/layout-sync.mjs";
import { cleanPositions } from "../lib/layout.mjs";
export function useLayoutSync(
  storageScope,
  registrationId,
  loaded,
  view,
  setView,
  showSuccess,
) {
  const { repoFetch } = useRepositoryApi();
  const [message, setMessage] = useState("");
  const current = useRef(view);
  current.current = view;
  const sync = useRef(null);
  useEffect(() => {
    if (!loaded || !storageScope) return;
    const key = `task-map:layout-pending:${storageScope}`;
    const controller = createLayoutSync({
      initial: () => cleanPositions(current.current.positions),
      readDraft: () => {
        try {
          const value = JSON.parse(localStorage.getItem(key));
          return value ? cleanPositions(value) : null;
        } catch {
          return null;
        }
      },
      writeDraft: (value) => {
        try {
          if (value) localStorage.setItem(key, JSON.stringify(value));
          else localStorage.removeItem(key);
        } catch {
          setMessage("配置の端末内バックアップを保存できません。");
        }
      },
      request: async (method, positions) => {
        const response = await repoFetch("/api/layout", {
          method,
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
          headers: {
            "Content-Type": "application/json",
            "X-Atlas-Registration": registrationId,
            "X-Task-Map": "layout",
          },
          ...(method !== "GET" ? { body: JSON.stringify({ positions }) } : {}),
        });
        if ([404, 409].includes(response.status))
          throw Object.assign(new Error(), { staleRegistration: true });
        if (!response.ok) throw new Error("Layout sync failed");
        const result = await response.json();
        return {
          positions:
            result.positions === null ? null : cleanPositions(result.positions),
        };
      },
      apply: (positions) =>
        setView((v) => {
          const entries = Object.entries(positions);
          return entries.length === Object.keys(v.positions).length &&
            entries.every(
              ([id, { x, y }]) =>
                v.positions[id]?.x === x && v.positions[id]?.y === y,
            )
            ? v
            : { ...v, positions };
        }),
      status: (text, result) => {
        setMessage(result?.success ? "" : text);
        if (result?.saved) showSuccess(text);
      },
    });
    sync.current = controller;
    const refresh = () => {
      if (!document.hidden) void controller.refresh();
    };
    refresh();
    const timer = setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.stop();
      sync.current = null;
      clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [repoFetch, storageScope, registrationId, loaded, setView, showSuccess]);
  return {
    message,
    retry: () => sync.current?.refresh(),
    dragStart: () => sync.current?.dragStart(),
    save: (positions) => sync.current?.save(positions),
  };
}
