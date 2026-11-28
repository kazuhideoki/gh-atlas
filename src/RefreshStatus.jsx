import React, { useState } from "react";
import { SyncIcon } from "@primer/octicons-react";

export default function RefreshStatus({
  title,
  state,
  sending,
  error,
  wait,
  refresh,
  disabled,
}) {
  const [expanded, setExpanded] = useState(false);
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
        ? "一部未確認：依存関係の取得が完了していません。取得情報を確認してください。"
        : snapshot
          ? "更新完了"
          : "未取得";
  const compactMessage = busy
    ? "更新中…"
    : failure
      ? "更新失敗"
      : incomplete
        ? "一部未確認"
        : snapshot
          ? "更新完了"
          : "未取得";
  return (
    <div
      className={`refresh-status ${failure || incomplete ? "refresh-status-warning" : ""}`}
    >
      <button
        className="refresh-summary"
        aria-expanded={expanded}
        aria-controls="refresh-details"
        onClick={() => setExpanded(!expanded)}
      >
        <span className="refresh-title">{title}</span>
        <span role="status" aria-live="polite" aria-atomic="true">
          {busy && (
            <span className="refresh-spinner">
              <SyncIcon size={14} />
            </span>
          )}
          {compactMessage}{" "}
          <span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
        </span>
      </button>
      <div
        id="refresh-details"
        className={`refresh-details ${expanded ? "is-expanded" : ""}`}
      >
        <span role="status" aria-live="polite" aria-atomic="true">
          {busy && (
            <span className="refresh-spinner">
              <SyncIcon size={16} />
            </span>
          )}
          {message}
        </span>
        {!snapshot?.demo && snapshot?.fetchedAt && (
          <span className="refresh-time">
            {snapshot.relationsPending || failure || busy
              ? "前回の取得完了"
              : incomplete
                ? "取得日時"
                : "取得完了"}
            ：
            {new Date(snapshot.fetchedAt).toLocaleString("ja-JP", {
              timeZone: "Asia/Tokyo",
            })}{" "}
            JST
          </span>
        )}
        <button onClick={refresh} disabled={disabled}>
          {busy
            ? "更新中…"
            : wait > 0
              ? `再更新まであと${wait}秒`
              : failure || incomplete
                ? "再試行"
                : "更新"}
        </button>
      </div>
    </div>
  );
}
