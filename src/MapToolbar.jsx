import React, { useEffect, useRef, useState } from "react";
import {
  SearchIcon,
  SyncIcon,
  KebabHorizontalIcon,
  FilterIcon,
  SlidersIcon,
  SidebarCollapseIcon,
} from "@primer/octicons-react";
import { statusText } from "../lib/graph.mjs";
import { FilterFields, DisplayFields, scopeRoots } from "./MapSettings.jsx";
import ViewSwitch from "./ViewSwitch.jsx";

export default function MapToolbar({
  mode = "issues",
  onModeChange,
  view,
  set,
  snapshot,
  graph,
  working,
  refreshDisabled = working,
  refresh,
  search,
  help,
  sidebar,
  sidebarOpen,
}) {
  const [panel, setPanel] = useState(null);
  const dialog = useRef(null);
  const opener = useRef(null);
  const open = (name, event) => {
    opener.current = event.currentTarget;
    setPanel(name);
  };
  const close = () => {
    dialog.current?.close();
    setPanel(null);
    opener.current?.focus();
  };
  useEffect(() => {
    if (panel) dialog.current?.showModal();
  }, [panel]);
  const conditions = [
    view.status !== "all" &&
      (view.status === "open"
        ? "Open"
        : view.status === "closed"
          ? "Closed"
          : statusText[view.status]),
    view.query && `「${view.query}」`,
    view.showClosedStandalone && "単独Closed",
  ].filter(Boolean);
  const roots = scopeRoots(snapshot, graph);
  return (
    <>
      <header
        className={`map-header${sidebarOpen ? " has-settings-sidebar" : ""}`}
      >
        <div className="header-title">
          <button
            className="desktop-sidebar icon"
            aria-label="サイドバー切替"
            onClick={sidebar}
          >
            <SidebarCollapseIcon size={20} />
          </button>
          <h1>
            <span className="desktop-map-title">
              gh-atlas <span>/ 開発マップ</span>
            </span>
            <span className="mobile-map-title">
              {view.scope
                ? `#${graph?.issues.get(view.scope)?.number}`
                : "開発マップ"}
            </span>
          </h1>
          <ViewSwitch mode={mode} onChange={onModeChange} />
        </div>
        <button
          className="search-trigger"
          aria-label="Issue・PRを検索"
          onClick={search}
        >
          <SearchIcon size={18} />
          <span>Issue・PRを検索</span>
          <kbd>/</kbd>
        </button>
        <div className="map-toolbar">
          <button
            className="scope-trigger"
            aria-haspopup="dialog"
            onClick={(e) => open("scope", e)}
          >
            {view.scope
              ? `#${graph?.issues.get(view.scope)?.number} ${graph?.issues.get(view.scope)?.title}`
              : "すべての課題"}
            <span> ▾</span>
          </button>
          <span className="filter-summary" title={conditions.join("・")}>
            {conditions.join("・") || "全状態"} · {graph?.matched.size || 0}件
          </span>
          <button
            className="filter-trigger"
            aria-label="絞り込み"
            title={conditions.join("・") || "絞り込み"}
            aria-haspopup="dialog"
            onClick={(e) => open("filter", e)}
          >
            <FilterIcon size={16} />
            <span className="toolbar-label">絞り込み</span>
            {conditions.length > 0 && (
              <span className="filter-count">{conditions.length}</span>
            )}
          </button>
          <button
            className="display-trigger"
            aria-label="表示設定"
            title="表示設定"
            aria-haspopup="dialog"
            onClick={(e) => open("display", e)}
          >
            <SlidersIcon size={16} />
            <span className="toolbar-label">表示</span>
          </button>
        </div>
        <div className="header-right">
          {snapshot?.demo && <span className="demo">デモ</span>}
          <button
            className="icon refresh-control"
            aria-label={working ? "取得中" : "更新"}
            title={working ? "取得中" : "更新"}
            disabled={refreshDisabled}
            onClick={refresh}
          >
            <SyncIcon size={18} />
          </button>
          <button
            className="icon"
            aria-label="その他の操作"
            aria-haspopup="dialog"
            onClick={(e) => open("more", e)}
          >
            <KebabHorizontalIcon size={20} />
          </button>
        </div>
      </header>
      {panel && (
        <dialog
          ref={dialog}
          className="map-panel"
          aria-labelledby="map-panel-title"
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              const r = e.currentTarget.getBoundingClientRect();
              if (
                e.clientX < r.left ||
                e.clientX > r.right ||
                e.clientY < r.top ||
                e.clientY > r.bottom
              )
                close();
            }
          }}
        >
          <div className="dialog-heading">
            <h2 id="map-panel-title">
              {
                {
                  filter: "絞り込み",
                  display: "表示",
                  scope: "表示する範囲",
                  more: "その他の操作",
                }[panel]
              }
            </h2>
            <button onClick={close}>閉じる</button>
          </div>
          {panel === "filter" && (
            <FilterFields
              view={view}
              set={set}
              snapshot={snapshot}
              graph={graph}
            />
          )}
          {panel === "display" && (
            <DisplayFields view={view} set={set} roots={roots} />
          )}
          {panel === "scope" && (
            <div className="scope-options">
              <button
                aria-pressed={!view.scope}
                onClick={() => {
                  set({ scope: "" });
                  close();
                }}
              >
                すべての課題
              </button>
              {roots.map((i) => (
                <button
                  key={i.id}
                  aria-pressed={view.scope === i.id}
                  onClick={() => {
                    set({ scope: i.id, query: "" });
                    close();
                  }}
                >
                  #{i.number} {i.title}
                </button>
              ))}
            </div>
          )}
          {panel === "more" && (
            <div className="panel-fields">
              <button
                className="mobile-only"
                disabled={refreshDisabled}
                onClick={() => {
                  refresh();
                  close();
                }}
              >
                <SyncIcon size={16} /> {working ? "取得中…" : "更新"}
              </button>
              <button
                onClick={() => {
                  close();
                  help();
                }}
              >
                操作一覧・ヘルプ
              </button>
              <p>
                <strong>前提となる成果 → それが必要な課題</strong>
              </p>
              <p className="muted">
                矢印は「先に終える前提 →
                それを待つ後続」の向きで、完了の前後関係を表します。準備は並行できます。Issueを選択すると関連する矢印を強調します。
              </p>
              <p className="muted">{snapshot?.repo}</p>
            </div>
          )}
        </dialog>
      )}
    </>
  );
}
