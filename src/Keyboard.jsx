import React, { useEffect, useRef, useState } from "react";
import { direction, jumpCandidates } from "../lib/keyboard.mjs";

export const shortcuts = [
  ["V", "Issueマップ / PR一覧を切り替え"],
  ["↑ / ⌃P · ↓ / ⌃N", "配置順に前・次の課題"],
  ["→ / ⌃F", "展開・子へ"],
  ["← / ⌃B", "折り畳み・親へ"],
  ["Enter", "詳細へ"],
  ["Esc", "マップへ戻る"],
  ["O", "GitHubで開く"],
  ["E", "タイトルを編集"],
  ["S", "着手済みを切り替え"],
  ["⌘C", "着手文面をコピー"],
  ["⌘⌫", "Issue Closeの確認を開く"],
  ["/", "課題へ移動"],
  ["F", "全体を画面に収める"],
  ["⇧F", "選択を画面に収める"],
  ["⌥↑ / ⌥↓", "全体の展開深さ"],
  ["?", "操作一覧"],
];

export function KeyboardDialog({
  mode,
  issues,
  prs,
  onJump,
  onClose,
  actions,
  onFilter,
}) {
  const ref = useRef(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const candidates = jumpCandidates(issues, prs, query);
  useEffect(() => {
    if (!ref.current.open) ref.current.showModal();
    if (mode === "jump") ref.current.querySelector("input")?.focus();
  }, [mode]);
  return (
    <dialog
      ref={ref}
      className="keyboard-dialog"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.isComposing || e.nativeEvent.isComposing) return;
        // 入力欄での Control キーは macOS 本来の編集操作に任せる。
        if (mode !== "jump" || e.ctrlKey || e.metaKey || e.altKey) return;
        const dir = direction(e);
        if (dir === "up" || dir === "down") {
          e.preventDefault();
          setIndex(
            Math.max(
              0,
              Math.min(
                candidates.length - 1,
                index + (dir === "down" ? 1 : -1),
              ),
            ),
          );
        }
        if (
          e.key === "Enter" &&
          e.target.tagName === "INPUT" &&
          candidates[index]
        ) {
          e.preventDefault();
          onJump(candidates[index].issue.id);
        }
      }}
      aria-labelledby="keyboard-title"
    >
      <div className="dialog-heading">
        <h2 id="keyboard-title">
          {mode === "jump" ? "課題を検索" : "操作一覧"}
        </h2>
        <button onClick={onClose}>
          閉じる <kbd>Esc</kbd>
        </button>
      </div>
      {mode === "jump" ? (
        <>
          <input
            autoFocus
            aria-label="移動先の課題を検索"
            placeholder="Issue・関連PRの番号・タイトル"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            aria-controls="jump-results"
          />
          <p className="muted">課題を選ぶと、その位置へ移動します。</p>
          {query.trim() && (
            <button onClick={() => onFilter(query)}>
              「{query}」でマップを絞り込む
            </button>
          )}
          <div id="jump-results" className="jump-results">
            {candidates.map(({ issue: i, prs: matchedPRs }, n) => (
              <button
                key={i.id}
                className={n === index ? "active" : ""}
                aria-current={n === index ? "true" : undefined}
                ref={(el) => {
                  if (el && n === index)
                    el.scrollIntoView({ block: "nearest" });
                }}
                onClick={() => onJump(i.id)}
              >
                #{i.number} {i.title}
                {matchedPRs.map((pr) => (
                  <small key={pr.id}>
                    関連PR #{pr.number} {pr.title}
                  </small>
                ))}
              </button>
            ))}
            {!candidates.length && <p>一致する課題がありません。</p>}
          </div>
        </>
      ) : (
        <>
          <p>
            課題の操作は選択中に有効。⌘はCommand、⌃はControl、⌥はOptionです。
          </p>
          <dl>
            {shortcuts.map(([key, label]) => (
              <div key={key}>
                <dt>{label}</dt>
                <dd>
                  <kbd>{key}</kbd>
                </dd>
              </div>
            ))}
          </dl>
          <p>
            Close確認ダイアログ内では <kbd>⌘↵</kbd> でCloseを確定します。
          </p>
          <div className="keyboard-actions">
            {actions.map((a) => (
              <button key={a.label} onClick={a.run}>
                {a.label}
              </button>
            ))}
          </div>
        </>
      )}
    </dialog>
  );
}
