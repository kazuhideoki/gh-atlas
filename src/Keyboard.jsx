import { useEffect, useRef } from "react";

export const shortcuts = [
  ["⌘K", "その他のメニューを開閉"],
  ["↑↓ / ⌃N・⌃P", "その他のメニュー内を移動"],
  ["⌘⇧K", "リポジトリを選択"],
  ["V", "Issueマップ / PR一覧を切り替え"],
  ["↑ / ⌃P · ↓ / ⌃N", "表示中のカードを配置順に移動（展開中の子を含む）"],
  ["→ / ⌃F", "展開・子へ"],
  ["← / ⌃B", "折り畳み・親へ"],
  ["Enter", "詳細へ"],
  ["Esc", "マップへ戻る"],
  ["O", "GitHubで開く"],
  ["E", "タイトルを編集"],
  ["S", "Issue ステータスを選択"],
  ["⌘C", "着手文面をコピー"],
  ["⌘⌫", "Issue Closeの確認を開く"],
  ["/", "Issue・PRを検索"],
  ["F", "全体を画面に収める"],
  ["⇧F", "選択を画面に収める"],
  ["?", "操作一覧"],
];

export function KeyboardDialog({ onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!ref.current.open) ref.current.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="keyboard-dialog"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      aria-labelledby="keyboard-title"
    >
      <div className="dialog-heading">
        <h2 id="keyboard-title">操作一覧・ヘルプ</h2>
        <button onClick={onClose}>
          閉じる <kbd>Esc</kbd>
        </button>
      </div>
      <p>課題の操作は選択中に有効。⌘はCommand、⌃はControlです。</p>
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
      <p>
        矢印は「先に終える前提 →
        それを待つ後続」の向きです。課題を選ぶと関連する矢印を強調します。
      </p>
    </dialog>
  );
}
