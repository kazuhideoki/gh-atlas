import { useRef } from "react";
import {
  CheckIcon,
  GearIcon,
  TerminalIcon,
  KebabHorizontalIcon,
  QuestionIcon,
} from "@primer/octicons-react";
import { statusText } from "../lib/graph.mjs";
import MapSearch from "./MapSearch.jsx";
import RefreshStatus, { refreshInfo } from "./RefreshStatus.jsx";
import ViewSwitch from "./ViewSwitch.jsx";

export default function MapToolbar({
  repoSelect,
  repoManage,
  mode,
  onModeChange,
  view,
  set,
  state,
  sending,
  refreshError,
  refreshDisabled,
  refreshWait,
  refresh,
  searchRef,
  onJump,
  focusMap,
  help,
}) {
  const panel = useRef(null);
  const trigger = useRef(null);
  const { snapshot } = state;
  const hostedScope = snapshot?.scopeMode === "open-and-closed-children";
  const labels = {
    ...statusText,
    all: hostedScope ? "Open＋親がOpenのClosed" : "すべての状態",
    closed: hostedScope ? "親がOpenのClosed" : "Closed",
  };
  const { busy, failure, incomplete, message } = refreshInfo(
    state,
    sending,
    refreshError,
  );
  const refreshLabel = busy
    ? "更新中"
    : failure
      ? "更新失敗"
      : incomplete
        ? "一部未確認"
        : "";
  const filtered = view.status !== "open" || view.showClosedStandalone;
  const indicatorKind = busy
    ? "busy"
    : failure
      ? "error"
      : incomplete
        ? "warning"
        : filtered
          ? "filtered"
          : null;
  const buttonLabel = [
    labels[view.status],
    view.showClosedStandalone && "単独のClosedを表示",
    refreshLabel,
  ]
    .filter(Boolean)
    .join("、");

  function positionPanel() {
    const button = trigger.current;
    const dialog = panel.current;
    if (!button || !dialog) return;
    const rect = button.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - rect.right);
    dialog.style.top = `${Math.round(rect.bottom + 6)}px`;
    dialog.style.right = `${Math.round(right)}px`;
  }

  function choose(status) {
    set({ status });
    panel.current.hidePopover();
    trigger.current.focus();
  }

  function statusOptions(values, label) {
    return (
      <div className="status-options" role="group" aria-label={label}>
        {values.map((value) => (
          <button
            type="button"
            key={value}
            aria-pressed={view.status === value}
            onClick={() => choose(value)}
          >
            <CheckIcon size={16} aria-hidden="true" />
            {labels[value]}
          </button>
        ))}
      </div>
    );
  }

  return (
    <header className="app-header map-header">
      <div className="header-primary">
        <h1 className="atlas-title">
          gh-atlas<span className="sr-only"> / 開発マップ</span>
        </h1>
        {repoSelect}
        <ViewSwitch mode={mode} onChange={onModeChange} />
      </div>
      <div className="header-secondary">
        <MapSearch
          ref={searchRef}
          snapshot={snapshot}
          onJump={onJump}
          focusMap={focusMap}
        />
        <button
          ref={trigger}
          className="header-menu-trigger"
          type="button"
          popoverTarget="map-status-panel"
          aria-keyshortcuts="Meta+K"
          onClick={positionPanel}
          aria-label={`その他のメニュー（${buttonLabel}）`}
          title="表示状態・更新・リポジトリ管理・ヘルプ"
        >
          <KebabHorizontalIcon size={16} aria-hidden="true" />
          {indicatorKind && (
            <span
              className={`menu-indicator ${indicatorKind}`}
              aria-hidden="true"
            />
          )}
        </button>
      </div>
      <span className="map-refresh-live" role="status">
        {message}
      </span>
      <div
        className="map-status-panel header-menu-panel"
        id="map-status-panel"
        popover="auto"
        ref={panel}
        role="dialog"
        aria-label="その他のメニュー"
        onBeforeToggle={(event) => {
          if (event.newState === "open") positionPanel();
        }}
      >
        <h2>表示状態</h2>
        {statusOptions(["open", "all", "closed"], "Issueの開閉")}
        <details className="other-statuses">
          <summary>その他の状態</summary>
          {statusOptions(
            ["started", "completed", "not_planned", "unknown"],
            "作業状態と終了理由",
          )}
        </details>
        <label className="status-checkbox">
          <input
            type="checkbox"
            checked={view.showClosedStandalone}
            onChange={(event) =>
              set({ showClosedStandalone: event.target.checked })
            }
          />
          単独のClosedを表示
        </label>
        <RefreshStatus
          state={state}
          busy={busy}
          failure={failure}
          incomplete={incomplete}
          message={message}
          wait={refreshWait}
          refresh={refresh}
          disabled={refreshDisabled}
        />
        {repoManage && (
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
        )}
        {repoManage && (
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
            <span className="menu-action-label">Skill・Hook の登録</span>
          </button>
        )}
        <button
          type="button"
          className="status-action"
          onClick={() => {
            panel.current.hidePopover();
            trigger.current.focus();
            help();
          }}
        >
          <QuestionIcon size={16} aria-hidden="true" />
          操作一覧・ヘルプ
        </button>
      </div>
    </header>
  );
}
