import { prActionShortcut } from "../lib/pr-shortcuts.mjs";
import { ciText, reviewText, GitHubLink } from "./PullRequestIndicators.jsx";
import { mergeMethods } from "../lib/pull-requests.mjs";
export function MergeDialog({
  dialog,
  submitting,
  uncertain,
  mergeForm,
  closeMerge,
  merging,
  submitMerge,
  confirmation,
  method,
  methodEditing,
  setMethodEditing,
  setMethod,
  mergeError,
  readDetail,
  selected,
  refresh,
}) {
  return (
    <dialog
      className="keyboard-dialog pr-merge-dialog"
      ref={dialog}
      aria-labelledby="pr-merge-title"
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
        if (!submitting.current && !uncertain)
          mergeForm.current?.requestSubmit();
      }}
      onCancel={(e) => {
        e.preventDefault();
        closeMerge();
      }}
    >
      <div className="dialog-heading">
        <h2 id="pr-merge-title">PRのマージを確認</h2>
        <button disabled={merging} onClick={closeMerge}>
          閉じる <kbd>Esc</kbd>
        </button>
      </div>
      <form ref={mergeForm} onSubmit={submitMerge}>
        <h3>
          #{confirmation.pr.number} {confirmation.pr.title}
        </h3>
        <p>
          {confirmation.pr.headRef} → <strong>{confirmation.pr.baseRef}</strong>
        </p>
        <p className="muted">
          確認したコミット <code>{confirmation.pr.headSha.slice(0, 12)}</code>
        </p>
        <p>
          CI: {ciText[confirmation.pr.ci] || "未確認"} ·{" "}
          {reviewText[confirmation.pr.reviewDecision] || "必須レビューなし"} ·
          未解決スレッド {confirmation.pr.unresolved}件
        </p>
        {confirmation.pr.unresolved > 0 && (
          <p className="pr-error">
            未解決の指摘があります。内容を確認して判断してください。
          </p>
        )}
        <div className="pr-merge-method-summary">
          <span>
            マージ方法: <strong>{mergeMethods[method]}</strong>
          </span>
          {confirmation.permissions.methods.length > 1 && (
            <button
              type="button"
              className="text-button"
              aria-expanded={methodEditing}
              aria-controls="pr-merge-method-options"
              disabled={merging || uncertain}
              onClick={() => setMethodEditing((editing) => !editing)}
            >
              {methodEditing ? "選択欄を閉じる" : "変更"}
            </button>
          )}
        </div>
        {methodEditing && (
          <div id="pr-merge-method-options" className="pr-merge-method-options">
            <label htmlFor="pr-merge-method">マージ方法を変更</label>
            <select
              autoFocus
              id="pr-merge-method"
              value={method}
              disabled={merging || uncertain}
              onChange={(e) => setMethod(e.target.value)}
            >
              {confirmation.permissions.methods.map((m) => (
                <option key={m} value={m}>
                  {mergeMethods[m]}
                </option>
              ))}
            </select>
          </div>
        )}
        <p className="muted">
          コミットとGitHubの条件を再確認してマージします。
        </p>
        {mergeError && (
          <p className="pr-error" role="alert">
            {mergeError}{" "}
            <GitHubLink url={confirmation.pr.url}>GitHubで確認</GitHubLink>
          </p>
        )}
        {uncertain && (
          <button
            type="button"
            onClick={async () => {
              closeMerge();
              await readDetail(selected);
              await refresh();
            }}
          >
            閉じて最新情報を再取得
          </button>
        )}
        <button
          type="submit"
          className="primary"
          disabled={merging || uncertain}
          aria-keyshortcuts="Meta+Enter Control+Enter"
        >
          {merging ? "マージ中…" : "確認したPRをマージ"} <kbd>⌘↵ / Ctrl↵</kbd>
        </button>
      </form>
    </dialog>
  );
}
