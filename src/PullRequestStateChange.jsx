import {repoFetch} from "./atlas-api.js";
import React, { useEffect, useRef, useState } from "react";
import { closeBlockReason } from "../lib/pr-close.mjs";
import { draftBlockReason } from "../lib/pr-draft.mjs";
import { prActionShortcut } from "../lib/pr-shortcuts.mjs";

export default function PullRequestStateChange({
  action = "draft",
  pr,
  permissions,
  triggerRef,
  disabled,
  onChanged,
  onBusyChange,
  onRefresh,
}) {
  const closing = action === "close";
  const blockReason = closing ? closeBlockReason : draftBlockReason;
  const dialog = useRef(null),
    form = useRef(null),
    pending = useRef(false);
  const [confirmation, setConfirmation] = useState(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [uncertain, setUncertain] = useState(false);
  function setPending(value) {
    pending.current = value;
    setBusy(value);
    onBusyChange(value);
  }
  async function prepare() {
    if (pending.current) return;
    setPending(true);
    setError("");
    setUncertain(false);
    try {
      const response = await repoFetch(`/api/pulls/${pr.number}`);
      const current = await response.json();
      if (!response.ok)
        throw Error(current.error || "PR情報を取得できません。");
      const reason = blockReason(current.pr, current.permissions);
      if (reason) throw Error(reason);
      setConfirmation({ ...current, draft: current.pr.status === "open" });
    } catch (e) {
      setError(e.message);
    } finally {
      setPending(false);
    }
  }
  useEffect(() => {
    if (confirmation) dialog.current?.showModal();
  }, [confirmation]);
  function close() {
    if (!pending.current) {
      dialog.current?.close();
      setConfirmation(null);
      triggerRef.current?.focus();
    }
  }
  async function submit(event) {
    event.preventDefault();
    if (!confirmation || pending.current || uncertain) return;
    setPending(true);
    setError("");
    try {
      const response = await repoFetch(
        `/api/pulls/${confirmation.pr.number}/${action}`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Task-Map": action,
          },
          body: JSON.stringify({
            ...(closing ? {} : { draft: confirmation.draft }),
            expectedStatus: confirmation.pr.status,
            headSha: confirmation.pr.headSha,
          }),
        },
      );
      const result = await response.json();
      if (!response.ok)
        throw Error(result.error || "状態を変更できませんでした。");
      dialog.current?.close();
      setConfirmation(null);
      onChanged(result);
      requestAnimationFrame(() => triggerRef.current?.focus());
    } catch (e) {
      setError(
        e.message ||
          "状態変更の結果を確認できません。最新情報を再取得してください。",
      );
      setUncertain(true);
    } finally {
      setPending(false);
    }
  }
  if (!["draft", "open"].includes(pr.status)) return null;
  const target = pr.status === "draft" ? "Open" : "Draft";
  return (
    <>
      <button
        ref={triggerRef}
        onClick={prepare}
        disabled={disabled || busy || Boolean(blockReason(pr, permissions))}
        aria-keyshortcuts={closing ? "C" : "D"}
        className={closing ? "issue-close-button" : undefined}
        title={blockReason(pr, permissions) || undefined}
      >
        {busy && !confirmation
          ? "確認中…"
          : closing
            ? "Close"
            : `${target}に切り替え`}{" "}
        <kbd>{closing ? "C" : "D"}</kbd>
      </button>
      {error && !confirmation && (
        <p className="pr-error" role="alert">
          {error}
        </p>
      )}
      {confirmation && (
        <dialog
          ref={dialog}
          className="keyboard-dialog pr-draft-dialog"
          aria-labelledby={`pr-${action}-title`}
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
          onKeyDown={(e) => {
            if (
              prActionShortcut(e, {
                inDialog: true,
                editing: Boolean(
                  e.target.closest(
                    "input, textarea, select, [contenteditable]:not([contenteditable='false'])",
                  ),
                ),
              }) !== "confirm"
            )
              return;
            e.preventDefault();
            e.stopPropagation();
            if (!busy && !uncertain) form.current?.requestSubmit();
          }}
        >
          <div className="dialog-heading">
            <h2 id={`pr-${action}-title`}>
              {closing
                ? "PRのCloseを確認"
                : `PRを${confirmation.draft ? "Draft" : "Open"}に切り替え`}
            </h2>
            <button disabled={busy} onClick={close}>
              閉じる <kbd>Esc</kbd>
            </button>
          </div>
          <form ref={form} onSubmit={submit}>
            <h3>
              #{confirmation.pr.number} {confirmation.pr.title}
            </h3>
            <p>
              {closing
                ? `${confirmation.pr.status === "draft" ? "Draft" : "Open"} → Closed`
                : confirmation.pr.status === "draft"
                  ? "Draft → Open（レビュー可能）"
                  : "Open → Draft（作業中）"}
            </p>
            <p className="muted">
              確認したコミット{" "}
              <code>{confirmation.pr.headSha.slice(0, 12)}</code>
            </p>
            {closing && (
              <p>
                このPRをマージせずに閉じます。関連Issueやブランチは変更しません。
              </p>
            )}
            {!closing && !confirmation.draft && (
              <p className="muted">
                レビュー可能な状態にします。GitHubからレビュアーへ通知される場合があります。
              </p>
            )}
            {error && (
              <p className="pr-error" role="alert">
                {error}{" "}
                <a href={confirmation.pr.url} target="_blank" rel="noreferrer">
                  GitHubで確認
                </a>
              </p>
            )}
            {uncertain && (
              <button
                type="button"
                onClick={() => {
                  close();
                  onRefresh();
                }}
              >
                閉じて最新情報を再取得
              </button>
            )}
            <button
              type="submit"
              className={closing ? "issue-close-button" : "primary"}
              disabled={busy || uncertain}
              aria-keyshortcuts="Meta+Enter Control+Enter"
            >
              {busy
                ? closing
                  ? "Close中…"
                  : "切り替え中…"
                : closing
                  ? "確認したPRをClose"
                  : `${confirmation.draft ? "Draft" : "Open"}に切り替える`}{" "}
              <kbd>⌘↵ / Ctrl↵</kbd>
            </button>
          </form>
        </dialog>
      )}
    </>
  );
}
