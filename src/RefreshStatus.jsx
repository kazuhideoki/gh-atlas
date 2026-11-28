import React from "react";
import { SyncIcon } from "@primer/octicons-react";

export function refreshInfo(state, sending, error) {
  const snapshot = state.snapshot;
  const busy = sending || state.working;
  const failure = error || state.error;
  const incomplete =
    snapshot?.relationsPending || snapshot?.problems?.length > 0;
  const message = busy
    ? sending
      ? "更新を開始しています…"
      : snapshot?.relationsPending
        ? "更新中：一覧は反映済み・依存関係を取得しています…"
        : `更新中：${state.progress || "GitHubの情報を取得しています…"}`
    : failure
      ? `更新失敗：${failure}`
      : incomplete
        ? "一部未確認：依存関係の取得が完了していません。"
        : snapshot
          ? "更新完了"
          : "未取得";
  return { busy, failure, incomplete, message };
}

export default function RefreshStatus({
  state,
  busy,
  failure,
  incomplete,
  message,
  wait,
  refresh,
  disabled,
}) {
  const snapshot = state.snapshot;
  return (
    <div className="status-refresh">
      <button
        type="button"
        className="status-action"
        onClick={refresh}
        disabled={disabled}
      >
        <SyncIcon size={16} aria-hidden="true" />
        {busy
          ? "更新中…"
          : wait > 0
            ? `再更新まであと${wait}秒`
            : failure || incomplete
              ? "再試行"
              : "更新"}
      </button>
      {(busy || failure || incomplete || !snapshot) && (
        <p className={failure || incomplete ? "refresh-warning" : "muted"}>
          {message}
        </p>
      )}
      {!snapshot?.demo && snapshot?.fetchedAt && (
        <p className="muted">
          {snapshot.relationsPending || failure || busy
            ? "前回の取得完了"
            : "取得日時"}
          ：
          {new Date(snapshot.fetchedAt).toLocaleString("ja-JP", {
            timeZone: "Asia/Tokyo",
          })}{" "}
          JST
        </p>
      )}
    </div>
  );
}
