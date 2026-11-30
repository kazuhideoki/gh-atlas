import { startedSwitch } from "../lib/issue-status.mjs";
import { repoFetch } from "./atlas-api.js";
import { useRef, useState } from "react";

export default function IssueStarted({
  issue,
  triggerRef,
  disabled,
  onBusyChange,
  onChanged,
}) {
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const labelSwitch = startedSwitch(issue);
  async function change() {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      const response = await repoFetch(`/api/issues/${issue.number}/started`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Task-Map": "started",
        },
        body: JSON.stringify({ started: !labelSwitch.checked }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "変更できませんでした。");
      onChanged(result);
    } catch (error) {
      setError(
        error.message || "結果を確認できませんでした。再取得してください。",
      );
    } finally {
      sending.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="issue-started-switch"
        role="switch"
        aria-label="着手ラベル"
        aria-keyshortcuts="S"
        aria-checked={labelSwitch.checked}
        aria-busy={busy}
        disabled={disabled || busy || labelSwitch.disabled}
        onClick={change}
      >
        <span className="issue-started-track" aria-hidden="true">
          <span />
        </span>
        <span>着手ラベル</span>
        <span className="issue-started-value" aria-hidden="true">
          {busy ? "変更中…" : labelSwitch.checked ? "オン" : "オフ"}
        </span>
        <kbd aria-hidden="true">S</kbd>
      </button>
      {labelSwitch.githubStarted && <span>GitHub ステータスで進行中</span>}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
