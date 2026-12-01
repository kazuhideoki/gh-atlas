export default function ViewSwitch({ mode, onChange }) {
  return (
    <div className="view-switch" role="group" aria-label="表示モード">
      <button
        aria-pressed={mode === "issues"}
        aria-label="Issueマップ"
        onClick={() => onChange("issues")}
      >
        <span className="view-switch-full">Issueマップ</span>
        <span className="view-switch-short" aria-hidden="true">
          Issue
        </span>
      </button>
      <button
        aria-pressed={mode === "prs"}
        aria-label="PR一覧"
        onClick={() => onChange("prs")}
      >
        <span className="view-switch-full">PR一覧</span>
        <span className="view-switch-short" aria-hidden="true">
          PR
        </span>
      </button>
      <kbd title="表示モードを切り替え">V</kbd>
    </div>
  );
}
