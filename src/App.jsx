import { RepositoryApi } from "./RepositoryApi.js";
import { createRepositoryApi } from "./atlas-api.js";
import {
  useState,
  useCallback,
  useRef,
  useLayoutEffect,
  useEffect,
  useMemo,
} from "react";
import { useSnackbar } from "./Snackbar.jsx";
import {
  useReactFlow,
  MarkerType,
  Background,
  Controls,
  MiniMap,
  ReactFlowProvider,
} from "@xyflow/react";
import { useSnapshotSync } from "./useSnapshotSync.js";
import { useLayoutSync } from "./useLayoutSync.js";
import { filterLabels } from "../lib/issue-status.mjs";
import { project } from "../lib/graph.mjs";
import {
  dependencyView,
  prerequisiteState,
  splitDependencies,
} from "../lib/dependency-view.mjs";
import {
  dependencyRoutes,
  dependencyBounds,
} from "../lib/dependency-routing.mjs";
import {
  dependencyArrow,
  DependencyConnection,
  DependencyGuide,
} from "./DependencyConnection.jsx";
import { dependencyTooltip } from "../lib/dependency-notes.mjs";
import ViewSwitch from "./ViewSwitch.jsx";
import MapToolbar from "./MapToolbar.jsx";
import PullRequests from "./PullRequests.jsx";
import { KeyboardDialog } from "./Keyboard.jsx";
import MapFlow from "./MapFlow.jsx";
import { nodeTypes, edgeTypes } from "./MapRenderers.jsx";
import { openGitHub } from "./open-github.js";
import { RepoIcon } from "@primer/octicons-react";
import { IssueInspector } from "./IssueInspector.jsx";
import { useDependencyDrag } from "./useDependencyDrag.js";
import { useMapKeyboard } from "./useMapKeyboard.js";

import "@xyflow/react/dist/style.css";

const defaults = {
  collapsed: {},
  positions: {},
  status: "open",
  showClosedStandalone: false,
};

