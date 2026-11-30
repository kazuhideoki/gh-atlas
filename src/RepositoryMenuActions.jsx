import { GearIcon, TerminalIcon } from "@primer/octicons-react";
export default function RepositoryMenuActions({ repoManage, panel, trigger }) {
  if (!repoManage) return null;
  return (
    <>
      <button
        type="button"
        className="status-action"
        disabled={repoManage.disabled}
        aria-expanded={repoManage.open}
        onClick={() => {
          panel.current.hidePopover();
          repoManage.toggle();
        }}
      >
        <GearIcon size={16} aria-hidden="true" />
        <span className="menu-action-label">リポジトリ管理</span>
        <span className="menu-action-meta">
          {repoManage.writable ? "編集可" : "読み取り専用"}
        </span>
      </button>

      <button
        type="button"
        className="status-action"
        onClick={() => {
          panel.current.hidePopover();
          trigger.current.focus();
          repoManage.openRegistration();
        }}
      >
        <TerminalIcon size={16} aria-hidden="true" />
        <span className="menu-action-label">Skill・Hook の登録・解除</span>
      </button>
    </>
  );
}
