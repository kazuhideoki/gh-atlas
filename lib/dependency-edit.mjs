import {
  readDependencyNotes,
  writeDependencyNote,
  validReason,
} from "./dependency-notes.mjs";
import { key, normalizeIssue } from "./github.mjs";

export class DependencyError extends Error {}

// 入力は保存形式（後続 source → 前提 target）。描画の向きとは逆。
export function validateDependency(
  snapshot,
  input,
  { deferGraphCheck = false } = {},
) {
  const fail = (message) => {
    throw new DependencyError(message);
  };
  if (!input || !["add", "remove", "note"].includes(input.action))
    fail("依存関係の操作を確認してください。");
  const source = snapshot?.issues.find((i) => i.id === input.source);
  const target = snapshot?.issues.find((i) => i.id === input.target);
  if (
    !source ||
    !target ||
    [source, target].some((i) => i.boundary || i.repo !== snapshot.repo)
  )
    fail("同じリポジトリの取得済みIssueを選んでください。");
  if (source.id === target.id) fail("自分自身を前提にはできません。");
  const exists = snapshot.dependencies.some(
    (p) => p.source === source.id && p.target === target.id,
  );
  if (input.action === "note") {
    if (!exists) fail("この依存関係は見つかりません。更新してください。");
    if (
      !validReason(input.reason) ||
      !(input.expectedReason === null || validReason(input.expectedReason))
    )
      fail(
        "依存理由は500文字以内で入力してください。制御文字やHTMLコメントは使えません。",
      );
    if (source.dependencyNotesError) fail(source.dependencyNotesError);
  } else if (input.action === "remove") {
    if (!exists) fail("この依存関係は見つかりません。更新してください。");
  } else {
    if (deferGraphCheck) return { source, target };
    if (exists) fail("この依存関係は登録済みです。");
    const seen = new Set([target.id]);
    for (const id of seen) {
      if (id === source.id) fail("循環する依存関係は追加できません。");
      if (!snapshot.issues.find((i) => i.id === id)?.dependenciesKnown)
        fail("前提の依存関係が未取得です。更新してから再実行してください。");
      for (const p of snapshot.dependencies)
        if (p.source === id) seen.add(p.target);
    }
    if (!source.dependenciesKnown)
      fail("依存関係が未取得です。更新してください。");
  }
  return { source, target };
}

export function applyDemoDependency(snapshot, input) {
  validateDependency(snapshot, input);
  if (input.action === "note") {
    const source = snapshot.issues.find((i) => i.id === input.source);
    const notes = { ...source.dependencyNotes };
    if ((notes[input.target] ?? null) !== input.expectedReason)
      throw new DependencyError(
        "依存理由が変更されています。更新してから再実行してください。",
      );
    if (input.reason.trim()) notes[input.target] = input.reason.trim();
    else delete notes[input.target];
    return {
      ...snapshot,
      issues: snapshot.issues.map((i) =>
        i.id === source.id
          ? { ...i, dependencyNotes: notes, dependencyNotesError: null }
          : i,
      ),
    };
  }
  return {
    ...snapshot,
    dependencies:
      input.action === "add"
        ? [
            ...snapshot.dependencies,
            { source: input.source, target: input.target },
          ]
        : snapshot.dependencies.filter(
            (p) => p.source !== input.source || p.target !== input.target,
          ),
  };
}

