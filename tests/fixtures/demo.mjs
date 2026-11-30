import { snapshotVersion } from "../../lib/snapshot.mjs";
export function demo() {
  const repo = "demo/task-map";
  const rows = [
    [101, "録音基盤", "parent", "started", null],
    [102, "デバイス連携", "task", "started", 101],
    [103, "音声バッファ", "task", "completed", 101],
    [104, "ストレージ", "task", "open", 101],
    [105, "エラー処理", "task", "open", 101],
    [106, "文字起こし", "parent", "started", null],
    [107, "言語検出", "spike", "open", 106],
    [108, "結果整形", "task", "open", 106],
    [109, "配布", "parent", "open", null],
    [110, "エクスポート", "task", "open", 109],
    [111, "実機で確認", "task", "open", 109],
    [112, "設定の見直し", "unknown", "unknown", null],
    [113, "認証基盤", "task", "unknown", null],
  ];
  const issues = rows.map(([number, title, kind, status, parent]) => ({
    id: `${repo}#${number}`,
    repo,
    number,
    title,
    kind,
    status,
    parent: parent ? `${repo}#${parent}` : null,
    state: status === "completed" ? "closed" : "open",
    url: `https://github.com/${repo}/issues/${number}`,
    githubStatusKnown: status !== "unknown",
    githubStatus:
      status === "started"
        ? { name: "In progress", category: "started" }
        : status === "completed"
          ? { name: "Done", category: "completed" }
          : null,
    stateReason: status === "completed" ? "completed" : "",
    boundary: number === 113,
    parentKnown: true,
    childrenKnown: true,
    dependenciesKnown: number !== 112 && number !== 113,
  }));
  issues[1].sessions = [
    {
      provider: "codex-local",
      id: "demo-session",
      url: "codex://threads/demo-session",
      startedAt: "2026-10-16T01:00:00Z",
    },
  ];
  issues[4].sessions = [
    {
      provider: "codex-cloud",
      id: "task_demo",
      url: "https://chatgpt.com/codex/tasks/task_demo",
      startedAt: "2026-10-16T01:00:00Z",
    },
  ];
  return {
    version: snapshotVersion,
    repo,
    demo: true,
    fetchedAt: "2026-10-15T08:30:00Z",
    scope: "Synthetic demonstration",
    issues,
    dependencies: [
      [107, 102],
      [108, 103],
      [110, 104],
      [111, 105],
      [105, 113],
    ].map(([s, t]) => ({ source: `${repo}#${s}`, target: `${repo}#${t}` })),
    prs: [
      {
        id: "pr:demo/task-map#201",
        number: 201,
        repo,
        title: "音声バッファの修正",
        url: "https://github.com/demo/task-map/pull/201",
        status: "merged",
        primary: { status: "linked", id: `${repo}#103` },
        closes: [`${repo}#103`],
        closesKnown: true,
      },
      {
        id: "pr:demo/task-map#202",
        number: 202,
        repo,
        title: "ドキュメント表記の修正",
        url: "https://github.com/demo/task-map/pull/202",
        status: "open",
        primary: { status: "none" },
        closes: [],
        closesKnown: true,
      },
      ...[
        [
          203,
          "設定画面の操作を整理する",
          "draft",
          { ci: "PENDING", reviewDecision: "REVIEW_REQUIRED" },
        ],
        [
          204,
          "ビルド依存を更新する",
          "open",
          {
            ci: "FAILURE",
            mergeState: "UNSTABLE",
            author: "dependabot",
            creationSource: "dependabot",
            automationSources: ["dependabot"],
            automationKnown: true,
          },
        ],
        [
          205,
          "検索結果の読みやすさを改善する",
          "open",
          {
            reviewDecision: "CHANGES_REQUESTED",
            author: "github-actions",
            creationSource: "codex-ci",
            automationSources: ["codex-ci"],
            automationKnown: true,
            unresolved: 2,
            mergeState: "BLOCKED",
          },
        ],
        [
          206,
          "ヘルプの案内を更新する",
          "open",
          {
            mergeable: "CONFLICTING",
            mergeState: "DIRTY",
            author: "demo-maintainer",
            automationSources: ["dependabot", "github-actions"],
            automationKnown: true,
          },
        ],
      ].map(([number, title, status, extra]) => ({
        id: `pr:${repo}#${number}`,
        repo,
        number,
        title,
        status,
        url: `https://github.com/demo/task-map/pull/${number}`,
        primary: { status: "none" },
        closes: [],
        closesKnown: true,
        ...extra,
      })),
    ],
    problems: [
      {
        id: `${repo}#112`,
        relation: "dependencies",
        message: "Demo: relation unavailable",
      },
    ],
  };
}
