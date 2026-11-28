import {repoFetch} from "./atlas-api.js";
import React, { useRef, useState } from "react";
import { IssueClosedIcon } from "@primer/octicons-react";

export default function IssueClose({
  issue,
  triggerRef,
  disabled,
  onClosed,
  onBusyChange,
}) {
  const dialog = useRef(null);
  const form = useRef(null);
  const submitting = useRef(false);
  const trigger = triggerRef;
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || busy || uncertain) return;
    submitting.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    let responseReceived = false;
    try {
      const response = await repoFetch(`/api/issues/${issue.number}/close`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Task-Map": "close" },
        body: JSON.stringify({ comment }),
      });
      const result = await response.json();
      responseReceived = true;
      if (!response.ok) {
        if (response.status >= 500) setUncertain(true);
        throw new Error(result.error || "Closeできませんでした。");
      }
      dialog.current.close();
      onClosed(result);
    } catch (e) {
      setUncertain(true);
      setError(
        responseReceived && e.message
          ? e.message
          : "送信結果を確認できませんでした。GitHubで状態とコメントを確認してください。",
      );
    } finally {
      submitting.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }

  return (
    <>
      <button
        ref={trigger}
        className="issue-close-button"
        aria-keyshortcuts="Meta+Backspace"
        disabled={disabled}
        onClick={() => dialog.current.showModal()}
      >
        <IssueClosedIcon /> Issueを閉じる <kbd>⌘⌫</kbd>
      </button>
      <dialog
        ref={dialog}
        className="keyboard-dialog issue-close-dialog"
        aria-labelledby="issue-close-title"
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        onClose={() => trigger.current?.focus()}
        onKeyDown={(event) => {
          if (
            event.key !== "Enter" ||
            !event.metaKey ||
            event.ctrlKey ||
            event.altKey ||
            event.shiftKey ||
            event.isComposing ||
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return;
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat || busy || uncertain) return;
          form.current?.requestSubmit();
        }}
      >
        <div className="dialog-heading">
          <h2 id="issue-close-title">IssueをClose</h2>
          <button
            type="button"
            disabled={busy}
            onClick={() => dialog.current.close()}
          >
            閉じる <kbd>Esc</kbd>
          </button>
        </div>
        <p>
          #{issue.number} {issue.title}
        </p>
        <form ref={form} onSubmit={submit}>
          <label htmlFor="issue-close-comment">コメント（任意）</label>
          <textarea
            id="issue-close-comment"
            rows={6}
            maxLength={60000}
            value={comment}
            disabled={busy || uncertain}
            onChange={(event) => setComment(event.target.value)}
            placeholder="完了内容などを記入"
          />
          <p className="muted">
            コメントを投稿してから、IssueをCompletedとしてCloseします。
          </p>
          {error && (
            <p role="alert">
              {error}{" "}
              <a href={issue.url} target="_blank" rel="noreferrer">
                GitHubで確認
              </a>
            </p>
          )}
          {uncertain && (
            <button
              type="button"
              onClick={() => {
                setComment("");
                setError("");
                setUncertain(false);
              }}
            >
              GitHubを確認して再入力
            </button>
          )}
          <button
            className="issue-close-button"
            type="submit"
            aria-keyshortcuts="Meta+Enter"
            disabled={busy || uncertain}
          >
            {busy
              ? "処理中…"
              : comment.trim()
                ? "コメントしてClose"
                : "IssueをClose"}{" "}
            <kbd>⌘↵</kbd>
          </button>
        </form>
      </dialog>
    </>
  );
}