// GitHubの数値IDを解決し、書き込み後のblocked_byを再取得して確定する。
export async function editDependency(snapshot, input, request) {
  const { source, target } = validateDependency(snapshot, input, {
    deferGraphCheck: true,
  });
  if (input.action === "note")
    return editNote(snapshot, input, request, source, target);
  if (input.action === "add") {
    // 表示用の取得範囲・キャッシュとは独立に、Closedや境界を含む前提を検証する。
    const checked = structuredClone(snapshot);
    const pending = new Set([source.id, target.id]);
    try {
      for (const id of pending) {
        if (pending.size > 200)
          throw new DependencyError(
            "前提の確認が上限（200件）を超えました。保存はしていません。GitHubで依存関係を確認してください。",
          );
        const issue = checked.issues.find((i) => i.id === id);
        const blockers = await readBlockers(issue, request);
        checked.dependencies = checked.dependencies.filter(
          (p) => p.source !== id,
        );
        for (const blocker of blockers) {
          if (!checked.issues.some((i) => i.id === blocker.id))
            checked.issues.push(blocker);
          checked.dependencies.push({ source: id, target: blocker.id });
          // 後続の他の前提は循環判定に不要。
          if (id !== source.id) pending.add(blocker.id);
        }
        issue.dependenciesKnown = true;
      }
    } catch (error) {
      if (error instanceof DependencyError) throw error;
      throw new DependencyError(
        "前提の依存関係を確認できませんでした。保存はしていません。通信状態とGitHubへのアクセスを確認して再試行してください。",
      );
    }
    validateDependency(checked, input);
  }
  const root = `/repos/${snapshot.repo}/issues`;
  const [dependent, prerequisite] = await Promise.all([
    request(`${root}/${source.number}`),
    request(`${root}/${target.number}`),
  ]);
  if (
    dependent.pull_request ||
    prerequisite.pull_request ||
    dependent.number !== source.number ||
    prerequisite.number !== target.number ||
    !Number.isSafeInteger(prerequisite.id) ||
    prerequisite.id <= 0
  )
    throw new Error("Invalid issue response");
  const path = `${root}/${source.number}/dependencies/blocked_by`;
  await request(
    input.action === "add" ? path : `${path}/${prerequisite.id}`,
    input.action === "add" ? { issue_id: prerequisite.id } : undefined,
    input.action === "add" ? "POST" : "DELETE",
  );
  const blockers = await readBlockers(source, request);
  if (blockers.some((i) => i.id === target.id) !== (input.action === "add"))
    throw new Error("Dependency not confirmed");
  const issues = new Map(snapshot.issues.map((i) => [i.id, i]));
  for (const blocker of blockers)
    if (!issues.has(blocker.id)) issues.set(blocker.id, blocker);
  issues.set(source.id, { ...source, dependenciesKnown: true });
  return {
    ...snapshot,
    issues: [...issues.values()],
    dependencies: [
      ...snapshot.dependencies.filter((p) => p.source !== source.id),
      ...blockers.map((i) => ({
        source: source.id,
        target: key(i.repo, i.number),
      })),
    ],
    problems: (snapshot.problems || []).filter(
      (p) => !(p.id === source.id && p.relation === "dependencies"),
    ),
  };
}

async function readBlockers(issue, request) {
  const path = `/repos/${issue.repo}/issues/${issue.number}/dependencies/blocked_by`;
  const blockers = [];
  for (let page = 1; ; page++) {
    if (page > 100) throw new Error("Incomplete dependencies");
    const rows = await request(`${path}?per_page=100&page=${page}`);
    if (!Array.isArray(rows)) throw new Error("Invalid dependencies response");
    for (const row of rows) {
      const match = row.html_url?.match(
        /^https:\/\/github\.com\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)$/,
      );
      if (!match || Number(match[2]) !== row.number || row.pull_request)
        throw new Error("Invalid dependency issue");
      blockers.push(
        normalizeIssue({ ...row, url: row.html_url }, match[1], true),
      );
    }
    if (rows.length < 100) break;
  }
  return blockers;
}

// 最新本文を基に編集し、同じ理由の競合と直前の本文変更を検出する。
async function editNote(snapshot, input, request, source, target) {
  const path = `/repos/${snapshot.repo}/issues/${source.number}`;
  const current = await request(path);
  if (
    current.pull_request ||
    current.number !== source.number ||
    (current.body != null && typeof current.body !== "string")
  )
    throw new Error("Invalid issue response");
  current.body ??= "";
  let notes;
  try {
    notes = readDependencyNotes(current.body, source.repo).notes;
  } catch (error) {
    throw new DependencyError(error.message);
  }
  if ((notes[target.id] ?? null) !== input.expectedReason)
    throw new DependencyError(
      "依存理由が変更されています。更新してから再実行してください。",
    );
  let exists = false;
  for (let page = 1; ; page++) {
    if (page > 100) throw new Error("Incomplete dependencies");
    const rows = await request(
      `${path}/dependencies/blocked_by?per_page=100&page=${page}`,
    );
    if (!Array.isArray(rows)) throw new Error("Invalid dependencies response");
    exists ||= rows.some(
      (row) =>
        row.number === target.number &&
        row.html_url ===
          `https://github.com/${target.repo}/issues/${target.number}`,
    );
    if (rows.length < 100) break;
  }
  if (!exists)
    throw new DependencyError(
      "依存関係が変更されています。更新してから再実行してください。",
    );
  const body = writeDependencyNote(
    current.body,
    source.repo,
    target.id,
    input.reason,
  );
  const latest = await request(path);
  if (
    (latest.body ?? "") !== current.body ||
    latest.updated_at !== current.updated_at
  )
    throw new DependencyError(
      "Issue本文が変更されています。更新してから再実行してください。",
    );
  if (body !== current.body) await request(path, { body }, "PATCH");
  const confirmed = await request(path);
  if (
    confirmed.pull_request ||
    confirmed.number !== source.number ||
    (confirmed.body ?? "") !== body
  )
    throw new Error("Dependency reason not confirmed");
  return {
    ...snapshot,
    issues: snapshot.issues.map((i) =>
      i.id === source.id
        ? {
            ...i,
            dependencyNotes: readDependencyNotes(body, source.repo).notes,
            dependencyNotesError: null,
            updatedAt: confirmed.updated_at || i.updatedAt,
          }
        : i,
    ),
  };
}
