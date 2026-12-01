import { useRepositoryApi } from "./RepositoryApi.js";
import { useRef, useState } from "react";
import { PencilIcon } from "@primer/octicons-react";
import { ISSUE_TITLE_LIMIT, validIssueTitle } from "../lib/issue-title.mjs";

export default function IssueTitle({
  issue,
  triggerRef,
  disabled,
  onBusyChange,
  onRenamed,
  onDismiss,
}) {
  const { repoFetch } = useRepositoryApi();
  const dialog = useRef(null);
  const field = useRef(null);
  const submitting = useRef(false);
  const [expectedTitle, setExpectedTitle] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = draft.trim();
  const canSave = validIssueTitle(title) && title !== expectedTitle;

  function open() {
    setExpectedTitle(issue.title);
    setDraft(issue.title);
    setError("");
    dialog.current.showModal();
    field.current.focus();
    requestAnimationFrame(() => {
      if (dialog.current?.open) field.current.select();
    });
  }

  async function submit(event) {
    event.preventDefault();
    if (submitting.current || !canSave) return;
    submitting.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      const response = await repoFetch(`/api/issues/${issue.number}/title`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Task-Map": "title" },
        body: JSON.stringify({ title, expectedTitle }),
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || "タイトルを保存できませんでした。");
        return;
      }
      onRenamed(result);
      dialog.current.close();
    } catch {
      setError(
        "保存結果を確認できませんでした。接続を確認して再試行してください。",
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
        ref={triggerRef}
        aria-keyshortcuts="E"
        disabled={disabled}
        onClick={open}
      >
        <PencilIcon /> タイトルを編集 <kbd aria-hidden="true">E</kbd>
      </button>
      <dialog
        ref={dialog}
        className="keyboard-dialog issue-title-dialog"
        aria-labelledby="issue-title-heading"
        onCancel={(event) => {
          if (submitting.current) event.preventDefault();
        }}
        onClose={onDismiss}
      >
        <div className="dialog-heading">
          <h2 id="issue-title-heading">#{issue.number} のタイトルを編集</h2>
          <button
            type="button"
            disabled={busy}
            onClick={() => dialog.current.close()}
          >
            キャンセル <kbd>Esc</kbd>
          </button>
        </div>
        <form onSubmit={submit}>
          <label htmlFor="issue-title-input">タイトル</label>
          <input
            id="issue-title-input"
            ref={field}
            maxLength={ISSUE_TITLE_LIMIT}
            readOnly={busy}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
          />
          {error && <p role="alert">{error}</p>}
          <button className="primary" type="submit" disabled={busy || !canSave}>
            {busy ? "保存中…" : "保存"}
          </button>
        </form>
      </dialog>
    </>
  );
}
