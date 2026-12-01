import { openStatusCategories } from "../lib/issue-status.mjs";
import { useRepositoryApi } from "./RepositoryApi.js";
import { useRef, useState } from "react";

export default function IssueStatusPicker({
  issue,
  triggerRef,
  disabled,
  onBusyChange,
  onChanged,
}) {
  const { repoFetch } = useRepositoryApi();
  const sending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = issue.githubStatus?.name ?? "";
  async function change(status) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      const response = await repoFetch(`/api/issues/${issue.number}/status`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Task-Map": "status",
        },
        body: JSON.stringify({ status }),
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
      <div className="issue-status-picker">
        <select
          ref={triggerRef}
          aria-label="Issue ステータス"
          aria-keyshortcuts="S"
          value={current}
          disabled={disabled || busy}
          onChange={(event) => change(event.target.value)}
        >
          {!Object.hasOwn(openStatusCategories, current) && (
            <option value={current} disabled>
              {current || (issue.githubStatusKnown ? "未設定" : "取得不可")}
            </option>
          )}
          {Object.keys(openStatusCategories).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <kbd aria-hidden="true">S</kbd>
      </div>
      {error && (
        <span className="issue-status-note" role="alert">
          {error}
        </span>
      )}
    </>
  );
}
