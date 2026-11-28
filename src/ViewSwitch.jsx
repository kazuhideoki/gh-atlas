import React from "react";
export default function ViewSwitch({ mode, onChange }) {
  return (
    <div className="view-switch" role="group" aria-label="表示モード">
      <button
        aria-pressed={mode === "issues"}
        onClick={() => onChange("issues")}
      >
        Issueマップ
      </button>
      <button aria-pressed={mode === "prs"} onClick={() => onChange("prs")}>
        PR一覧
      </button>
      <kbd title="表示モードを切り替え">V</kbd>
    </div>
  );
}