function MapApp({ repo, registrationId, repoSelect, repoManage }) {
  const [mode, setMode] = useState(() =>
    new URLSearchParams(location.search).get("view") === "prs"
      ? "prs"
      : "issues",
  );
  const [headerSlot, setHeaderSlot] = useState(null);
  const [view, setView] = useState(defaults),
    [loaded, setLoaded] = useState(false),
    [selection, setSelection] = useState(null),
    [hoveredRelation, setHoveredRelation] = useState(null),
    [notice, setNotice] = useState("");
  const selectChanged = useCallback((changes, type) => {
    const picked = changes.find(
      (c) => c.type === "select" && c.selected && !c.id.startsWith("__"),
    );
    setSelection((current) => {
      if (picked)
        return current?.type === type && current.id === picked.id
          ? current
          : { type, id: picked.id };
      return current?.type === type &&
        changes.some(
          (c) => c.type === "select" && !c.selected && c.id === current.id,
        )
        ? null
        : current;
    });
  }, []);
  const [dependencyBusy, setDependencyBusy] = useState(false);
  useEffect(() => {
    const clearHover = () => setHoveredRelation(null);
    window.addEventListener("keydown", clearHover, true);
    return () => window.removeEventListener("keydown", clearHover, true);
  }, []);

  function hoverOnMove(event, type, id) {
    if (event.buttons || (!event.movementX && !event.movementY)) return;
    setHoveredRelation((current) =>
      current?.type === type && current.id === id ? current : { type, id },
    );
  }
  const [issueActionSending, setIssueActionSending] = useState(false);
  const [dependencyStatus, setDependencyStatus] = useState(null);
  const dependencyDrag = useRef(null);
  const dependencyConnected = useRef(false);
  const dependencyPending = useRef(false);
  const canvasRef = useRef(null);
  const inspectorRef = useRef(null);
  const copyPromptRef = useRef(null);
  const closeIssueRef = useRef(null);
  const issueTitleRef = useRef(null);
  const issueStatusRef = useRef(null);
  const pendingJump = useRef(null);
  const [detailExpanded, setDetailExpanded] = useState(false);
  const { show: showSuccess, snackbar } = useSnackbar();
  const [actionWarning, setActionWarning] = useState(null);
  const [copyError, setCopyError] = useState(null);
  function reportActionResult(operation, result, message) {
    setActionWarning((current) =>
      result.warning
        ? { operation, message: result.warning }
        : current?.operation === operation
          ? null
          : current,
    );
    if (!result.warning) showSuccess(message);
  }
  const [keyboardDialog, setKeyboardDialog] = useState(false);
  const searchRef = useRef(null);
  const [activeId, setActiveId] = useState(null);
  const flow = useReactFlow();
  const lastFilter = useRef(null);
  const { state, refresh, refreshSending, refreshError, applyActionSnapshot } =
    useSnapshotSync(repo, dependencyDrag, dependencyPending, setNotice);
  const issueActionsDisabled =
    dependencyBusy || state.closing || issueActionSending;
  const snapshot = state.snapshot;
  const snapshotRepo = snapshot?.repo;
  useLayoutEffect(() => {
    if (!snapshot?.repo) return;
    const requested = new URLSearchParams(location.search).get("view");
    try {
      const saved = localStorage.getItem(`task-map-mode:${snapshot.repo}`);
      setMode(
        ["issues", "prs"].includes(requested)
          ? requested
          : saved === "prs"
            ? "prs"
            : "issues",
      );
    } catch {
      /* The explicit URL still works without local storage. */
    }
  }, [snapshot?.repo]);
  function changeMode(next) {
    setMode(next);
    setKeyboardDialog(false);
    const url = new URL(location.href);
    url.searchParams.set("view", next);
    history.replaceState(null, "", url);
    try {
      if (snapshot?.repo)
        localStorage.setItem(`task-map-mode:${snapshot.repo}`, next);
    } catch {
      /* Session operation remains usable. */
    }
    requestAnimationFrame(() =>
      (next === "prs"
        ? document.querySelector(".pr-list")
        : canvasRef.current
      )?.focus({ preventScroll: true }),
    );
  }
  const storageScope =
    !snapshotRepo || registrationId === "legacy"
      ? snapshotRepo
      : registrationId + ":" + snapshotRepo;
  const layoutSync = useLayoutSync(
    storageScope,
    registrationId,
    loaded,
    view,
    setView,
    showSuccess,
  );
  useLayoutEffect(() => {
    if (!snapshotRepo) return;
    try {
      const saved = JSON.parse(
        localStorage.getItem(`task-map:${storageScope}`) || "null",
      );
      setView(
        saved && typeof saved === "object"
          ? {
              ...defaults,
              status: [
                "all",
                "open",
                "closed",
                ...Object.keys(filterLabels),
              ].includes(saved.status)
                ? saved.status
                : defaults.status,
              positions: saved.positions || {},
              showClosedStandalone: saved.showClosedStandalone === true,
              collapsed: saved.collapsed || {},
              viewport:
                saved.viewport && Number.isFinite(saved.viewport.zoom)
                  ? saved.viewport
                  : undefined,
            }
          : defaults,
      );
    } catch {
      setNotice("表示設定を読み込めませんでした。初期表示を使用しています。");
    }
    setLoaded(true);
  }, [snapshotRepo, storageScope]);
  useEffect(() => {
    if (loaded && snapshotRepo)
      try {
        localStorage.setItem(`task-map:${storageScope}`, JSON.stringify(view));
      } catch {
        setNotice("表示設定を保存できません。");
      }
  }, [view, loaded, snapshotRepo, storageScope]);
  const set = (patch) => setView((v) => ({ ...v, ...patch }));
  const toggle = useCallback(
    (id, wasClosed) =>
      setView((v) => ({
        ...v,
        collapsed: { ...v.collapsed, [id]: !wasClosed },
      })),
    [],
  );
  const graph = useMemo(
    () => (snapshot ? project(snapshot, view) : null),
    [snapshot, view],
  );
  const dependencies = useMemo(
    () => dependencyView(graph, selection),
    [graph, selection],
  );
  useEffect(() => {
    if (!loaded || !graph) return;
    const missing = graph.nodes.filter(
      (n) => !n.parentId && !view.positions[n.id],
    );
    if (missing.length)
      setView((v) => ({
        ...v,
        positions: {
          ...v.positions,
          ...Object.fromEntries(missing.map((n) => [n.id, n.position])),
        },
      }));
  }, [graph, loaded, view.positions]);
  const focusedRelations = useMemo(() => {
    const focus =
      hoveredRelation || (selection?.type === "edge" ? selection : null);
    if (!focus) return null;
    const related = dependencies.edges.filter((e) =>
      focus.type === "edge"
        ? e.id === focus.id
        : e.source === focus.id || e.target === focus.id,
    );
    if (!related.length) return null;
    return {
      edges: new Set(related.map((e) => e.id)),
      nodes: new Set(related.flatMap((e) => [e.source, e.target])),
    };
  }, [dependencies, hoveredRelation, selection]);
  const nodes = useMemo(
    () =>
      graph?.nodes.map((n) => ({
        ...n,
        width: n.style.width,
        height: n.style.height,
        measured: { width: n.style.width, height: n.style.height },
        handles:
          n.type === "issue"
            ? ["source", "target"]
                .flatMap((type) =>
                  ["left", "right", "top", "bottom"].map((side) => ({
                    id: `${type}-${side}`,
                    type,
                    position: side,
                    x:
                      side === "left"
                        ? -2.5
                        : side === "right"
                          ? n.style.width - 2.5
                          : n.style.width / 2 - 2.5,
                    y:
                      side === "top"
                        ? -2.5
                        : side === "bottom"
                          ? n.style.height - 2.5
                          : n.style.height / 2 - 2.5,
                    width: 5,
                    height: 5,
                  })),
                )
                .concat([
                  {
                    id: "dependency-in",
                    type: "target",
                    position: "left",
                    x: -7,
                    y: 33,
                    width: 14,
                    height: 14,
                  },
                  {
                    id: "dependency-out",
                    type: "source",
                    position: "right",
                    x: n.style.width - 7,
                    y: 33,
                    width: 14,
                    height: 14,
                  },
                ])
            : undefined,
        draggable: !n.parentId,
        selected:
          (selection?.type === "issue" && selection.id === n.id) ||
          (n.type === "collection" && activeId === n.id),
        focusable: false,
        data: {
          ...n.data,
          canEditDependencies: Boolean(
            state.canEditDependencies &&
            !issueActionsDisabled &&
            !n.data.boundary &&
            n.data.issue?.repo === snapshot?.repo,
          ),
          relationMuted: focusedRelations && !focusedRelations.nodes.has(n.id),
          prerequisite: dependencies.prerequisites.get(n.id),
          dependencySummary: dependencies.summaries.get(n.id),
          onToggle: toggle,
          onSelect: setSelection,
        },
      })) || [],
    [
      graph,
      selection,
      toggle,
      activeId,
      dependencies,
      focusedRelations,
      state.canEditDependencies,
      issueActionsDisabled,
      snapshot?.repo,
    ],
  );
  const routes = useMemo(
    () =>
      graph ? dependencyRoutes(graph.nodes, dependencies.edges) : new Map(),
    [graph, dependencies],
  );
  const edges = useMemo(() => {
    if (!graph) return [];
    return dependencies.edges.map((e) => {
      const route = routes.get(e.id),
        individual = focusedRelations?.edges.has(e.id),
        dimmed = focusedRelations ? !individual : e.dimmed,
        highlighted = individual || (!focusedRelations && e.highlighted),
        direct =
          selection?.type !== "issue" ||
          e.pairs.some(
            (p) => p.source === selection.id || p.target === selection.id,
          ),
        completed = e.prerequisiteState === "completed",
        unknown = e.prerequisiteState === "unknown",
        pendingPrerequisite = e.pairs.some(
          (pair) =>
            dependencies.scope.has(pair.source) &&
            !dependencies.scope.has(pair.target) &&
            prerequisiteState(pair, graph.issues) === "pending",
        ),
        color = completed
          ? "#8c9aaa"
          : pendingPrerequisite
            ? "#c27012"
            : unknown
              ? "#987020"
              : e.highlighted
                ? "#64748b"
                : "#94a3b8";
      return {
        ...e,
        label: undefined,
        type: "routed",
        sourceHandle: `source-${route.sourceSide}`,
        targetHandle: `target-${route.targetSide}`,
        zIndex: individual ? 1001 : highlighted ? 1000 : 0,
        markerEnd: { type: MarkerType.ArrowClosed, color, ...dependencyArrow },
        selected: selection?.type === "edge" && selection.id === e.id,
        style: {
          stroke: color,
          strokeWidth: individual
            ? 3
            : Math.min(
                highlighted ? 2.2 : 1.5,
                (route.exitSpacing ?? Infinity) * 0.8,
              ),
          opacity: individual
            ? 1
            : highlighted
              ? completed
                ? 0.45
                : direct
                  ? 1
                  : 0.65
              : dimmed
                ? 0.16
                : completed
                  ? 0.22
                  : 0.35,
          strokeDasharray: completed ? "6 4" : unknown ? "3 4" : undefined,
        },
        labelStyle: {
          fontSize: 12,
          fill: "#526682",
          opacity: dimmed ? 0.4 : 1,
        },
        labelBgStyle: { fill: "#f7f9fc" },
        data: {
          ...e,
          ...route,
          reasonTooltip: dependencyTooltip(e.pairs, graph.issues),
        },
      };
    });
  }, [graph, dependencies, routes, selection, focusedRelations]);
  function fitScene() {
    if (!nodes.length) return;
    const map = new Map(nodes.map((n) => [n.id, n]));
    const boxes = nodes.map((n) => {
      let x = n.position.x,
        y = n.position.y,
        p = n.parentId;
      while (p && map.has(p)) {
        const parent = map.get(p);
        x += parent.position.x;
        y += parent.position.y;
        p = parent.parentId;
      }
      return { x, y, right: x + n.width, bottom: y + n.height };
    });
    flow.fitBounds(dependencyBounds(boxes, edges), {
      duration: 200,
      padding: 0.08,
      maxZoom: 1,
    });
  }
  useEffect(() => {
    if (!loaded || !graph) return;
    const filter = JSON.stringify([view.status, view.showClosedStandalone]);
    if (
      lastFilter.current !== null &&
      lastFilter.current !== filter &&
      !pendingJump.current
    ) {
      if (window.matchMedia("(max-width: 760px)").matches) {
        const target = nodes.find((n) => n.type === "issue");
        if (target)
          flow.fitView({
            nodes: [{ id: target.id }],
            minZoom: 0.8,
            maxZoom: 1,
            duration: 200,
          });
      } else fitScene();
    }
    lastFilter.current = filter;
  }, [graph, loaded]);
  const issue =
    selection?.type === "issue" ? graph?.issues.get(selection.id) : null;
  const sections = splitDependencies(
    snapshot?.dependencies || [],
    dependencies.scope,
  );
  const selectedPairs =
    selection?.type === "edge"
      ? graph.groups.find((e) => e.id === selection.id)?.pairs
      : [];
  const relatedPRs = issue
    ? snapshot.prs.filter((p) => p.closes?.includes(issue.id))
    : [];
  const {
    changeDependency,
    connectDependency,
    startDependencyDrag,
    endDependencyDrag,
    removeDependency,
  } = useDependencyDrag({
    dependencyPending,
    issueActionsDisabled,
    setDependencyStatus,
    snapshot,
    graph,
    setDependencyBusy,
    applyActionSnapshot,
    showSuccess,
    dependencyConnected,
    dependencyDrag,
  });

  function focusMap() {
    canvasRef.current?.focus({ preventScroll: true });
  }
  function clearMapSelection() {
    setDetailExpanded(false);
    setHoveredRelation(null);
    setSelection(null);
    setActiveId(null);
    focusMap();
  }
  function selectNode(id, focus = true) {
    if (!id) return;
    setActiveId(id);
    const node = nodes.find((n) => n.id === id);
    setSelection(node?.type === "issue" ? { type: "issue", id } : null);
    if (focus) focusMap();
    if (!node) return;
    let x = node.position.x,
      y = node.position.y,
      parent = node.parentId;
    while (parent) {
      const p = nodes.find((n) => n.id === parent);
      if (!p) break;
      x += p.position.x;
      y += p.position.y;
      parent = p.parentId;
    }
    const viewport = flow.getViewport(),
      box = canvasRef.current.getBoundingClientRect();
    const sx = x * viewport.zoom + viewport.x,
      sy = y * viewport.zoom + viewport.y;
    const width = node.width * viewport.zoom,
      height = Math.min(node.height, 132) * viewport.zoom;
    const dx =
      sx < 16
        ? 16 - sx
        : sx + width > box.width - 16
          ? box.width - 16 - sx - width
          : 0;
    const dy =
      sy < 16
        ? 16 - sy
        : sy + height > box.height - 16
          ? box.height - 16 - sy - height
          : 0;
    if (dx || dy)
      flow.setViewport({ ...viewport, x: viewport.x + dx, y: viewport.y + dy });
  }
  function jump(id) {
    const collapsed = { ...view.collapsed };
    let parent = graph.issues.get(id)?.parent;
    const seen = new Set();
    while (parent && !seen.has(parent)) {
      seen.add(parent);
      collapsed[parent] = false;
      parent = graph.issues.get(parent)?.parent;
    }
    for (const bin of graph.bins)
      if (bin.ids.includes(id)) collapsed[bin.id] = false;
    const target = graph.issues.get(id);
    if (target?.boundary) collapsed.__boundary = false;
    else if (!target?.parent && !graph.children.has(id)) {
      collapsed.__unparented = false;
    }
    const resetFilters =
      !graph.matched.has(id) && !nodes.some((n) => n.id === id);
    const showClosedStandalone =
      target?.state === "closed" &&
      !target.parent &&
      target.parentKnown &&
      !graph.children.has(id);
    pendingJump.current = id;
    set({
      ...(resetFilters
        ? {
            status: "all",
            showClosedStandalone:
              view.showClosedStandalone || showClosedStandalone,
          }
        : {}),
      collapsed,
    });
  }
  useEffect(() => {
    if (
      pendingJump.current &&
      nodes.some((n) => n.id === pendingJump.current)
    ) {
      const id = pendingJump.current;
      const frame = requestAnimationFrame(() => {
        pendingJump.current = null;
        selectNode(id, false);
        requestAnimationFrame(() =>
          flow.fitView({
            nodes: [{ id }],
            minZoom: 0.8,
            maxZoom: 1,
            duration: 200,
          }),
        );
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [nodes]);
  useEffect(() => {
    if (
      !activeId ||
      pendingJump.current ||
      nodes.some((n) => n.id === activeId)
    )
      return;
    let id = graph?.issues.get(activeId)?.parent;
    const seen = new Set();
    while (id && !nodes.some((n) => n.id === id) && !seen.has(id)) {
      seen.add(id);
      id = graph?.issues.get(id)?.parent;
    }
    const next = nodes.find((n) => n.id === id) || nodes[0];
    if (next) selectNode(next.id, false);
    else {
      setActiveId(null);
      setSelection(null);
    }
  }, [nodes, activeId, graph]);
  function closeKeyboard() {
    setKeyboardDialog(false);
    requestAnimationFrame(focusMap);
  }
  useMapKeyboard({
    keyboardDialog,
    mode,
    changeMode,
    issue,
    issueTitleRef,
    issueStatusRef,
    copyPromptRef,
    closeIssueRef,
    canvasRef,
    nodes,
    activeId,
    toggle,
    selectNode,
    setSelection,
    setDetailExpanded,
    focusMap,
    searchRef,
    setKeyboardDialog,
    flow,
    fitScene,
    inspectorRef,
  });

  return (
    <div className={`app${mode === "prs" ? " pr-mode" : ""}`}>
      {snackbar}
      <header className="app-header map-chrome">
        <div className="header-primary">
          <h1 className="atlas-title">
            gh-atlas
            <span className="sr-only">
              {mode === "prs" ? " / PR一覧" : " / 開発マップ"}
            </span>
          </h1>
          {repoSelect}
          <ViewSwitch mode={mode} onChange={changeMode} />
        </div>
        {mode === "prs" ? (
          <div className="pr-header-slot" ref={setHeaderSlot} />
        ) : (
          <MapToolbar
            repoManage={repoManage}
            view={view}
            set={set}
            state={state}
            sending={refreshSending}
            refreshError={refreshError?.message}
            refresh={refresh}
            searchRef={searchRef}
            onJump={jump}
            focusMap={focusMap}
            help={() => setKeyboardDialog(true)}
          />
        )}
      </header>
      <PullRequests
        repo={repo}
        headerSlot={headerSlot}
        repoManage={repoManage}
        active={mode === "prs"}
        state={state}
        onSuccess={(message) => {
          if (message) showSuccess(message);
        }}
        onMerged={(result) => {
          applyActionSnapshot(result.snapshot);
          if (result.warning)
            setActionWarning({ operation: "merge", message: result.warning });
        }}
      />
      {keyboardDialog && <KeyboardDialog onClose={closeKeyboard} />}
      <div className="workspace">
        <main className={selection ? "has-detail" : undefined}>
          {actionWarning && (
            <div className="action-warning" role="alert">
              <span>{actionWarning.message}</span>
              <button
                type="button"
                aria-label="操作結果の警告を閉じる"
                onClick={() => setActionWarning(null)}
              >
                閉じる
              </button>
            </div>
          )}
          {layoutSync.message && (
            <div role="status" className="layout-sync-status">
              {layoutSync.message}
              {/未保存|できません/.test(layoutSync.message) && (
                <button className="text-button" onClick={layoutSync.retry}>
                  再試行
                </button>
              )}
            </div>
          )}
          {dependencyStatus && (
            <div
              className={`dependency-status ${dependencyStatus.kind}`}
              role={dependencyStatus.kind === "error" ? "alert" : "status"}
              aria-live="polite"
            >
              <span>{dependencyStatus.message}</span>
              {dependencyStatus.kind === "error" && dependencyStatus.input && (
                <button
                  disabled={issueActionsDisabled}
                  onClick={() => changeDependency(dependencyStatus.input)}
                >
                  再試行
                </button>
              )}
              {!["saving", "dragging"].includes(dependencyStatus.kind) && (
                <button
                  aria-label="依存関係の通知を閉じる"
                  onClick={() => setDependencyStatus(null)}
                >
                  閉じる
                </button>
              )}
            </div>
          )}
          {notice && (
            <div className="warning" role="alert">
              {notice}
            </div>
          )}
          <div
            className="canvas"
            ref={canvasRef}
            tabIndex={0}
            role="region"
            aria-label="課題マップ。矢印またはControl F B N Pで移動"
          >
            {snapshot && loaded ? (
              <MapFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                panOnScroll
                panOnScrollSpeed={1}
                zoomOnScroll={false}
                zoomActivationKeyCode="Meta"
                minZoom={0.05}
                maxZoom={1.5}
                nodesConnectable={Boolean(state.canEditDependencies)}
                onConnect={connectDependency}
                onConnectStart={startDependencyDrag}
                onConnectEnd={endDependencyDrag}
                connectionLineComponent={DependencyConnection}
                connectOnClick={false}
                isValidConnection={(c) =>
                  c.sourceHandle === "dependency-out" &&
                  c.targetHandle === "dependency-in" &&
                  c.source !== c.target
                }
                nodesDraggable
                selectNodesOnDrag={false}
                nodeDragThreshold={8}
                elementsSelectable
                onNodeDragStart={(_, n) => {
                  setHoveredRelation(null);
                  if (!n.parentId) layoutSync.dragStart();
                }}
                onNodeDragStop={(_, n, dragged) => {
                  if (n.parentId) return;
                  const positions = {
                    ...view.positions,
                    ...Object.fromEntries(
                      dragged
                        .filter((node) => !node.parentId)
                        .map((node) => [node.id, node.position]),
                    ),
                  };
                  set({ positions, viewport: flow.getViewport() });
                  layoutSync.save(positions);
                }}
                deleteKeyCode={null}
                onEdgeMouseMove={(event, edge) =>
                  hoverOnMove(event, "edge", edge.id)
                }
                onEdgeMouseLeave={() => setHoveredRelation(null)}
                onNodeMouseMove={(event, node) =>
                  hoverOnMove(event, "issue", node.id)
                }
                onNodeMouseLeave={() => setHoveredRelation(null)}
                onEdgeClick={(_, e) => setSelection({ type: "edge", id: e.id })}
                onNodeClick={(event, n) => {
                  if (
                    event.metaKey &&
                    !event.ctrlKey &&
                    !event.altKey &&
                    !event.shiftKey &&
                    !event.target.closest(
                      "button, a, input, select, textarea, .react-flow__handle",
                    ) &&
                    n.type === "issue"
                  ) {
                    const url = graph?.issues.get(n.id)?.url;
                    if (url?.startsWith("https://github.com/")) {
                      event.preventDefault();
                      openGitHub(url);
                      return;
                    }
                  }
                  selectNode(n.id);
                }}
                onPaneClick={clearMapSelection}
                onEdgesChange={(changes) => selectChanged(changes, "edge")}
                onNodesChange={(changes) => selectChanged(changes, "issue")}
                onMoveEnd={(_, viewport) => {
                  if (flow.getNodes().some((node) => node.dragging)) return;
                  setView((v) =>
                    v.viewport?.x === viewport.x &&
                    v.viewport.y === viewport.y &&
                    v.viewport.zoom === viewport.zoom
                      ? v
                      : { ...v, viewport },
                  );
                }}
                onInit={(instance) => {
                  if (view.viewport) instance.setViewport(view.viewport);
                  else if (window.matchMedia("(max-width: 760px)").matches) {
                    const target =
                      nodes.find(
                        (n) => n.type === "issue" && !n.data.expanded,
                      ) || nodes[0];
                    if (target)
                      requestAnimationFrame(() =>
                        instance.fitView({
                          nodes: [{ id: target.id }],
                          minZoom: 0.8,
                          maxZoom: 1,
                        }),
                      );
                  } else fitScene();
                }}
                defaultViewport={view.viewport || { x: 20, y: 20, zoom: 0.8 }}
              >
                <DependencyGuide />
                <Background gap={24} size={1} color="#e4e9f0" />
                <Controls showInteractive={false} onFitView={fitScene} />
                <MiniMap
                  position="bottom-left"
                  pannable
                  zoomable
                  nodeColor={(n) =>
                    n.data.boundary
                      ? "#bae6fd"
                      : n.data.expanded
                        ? "#dce9fa"
                        : "#ccd5e1"
                  }
                />
              </MapFlow>
            ) : (
              <div className="empty">
                <RepoIcon size={32} />
                <h2>
                  {state.working
                    ? "GitHubから課題を読み込んでいます"
                    : "取得結果がありません"}
                </h2>
                <p>{state.progress || "更新ボタンから取得できます。"}</p>
              </div>
            )}
            {snapshot && graph?.matched.size === 0 && (
              <div className="empty-overlay">
                条件に一致するIssueがありません。
              </div>
            )}
          </div>
          <IssueInspector
            changeDependency={changeDependency}
            removeDependency={removeDependency}
            selection={selection}
            detailExpanded={detailExpanded}
            inspectorRef={inspectorRef}
            setDetailExpanded={setDetailExpanded}
            clearMapSelection={clearMapSelection}
            issue={issue}
            state={state}
            issueStatusRef={issueStatusRef}
            issueActionsDisabled={issueActionsDisabled}
            setIssueActionSending={setIssueActionSending}
            applyActionSnapshot={applyActionSnapshot}
            reportActionResult={reportActionResult}
            copyPromptRef={copyPromptRef}
            setCopyError={setCopyError}
            showSuccess={showSuccess}
            issueTitleRef={issueTitleRef}
            focusMap={focusMap}
            closeIssueRef={closeIssueRef}
            copyError={copyError}
            jump={jump}
            selectedPairs={selectedPairs}
            graph={graph}
            relatedPRs={relatedPRs}
            sections={sections}
            dependencies={dependencies}
          />

          <footer>
            <span>
              {snapshot?.scopeMode === "open-and-closed-children"
                ? "取得範囲：Open＋親がOpenのClosed・関連する補助情報／PR"
                : "取得範囲：全Issue・PR（Closedを含む）"}{" "}
              · 関係取得不明 {snapshot?.problems.length || 0}件
            </span>
            <span>
              {state.working
                ? state.progress
                : snapshot
                  ? `${snapshot.relationsPending ? "一覧反映済み・依存関係は未確認 " : "最終更新 "}${new Date(snapshot.listUpdatedAt || snapshot.fetchedAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })} JST`
                  : ""}
            </span>
            <details>
              <summary>取得情報</summary>
              <div className="fetch-details">
                {snapshot?.problems.map((p, n) => (
                  <p key={n}>
                    {p.id} · {p.relation}: {p.message}
                  </p>
                ))}
                {snapshot?.problems.length === 0 && (
                  <p>
                    取得エラーなし。範囲外のノードはその先の関係を未取得です。
                  </p>
                )}
              </div>
            </details>
          </footer>
        </main>
      </div>
    </div>
  );
}
export function App({ repo, registrationId, repoSelect, repoManage }) {
  const [client] = useState(() => createRepositoryApi(repo));
  useLayoutEffect(() => () => client.dispose(), [client]);
  return (
    <RepositoryApi.Provider value={client}>
      <ReactFlowProvider>
        <MapApp
          registrationId={registrationId}
          repo={repo}
          repoSelect={repoSelect}
          repoManage={repoManage}
        />
      </ReactFlowProvider>
    </RepositoryApi.Provider>
  );
}
