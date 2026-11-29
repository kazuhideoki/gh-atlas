import { SyncIcon } from "@primer/octicons-react";
import { useEffect, useState } from "react";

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

function RefreshButton({
  availableAt,
  busy,
  failure,
  incomplete,
  refresh,
  closing,
}) {
  const remaining = () =>
    Math.max(0, Math.ceil((availableAt - Date.now()) / 1000));
  const [wait, setWait] = useState(remaining);
  useEffect(() => {
    let timer;
    function tick() {
      const ms = availableAt - Date.now();
      setWait(Math.max(0, Math.ceil(ms / 1000)));
      if (ms > 0) timer = setTimeout(tick, ms % 1000 || 1000);
    }
    if (availableAt) tick();
    return () => clearTimeout(timer);
  }, [availableAt]);
  return (
    <button
      type="button"
      className="status-action"
      onClick={refresh}
      disabled={busy || closing || wait > 0}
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
  );
}

export default function RefreshStatus({
  state,
  busy,
  failure,
  incomplete,
  message,
  refresh,
}) {
  const snapshot = state.snapshot;
  const availableAt = state.hosted ? state.refreshAvailableAt || 0 : 0;
  return (
    <div className="status-refresh">
      <RefreshButton
        key={availableAt}
        availableAt={availableAt}
        busy={busy}
        failure={failure}
        incomplete={incomplete}
        refresh={refresh}
        closing={state.closing}
      />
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
