import {
  related,
  StateBadge,
  GitHubLink,
  Updated,
  CreationSource,
  Ci,
  Review,
  MergeState,
  states,
} from "./PullRequestIndicators.jsx";
import { LinkExternalIcon, GitMergeIcon } from "@primer/octicons-react";
import PullRequestStateChange from "./PullRequestStateChange.jsx";

import Markdown from "./Markdown.jsx";
export function PullRequestDetail({
  panel,
  chosen,
  setSelected,
  table,
  detailLoading,
  detailError,
  permissions,
  draftButton,
  merging,
  closeBusy,
  setDraftBusy,
  readDetail,
  selected,
  refresh,
  setDetail,
  setWarning,
  setSummary,
  onMerged,
  onSuccess,
  mergeButton,
  blockReason,
  draftBusy,
  prepareMerge,
  closeButton,
  setCloseBusy,
}) {
  return (
    <aside
      className="pr-detail"
      tabIndex={-1}
      ref={panel}
      aria-label={`PR #${chosen.number} 詳細`}
    >
      <div className="pr-detail-heading">
        <StateBadge pr={chosen} />
        <button
          aria-label="PR詳細を閉じる"
          onClick={() => {
            setSelected(null);
            table.current?.focus();
          }}
        >
          閉じる <kbd>Esc</kbd>
        </button>
      </div>
      <h2>
        <GitHubLink url={chosen.url}>
          #{chosen.number} {chosen.title} <LinkExternalIcon size={16} />
        </GitHubLink>
      </h2>
      <p className="muted">
        {chosen.author} · <Updated value={chosen.updatedAt} />
      </p>
      <p className="pr-origin-detail">
        作成・修正経路 <CreationSource pr={chosen} />
      </p>
      <p className="pr-branches">
        {chosen.headRef || "未取得"} → {chosen.baseRef || "未取得"}
      </p>
      <div className="pr-detail-status">
        <span>
          CI <Ci pr={chosen} />
        </span>
        <span>
          レビュー <Review pr={chosen} />
        </span>
        <span>
          未解決スレッド{" "}
          {chosen.unresolved == null
            ? "未取得"
            : `${chosen.unresolved}${chosen.threadsKnown ? "" : "+"}件`}
        </span>
        <span>
          GitHubの条件: <MergeState pr={chosen} />
        </span>
      </div>
      {detailLoading && <p role="status">最新のPR情報を確認中…</p>}
      {detailError && (
        <p className="pr-error" role="alert">
          {detailError}
        </p>
      )}
      <div className="pr-detail-links">
        <GitHubLink url={`${chosen.url}/files`}>
          差分 {chosen.changedFiles ?? "—"}ファイル
        </GitHubLink>
        <GitHubLink url={`${chosen.url}/checks`}>チェック</GitHubLink>
        <GitHubLink url={`${chosen.url}#pullrequestreview`}>
          レビュー
        </GitHubLink>
      </div>
      <p className="muted">
        変更行 <span className="pr-additions">+{chosen.additions ?? "—"}</span>{" "}
        / <span className="pr-deletions">−{chosen.deletions ?? "—"}</span>
      </p>
      <div className="pr-merge-actions">
        <PullRequestStateChange
          key={chosen.number}
          pr={chosen}
          permissions={permissions}
          triggerRef={draftButton}
          disabled={detailLoading || merging || closeBusy}
          onBusyChange={setDraftBusy}
          onRefresh={() => {
            readDetail(selected);
            refresh();
          }}
          onChanged={(result) => {
            setDetail(result);
            setWarning(result.warning || "");
            setSummary((previous) =>
              previous
                ? {
                    ...previous,
                    checkedAt: result.checkedAt,
                    prs: previous.prs.map((pr) =>
                      pr.number === result.pr.number
                        ? { ...pr, ...result.pr }
                        : pr,
                    ),
                  }
                : previous,
            );
            onMerged(result);
            onSuccess(
              result.warning
                ? ""
                : `PR #${result.pr.number} を${states[result.pr.status]}に切り替えました。`,
            );
            refresh();
          }}
        />
        <button
          className="primary pr-merge-button"
          ref={mergeButton}
          disabled={
            Boolean(blockReason) ||
            detailLoading ||
            draftBusy ||
            closeBusy ||
            merging
          }
          aria-keyshortcuts="M"
          onClick={prepareMerge}
        >
          <GitMergeIcon size={16} />
          マージを確認 <kbd>M</kbd>
        </button>
        <PullRequestStateChange
          key={`close-${chosen.number}`}
          action="close"
          pr={chosen}
          permissions={permissions}
          triggerRef={closeButton}
          disabled={detailLoading || draftBusy || merging}
          onBusyChange={setCloseBusy}
          onRefresh={() => {
            readDetail(selected);
            refresh();
          }}
          onChanged={(result) => {
            setDetail(result);
            setWarning(result.warning || "");
            onMerged(result);
            onSuccess(
              result.warning
                ? ""
                : `PR #${result.pr.number} を${states[result.pr.status]}にしました。`,
            );
            refresh();
            requestAnimationFrame(() => table.current?.focus());
          }}
        />
        <button
          disabled={detailLoading || draftBusy || closeBusy || merging}
          onClick={() => readDetail(selected)}
        >
          最新情報を取得
        </button>
      </div>
      {permissions?.mergeOnGitHub && chosen.status === "open" ? (
        <p className="muted">
          ホスト版では{" "}
          <GitHubLink url={chosen.url}>GitHub の PR 画面</GitHubLink>
          でマージしてください。
        </p>
      ) : (
        blockReason && <p className="muted">{blockReason}</p>
      )}
      {!blockReason && (
        <p className="muted">
          GitHubの条件を満たしています。内容を確認してマージを判断してください。
        </p>
      )}
      <h3>関連Issue</h3>
      <div className="pr-detail-links">
        {related(chosen).map((id) => {
          const [repo, number] = id.split("#");
          return (
            <GitHubLink
              key={id}
              url={`https://github.com/${repo}/issues/${number}`}
            >
              #{number}
            </GitHubLink>
          );
        })}
        {!related(chosen).length && (
          <span className="muted">
            {chosen.primary?.status === "none" && chosen.closesKnown
              ? "関連Issueなし"
              : "関連Issue未確認"}
          </span>
        )}
      </div>
      <h3>PR本文</h3>
      <Markdown baseUrl={chosen.url + "/"}>
        {chosen.body === undefined
          ? "本文は未取得です。"
          : chosen.body || "本文はありません。"}
      </Markdown>
      <h3>最近のレビュー</h3>
      {chosen.reviews?.length ? (
        chosen.reviews.map((review, index) => (
          <article className="pr-review" key={index}>
            <GitHubLink url={review.url}>
              {review.author?.login || "不明"} ·{" "}
              {{
                APPROVED: "承認",
                CHANGES_REQUESTED: "変更要求",
                COMMENTED: "コメント",
                DISMISSED: "取り消し",
              }[review.state] || review.state}
            </GitHubLink>
            <Markdown baseUrl={chosen.url + "/"}>
              {review.body || "本文なし"}
            </Markdown>
          </article>
        ))
      ) : (
        <p className="muted">
          {chosen.reviews
            ? "レビューはありません。"
            : "取得中、または未取得です。"}
        </p>
      )}
      {chosen.moreReviews && (
        <GitHubLink url={chosen.url}>過去のレビューをGitHubで見る</GitHubLink>
      )}
    </aside>
  );
}
