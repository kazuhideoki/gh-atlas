import React, { useRef } from "react";
import {
  AlertIcon,
  CheckIcon,
  ChevronDownIcon,
  FilterIcon,
  IssueClosedIcon,
  IssueOpenedIcon,
  QuestionIcon,
  SyncIcon,
  XCircleIcon,
} from "@primer/octicons-react";
import { statusText } from "../lib/graph.mjs";
import MapSearch from "./MapSearch.jsx";
import RefreshStatus, { refreshInfo } from "./RefreshStatus.jsx";
import ViewSwitch from "./ViewSwitch.jsx";

export default function MapToolbar({
  repoControls,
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
  const shortLabel = {
    all: "すべて",
    not_planned: "完了以外",
    unknown: "不明",
  };
  const displayed = shortLabel[view.status] || labels[view.status];
  const StatusIcon = { open: IssueOpenedIcon, closed: IssueClosedIcon };
  const Icon = StatusIcon[view.status] || FilterIcon;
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
  const buttonLabel = [
    labels[view.status],
    view.showClosedStandalone && "単独のClosedを表示",
    refreshLabel,
  ]
    .filter(Boolean)
    .join("、");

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
    <header className="map-header">
      <div className="header-title">
        <h1 className="atlas-title">gh-atlas<span className="sr-only"> / 開発マップ</span></h1>
          {repoControls}
        <ViewSwitch mode={mode} onChange={onModeChange} />
      </div>
      <MapSearch
        ref={searchRef}
        snapshot={snapshot}
        onJump={onJump}
        focusMap={focusMap}
      />
      <button
        ref={trigger}
        className="status-trigger"
        type="button"
        data-status={view.status}
        popoverTarget="map-status-panel"
        aria-label={`状態と操作（${buttonLabel}）`}
      >
        <Icon size={16} aria-hidden="true" />
        {displayed}
        {busy ? (
          <span className="refresh-spinner">
            <SyncIcon size={14} aria-hidden="true" />
          </span>
        ) : failure ? (
          <XCircleIcon
            size={14}
            className="status-refresh-failed"
            aria-hidden="true"
          />
        ) : incomplete ? (
          <AlertIcon
            size={14}
            className="status-refresh-incomplete"
            aria-hidden="true"
          />
        ) : view.showClosedStandalone ? (
          <span className="status-dot" aria-hidden="true" />
        ) : null}
        <ChevronDownIcon size={14} aria-hidden="true" />
      </button>
      <span className="map-refresh-live" role="status">
        {message}
      </span>
      <div
        className="map-status-panel"
        id="map-status-panel"
        popover="auto"
        ref={panel}
        role="dialog"
        aria-label="状態と操作"
        onKeyDown={(event) => event.stopPropagation()}
      >
        <h2>状態</h2>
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
