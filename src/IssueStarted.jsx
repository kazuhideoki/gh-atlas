import {repoFetch} from "./atlas-api.js";
import React, { useRef, useState } from "react";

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
        body: JSON.stringify({ started: issue.status !== "started" }),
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
        aria-label="着手済み"
        aria-keyshortcuts="S"
        aria-checked={issue.status === "started"}
        aria-busy={busy}
        disabled={disabled || busy}
        onClick={change}
      >
        <span className="issue-started-track" aria-hidden="true">
          <span />
        </span>
        <span>着手済み</span>
        <span className="issue-started-value" aria-hidden="true">
          {busy ? "変更中…" : issue.status === "started" ? "オン" : "オフ"}
        </span>
        <kbd aria-hidden="true">S</kbd>
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
