import { useState } from "react";
import { dependencyReason, maxReasonLength } from "../lib/dependency-notes.mjs";

export default function DependencyReason({ pair, issues, onSave, busy }) {
  const source = issues.get(pair.source);
  const target = issues.get(pair.target);
  const [draft, setDraft] = useState(null);
  const [expectedReason, setExpectedReason] = useState(null);
  const [error, setError] = useState("");
  if (!source || !target) return null;
  const reason = dependencyReason(pair, issues);
  const editable = onSave && !source.boundary && !target.boundary;
  return (
    <div className="dependency-reason">
      <strong>依存理由</strong>
      {source.dependencyNotesError && (
        <p role="alert">{source.dependencyNotesError}</p>
      )}
      {draft === null ? (
        <>
          <p>{reason || "未記入"}</p>
          {editable && (
            <button
              disabled={busy || Boolean(source.dependencyNotesError)}
              onClick={() => {
                setDraft(reason);
                setExpectedReason(reason || null);
                setError("");
              }}
            >
              {reason ? "依存理由を編集" : "依存理由を追加"}
            </button>
          )}
        </>
      ) : (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            setError("");
            const saved = await onSave({
              action: "note",
              source: pair.source,
              target: pair.target,
              reason: draft,
              expectedReason,
            });
            if (saved) setDraft(null);
            else
              setError(
                "保存できませんでした。入力内容は保持しています。更新状況と通知を確認してください。",
              );
          }}
        >
          <label>
            依存理由（500文字以内）
            <textarea
              rows={5}
              autoFocus
              value={draft}
              maxLength={maxReasonLength}
              disabled={busy}
              onChange={(event) => setDraft(event.target.value)}
            />
          </label>
          <small>
            前提のどの成果を、後続で何に使うか。空欄で保存すると理由を削除します。
          </small>
          {error && <p role="alert">{error}</p>}
          <div className="relation-jumps">
            <button type="submit" disabled={busy}>
              {busy ? "保存中…" : "理由を保存"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              キャンセル
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
