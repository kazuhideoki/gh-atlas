import React from "react";
import { statusText } from "../lib/graph.mjs";

export function FilterFields({ view, set, snapshot, graph }) {
  return (
    <div className="panel-fields">
      <label>
        状態
        <select
          value={view.status}
          onChange={(e) => set({ status: e.target.value })}
        >
          <option value="all">
            {snapshot?.scopeMode === "open-and-closed-children"
              ? "Open＋親がOpenのClosed"
              : "すべての状態"}
          </option>
          <option value="open">Open</option>
          <option value="closed">
            {snapshot?.scopeMode === "open-and-closed-children"
              ? "親がOpenのClosed"
              : "Closed"}
          </option>
          {["started", "completed", "not_planned", "unknown"].map((s) => (
            <option key={s} value={s}>
              {statusText[s]}
            </option>
          ))}
        </select>
      </label>
      <label>
        タイトル・番号で絞り込み
        <input
          value={view.query}
          onChange={(e) => set({ query: e.target.value })}
          placeholder="表示するIssueを絞る"
        />
      </label>
      <label className="check-row">
        <input
          type="checkbox"
          checked={view.showClosedStandalone}
          onChange={(e) => set({ showClosedStandalone: e.target.checked })}
        />
        単独のClosedを表示
      </label>
      <p className="muted">
        {graph?.matched.size || 0}件が条件に一致 · 変更はすぐ反映されます
      </p>
      <button
        onClick={() =>
          set({
            status: "all",
            kind: "all",
            query: "",
            showClosedStandalone: false,
          })
        }
      >
        絞り込みを解除
      </button>
    </div>
  );
}

export function DisplayFields({ view, set, roots, inline = false }) {
  return (
    <div className="panel-fields">
      <label className={inline ? undefined : "mobile-only"}>
        表示する範囲
        <select
          value={view.scope}
          onChange={(e) => set({ scope: e.target.value, query: "" })}
        >
          <option value="">すべての課題</option>
          {roots.map((i) => (
            <option key={i.id} value={i.id}>
              #{i.number} {i.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        展開する深さ
        <select
          value={view.depth}
          onChange={(e) =>
            set({ depth: Number(e.target.value), collapsed: {} })
          }
        >
          {[0, 1, 2, 3, 99].map((n) => (
            <option key={n} value={n}>
              {n === 99 ? "すべて" : n === 0 ? "親のみ" : `${n + 1}階層`}
            </option>
          ))}
        </select>
      </label>
      <p className="muted">
        最上位のカード・まとまりはそのままドラッグで移動できます。子カードは親と一緒に移動します。空白のドラッグでマップ移動、空白での2本指ピンチで拡大・縮小できます。
      </p>
    </div>
  );
}

export default function MapSettings({ view, set, snapshot, graph }) {
  const roots = scopeRoots(snapshot, graph);
  return (
    <aside className="map-settings" aria-label="マップ設定">
      <div className="map-settings-content">
        <section aria-labelledby="sidebar-filter-title">
          <h2 id="sidebar-filter-title">絞り込み</h2>
          <FilterFields
            view={view}
            set={set}
            snapshot={snapshot}
            graph={graph}
          />
        </section>
        <section aria-labelledby="sidebar-display-title">
          <h2 id="sidebar-display-title">表示</h2>
          <DisplayFields view={view} set={set} roots={roots} inline />
        </section>
      </div>
    </aside>
  );
}

export function scopeRoots(snapshot, graph) {
  return (
    snapshot?.issues.filter(
      (i) =>
        !i.boundary &&
        (!i.parent || !graph?.issues.has(i.parent)) &&
        graph?.children.has(i.id),
    ) || []
  );
}
