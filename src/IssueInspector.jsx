import { statusBasis, issueFilter } from "../lib/issue-status.mjs";
import {
  prerequisiteState,
  prerequisiteText,
} from "../lib/dependency-view.mjs";
import { Link, IssueStatus, PRStatus } from "./IssuePresentation.jsx";
import DependencyReason from "./DependencyReason.jsx";
import DetailToggle from "./DetailToggle.jsx";
import {
  XIcon,
  LinkExternalIcon,
  CopyIcon,
  GitPullRequestIcon,
} from "@primer/octicons-react";
import IssueStatusPicker from "./IssueStatusPicker.jsx";
import IssueTitle from "./IssueTitle.jsx";
import IssueClose from "./IssueClose.jsx";
function IssueStatusNote({ issue }) {
  if (issue.state === "closed" && issue.status === "unknown") {
    return (
      <span className="issue-status-note">
        {issue.githubStatus && issue.githubStatus.category !== issue.stateReason
          ? statusBasis(issue)
          : "終了理由を取得できません"}
      </span>
    );
  }
  if (
    issue.state === "open" &&
    issue.githubStatus &&
    issue.status === "unknown"
  ) {
    return <span className="issue-status-note">{statusBasis(issue)}</span>;
  }
  return null;
}
function DependencyList({
  pairs,
  issues,
  contextId,
  onJump,
  onRemove,
  onSaveReason,
  busy,
}) {
  return pairs.map((pair) => {
    const dependent = issues.get(pair.source),
      prerequisite = issues.get(pair.target);
    if (!dependent || !prerequisite) return null;
    const state = prerequisiteState(pair, issues);
    return (
      <div
        className="relation dependency-relation"
        key={`${pair.source}->${pair.target}`}
      >
        <div className="dependency-description">
          <div className="relation-sentence">
            <Link item={dependent}>#{dependent.number}</Link>
            <span>の完了には、</span>
            <Link item={prerequisite}>#{prerequisite.number}</Link>
            <span>の成果が必要</span>
          </div>
          {pair.target !== contextId && (
            <div className="relation-task">
              <span>前提：</span>
              <Link item={prerequisite}>{prerequisite.title}</Link>
            </div>
          )}
          {pair.source !== contextId && (
            <div className="relation-task">
              <span>後続：</span>
              <Link item={dependent}>{dependent.title}</Link>
            </div>
          )}
        </div>
        <DependencyReason
          pair={pair}
          issues={issues}
          onSave={onSaveReason}
          busy={busy}
        />
        {onJump && (
          <span className="relation-jumps">
            <button onClick={() => onJump(pair.target)}>前提へ移動</button>
            <button onClick={() => onJump(pair.source)}>後続へ移動</button>
          </span>
        )}
        {onRemove && !dependent.boundary && !prerequisite.boundary && (
          <button disabled={busy} onClick={() => onRemove(pair)}>
            依存を解除
          </button>
        )}
        <span className={`prerequisite-status ${state}`}>
          {prerequisiteText[state]}
        </span>
      </div>
    );
  });
}
function DependencySection({
  title,
  pairs,
  issues,
  empty,
  contextId,
  onJump,
  onSaveReason,
  busy,
}) {
  return (
    <section className="dependency-section">
      <h3>
        {title} <span>{pairs.length}件</span>
      </h3>
      {pairs.length ? (
        <DependencyList
          pairs={pairs}
          onSaveReason={onSaveReason}
          busy={busy}
          issues={issues}
          contextId={contextId}
          onJump={onJump}
        />
      ) : (
        <p className="muted">{empty}</p>
      )}
    </section>
  );
}
export function IssueInspector({
  changeDependency,
  removeDependency,
  selection,
  detailExpanded,
  inspectorRef,
  setDetailExpanded,
  clearMapSelection,
  issue,
  state,
  issueStatusRef,
  issueActionsDisabled,
  setIssueActionSending,
  applyActionSnapshot,
  reportActionResult,
  copyPromptRef,
  setCopyError,
  showSuccess,
  issueTitleRef,
  focusMap,
  closeIssueRef,
  copyError,
  jump,
  selectedPairs,
  graph,
  relatedPRs,
  sections,
  dependencies,
}) {
  return (
    <section
      className={`inspector ${selection ? "has-selection" : ""} ${detailExpanded ? "expanded" : ""}`}
      ref={inspectorRef}
      tabIndex={-1}
      aria-label="選択した課題・依存の詳細"
    >
      <div className="mobile-detail-controls">
        <DetailToggle expanded={detailExpanded} onChange={setDetailExpanded} />
        <button
          type="button"
          className="mobile-detail-close"
          aria-label="詳細を閉じる"
          onClick={clearMapSelection}
        >
          <XIcon size={18} aria-hidden="true" />
        </button>
      </div>
      <div className="inspector-heading">
        <h2>
          {issue ? (
            <Link item={issue} shortcuts="O">
              #{issue.number} {issue.title}
              {"\u00a0"}
              <LinkExternalIcon size={16} />
              {issue.url?.startsWith("https://github.com/") && (
                <kbd className="issue-link-shortcut" aria-hidden="true">
                  O
                </kbd>
              )}
            </Link>
          ) : selection?.type === "edge" ? (
            "選択中の依存関係"
          ) : (
            "課題のまとまりをひらく"
          )}
        </h2>
      </div>
      {!selection ? (
        <p className="muted">
          課題を選ぶと、完了に必要な前提と後続を確認できます。線を選ぶと元のIssue同士の関係を表示します。
          {state.canEditDependencies &&
            "依存の追加は、前提カード右端と後続カード左端の丸をどちらからでもドラッグして接続できます。親カードへの接続は親Issue自身が対象です。"}
        </p>
      ) : (
        <>
          {issue && (
            <div className="detail-meta">
              <IssueStatus
                issue={issue}
                showDetail={
                  issue.state === "closed" && issue.status !== "unknown"
                }
              />
              {issue.state === "open" &&
                (!issue.boundary && state.canChangeStatus ? (
                  <IssueStatusPicker
                    key={`status:${issue.id}`}
                    triggerRef={issueStatusRef}
                    issue={issue}
                    disabled={issueActionsDisabled}
                    onBusyChange={setIssueActionSending}
                    onChanged={(result) => {
                      applyActionSnapshot(result.snapshot);
                      reportActionResult(
                        "status",
                        result,
                        "Issue ステータスを変更しました。",
                      );
                    }}
                  />
                ) : (
                  <span className={`issue-status-detail ${issueFilter(issue)}`}>
                    {issue.githubStatus?.name ??
                      (issue.githubStatusKnown ? "未設定" : "取得不可")}
                  </span>
                ))}
              <IssueStatusNote issue={issue} />
              {!issue.dependenciesKnown && (
                <span className="issue-status-note">依存取得不明</span>
              )}
            </div>
          )}
          {issue && (
            <div className="inspector-actions">
              {issue.state === "open" && !issue.boundary && (
                <button
                  ref={copyPromptRef}
                  className="primary"
                  aria-keyshortcuts="Meta+C"
                  onClick={async () => {
                    setCopyError(null);
                    try {
                      await navigator.clipboard.writeText(
                        `gh-atlas: ${issue.repo}#${issue.number} の対応をしたい\n${issue.title}\n${issue.url}\n`,
                      );
                      showSuccess("着手文面をコピーしました");
                    } catch {
                      setCopyError({
                        issueId: issue.id,
                        message: `コピーできませんでした。もう一度コピーするか、エージェントへの指示の先頭に Issue ${issue.number} を追加してください。`,
                      });
                    }
                  }}
                >
                  <CopyIcon />
                  着手文面をコピー <kbd>⌘C</kbd>
                </button>
              )}

              {!issue.boundary && state.canChangeTitle && (
                <IssueTitle
                  key={`title:${issue.id}`}
                  triggerRef={issueTitleRef}
                  issue={issue}
                  disabled={issueActionsDisabled}
                  onBusyChange={setIssueActionSending}
                  onDismiss={focusMap}
                  onRenamed={(result) => {
                    applyActionSnapshot(result.snapshot);
                    reportActionResult(
                      "title",
                      result,
                      "Issueのタイトルを変更しました。",
                    );
                  }}
                />
              )}
              {issue.state === "open" && !issue.boundary && state.canClose && (
                <IssueClose
                  key={`close:${issue.id}`}
                  triggerRef={closeIssueRef}
                  issue={issue}
                  disabled={issueActionsDisabled}
                  onBusyChange={setIssueActionSending}
                  onClosed={(result) => {
                    applyActionSnapshot(result.snapshot);
                    reportActionResult(
                      "close",
                      result,
                      `#${issue.number} を完了としてCloseしました。`,
                    );
                  }}
                />
              )}
            </div>
          )}
          {issue && copyError?.issueId === issue.id && (
            <p className="copy-error" role="alert">
              {copyError.message}
            </p>
          )}
          <div className="relations">
            {selection?.type === "edge" && (
              <DependencyList
                onJump={jump}
                onSaveReason={
                  state.canEditDependencies ? changeDependency : undefined
                }
                pairs={selectedPairs || []}
                onRemove={
                  state.canEditDependencies ? removeDependency : undefined
                }
                busy={issueActionsDisabled}
                issues={graph.issues}
              />
            )}
            {selection?.type === "edge" && !selectedPairs?.length && (
              <p className="muted">
                この線は現在の表示にありません。課題または線を選び直してください。
              </p>
            )}
            {relatedPRs.map((p) => (
              <div className="relation" key={p.id}>
                <Link item={p}>
                  <GitPullRequestIcon /> PR #{p.number} {p.title}
                </Link>
                <PRStatus pr={p} />
                <small>
                  {!p.closesKnown
                    ? "終了対象の取得が不完全"
                    : "GitHubの終了対象"}
                </small>
              </div>
            ))}
            {issue && (
              <details className="dependency-footer" key={issue.id}>
                <summary>
                  <span>
                    前提{" "}
                    {issue.dependenciesKnown
                      ? `${sections.prerequisites.length}件`
                      : "取得不明"}
                  </span>
                  <span>後続 {sections.downstream.length}件</span>
                  {dependencies.scope.size > 1 && (
                    <span>子Issue間 {sections.internal.length}件</span>
                  )}
                  <small>取得した範囲</small>
                </summary>
                <DependencySection
                  onSaveReason={
                    state.canEditDependencies ? changeDependency : undefined
                  }
                  busy={issueActionsDisabled}
                  onJump={jump}
                  title={
                    dependencies.scope.size > 1
                      ? "この領域で必要な前提"
                      : "完了に必要な前提"
                  }
                  pairs={sections.prerequisites}
                  issues={graph.issues}
                  contextId={issue.id}
                  empty={
                    issue.dependenciesKnown
                      ? "取得した範囲に前提はありません。"
                      : "前提を確認できていません。"
                  }
                />
                <DependencySection
                  onSaveReason={
                    state.canEditDependencies ? changeDependency : undefined
                  }
                  busy={issueActionsDisabled}
                  onJump={jump}
                  title="この成果を待つ後続"
                  pairs={sections.downstream}
                  issues={graph.issues}
                  contextId={issue.id}
                  empty="取得した範囲に後続はありません。"
                />
                {sections.internal.length > 0 && (
                  <DependencySection
                    onSaveReason={
                      state.canEditDependencies ? changeDependency : undefined
                    }
                    busy={issueActionsDisabled}
                    onJump={jump}
                    title="領域内の子Issue間の前提"
                    pairs={sections.internal}
                    issues={graph.issues}
                    contextId={issue.id}
                  />
                )}
              </details>
            )}
          </div>
        </>
      )}
    </section>
  );
}
