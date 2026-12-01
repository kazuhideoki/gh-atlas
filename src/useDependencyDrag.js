import { validateDependency } from "../lib/dependency-edit.mjs";
import { useRepositoryApi } from "./RepositoryApi.js";
export function useDependencyDrag({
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
}) {
  const { repoFetch } = useRepositoryApi();
  async function changeDependency(input) {
    if (dependencyPending.current) return;
    if (issueActionsDisabled) {
      setDependencyStatus({
        kind: "error",
        input,
        message:
          "別の保存処理中です。完了後に再試行してください。まだ依存関係は保存していません。",
      });
      return;
    }
    try {
      validateDependency(snapshot, input, { deferGraphCheck: true });
    } catch (e) {
      setDependencyStatus({ kind: "error", message: e.message });
      return;
    }
    const dependent = graph.issues.get(input.source),
      prerequisite = graph.issues.get(input.target);
    const pair = `#${prerequisite.number} → #${dependent.number}`;
    dependencyPending.current = true;
    setDependencyBusy(true);
    setDependencyStatus({
      kind: "saving",
      message: `${pair}：前提を確認してGitHubに${input.action === "note" ? "依存理由を保存" : input.action === "add" ? "保存" : "解除を反映"}しています…`,
    });
    try {
      const response = await repoFetch("/api/dependencies", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Task-Map": "dependency",
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(30000),
      });
      const result = await response.json();
      if (result.snapshot) applyActionSnapshot(result.snapshot);
      if (!response.ok)
        throw Error(result.error || "依存関係を保存できませんでした。");
      setDependencyStatus(
        result.warning ? { kind: "error", message: result.warning } : null,
      );
      if (!result.warning)
        showSuccess(
          `${pair}：GitHubに${input.action === "note" ? "依存理由を保存" : input.action === "add" ? "保存" : "解除を反映"}しました。`,
        );
      return true;
    } catch (e) {
      setDependencyStatus({
        kind: "error",
        input,
        message: e.message || "保存を確認できませんでした。更新してください。",
      });
      return false;
    } finally {
      dependencyPending.current = false;
      setDependencyBusy(false);
    }
  }
  function connectDependency(connection) {
    dependencyConnected.current = true;
    void changeDependency({
      action: "add",
      source: connection.target,
      target: connection.source,
    });
  }
  function startDependencyDrag(_, start) {
    dependencyDrag.current = start;
    dependencyConnected.current = false;
    const issue = graph.issues.get(start.nodeId);
    setDependencyStatus({
      kind: "dragging",
      message: `#${issue?.number} ${start.handleType === "source" ? "を前提にする後続" : "の前提となる課題"}のカードにドロップしてください。`,
    });
  }
  function endDependencyDrag(event) {
    const start = dependencyDrag.current;
    dependencyDrag.current = null;
    if (!start || dependencyConnected.current) return;
    const point = event.changedTouches?.[0] || event;
    const element = document.elementFromPoint(point.clientX, point.clientY);
    const targetId = element?.closest("[data-issue-id]")?.dataset.issueId;
    if (targetId) {
      connectDependency(
        start.handleType === "source"
          ? { source: start.nodeId, target: targetId }
          : { source: targetId, target: start.nodeId },
      );
    } else {
      setDependencyStatus({
        kind: "error",
        message:
          "接続先のカードが選ばれなかったため保存していません。青い点から相手のカードへドラッグしてください。",
      });
    }
  }
  function removeDependency(pair) {
    const dependent = graph.issues.get(pair.source),
      prerequisite = graph.issues.get(pair.target);
    if (
      window.confirm(
        `#${dependent.number} の前提から #${prerequisite.number} を解除しますか？`,
      )
    )
      void changeDependency({ ...pair, action: "remove" });
  }
  return {
    changeDependency,
    connectDependency,
    startDependencyDrag,
    endDependencyDrag,
    removeDependency,
  };
}
