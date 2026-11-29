import test from "node:test";
import assert from "node:assert/strict";
import {
  readDependencyNotes,
  writeDependencyNote,
  dependencyTooltip,
} from "../lib/dependency-notes.mjs";
import { normalizeIssue } from "../lib/github.mjs";
import {
  applyDemoDependency,
  editDependency,
} from "../lib/dependency-edit.mjs";
import { githubRequest } from "../worker/github.js";

const repo = "example/project";
const id = (n) => `${repo}#${n}`;
const reason = "確定した料金ルールを請求処理に使うため。";
const outside =
  '## 目的\n利用者の文章\n\n<!-- task-map-sessions:v1\n{"version":1,"sessions":[]}\n-->';

/** GitHubで読める記述を1行・複数行・外部リポジトリで往復し、本文・チャット情報・別の依存理由を保持する。 */
test("dependency notes round trip and preserve body and other prerequisites", () => {
  const multiline =
    "前提の計測結果を使う。\n調査は先行できる。\n\n- 注意点も理由の一部。";
  for (const [target, value, line] of [
    [id(1), reason, `- #1: ${reason}`],
    [
      id(1),
      multiline,
      "- #1: 前提の計測結果を使う。\n  調査は先行できる。\n  \n  - 注意点も理由の一部。",
    ],
    [
      "other/repo#12",
      "外部成果を利用",
      "- https://github.com/other/repo/issues/12: 外部成果を利用",
    ],
  ]) {
    const body = writeDependencyNote(
      writeDependencyNote(outside, repo, id(3), "別の理由"),
      repo,
      target,
      value,
    );
    assert.ok(body.startsWith(outside + "\n\n"), target);
    assert.ok(body.includes(line), line);
    assert.deepEqual(readDependencyNotes(body, repo).notes, {
      [id(3)]: "別の理由",
      [target]: value,
    });
    assert.equal(
      normalizeIssue({ number: 2, state: "open", body, labels: [] }, repo)
        .dependencyNotes[target],
      value,
    );
  }
  const body = writeDependencyNote(outside, repo, id(1), reason);
  const updated = writeDependencyNote(
    body + "\n\n末尾の文章",
    repo,
    id(1),
    "改訂した理由",
  );
  assert.ok(updated.startsWith(outside));
  assert.ok(updated.endsWith("\n\n末尾の文章"));
  const removed = writeDependencyNote(
    writeDependencyNote(updated, repo, id(3), "別の理由"),
    repo,
    id(1),
    "",
  );
  assert.deepEqual(readDependencyNotes(removed, repo).notes, {
    [id(3)]: "別の理由",
  });
  const issues = new Map([
    [id(2), { number: 2, dependencyNotes: { [id(1)]: reason } }],
    [id(1), { number: 1 }],
  ]);
  assert.ok(
    dependencyTooltip([{ source: id(2), target: id(1) }], issues).includes(
      reason,
    ),
  );
  assert.throws(() =>
    writeDependencyNote(body, repo, id(1), "あ".repeat(499) + "\nあ"),
  );
});

/** 引用やコードの例は採用せず、破損・重複・注入で既存本文を壊さない。 */
test("dependency note parser rejects ambiguous metadata without consuming examples", () => {
  const body = writeDependencyNote("", repo, id(1), reason);
  for (const example of [
    "```markdown\n" + body + "\n```",
    body
      .split("\n")
      .map((l) => "> " + l)
      .join("\n"),
  ])
    assert.deepEqual(readDependencyNotes(example, repo).notes, {});
  for (const bad of [
    body + "\n\n" + body,
    body.replace(":end", ":stop"),
    body.replaceAll(":v1:", ":v2:"),
    body.replace("- #1:", "- #9007199254740992:"),
    body.replace(
      "\n<!-- task-map-dependency-notes:v1:end -->",
      "\n- #1: 重複\n<!-- task-map-dependency-notes:v1:end -->",
    ),
  ]) {
    assert.throws(() => readDependencyNotes(bad, repo));
    assert.throws(() => writeDependencyNote(bad, repo, id(1), "変更"));
    assert.ok(
      normalizeIssue({ number: 2, state: "open", labels: [], body: bad }, repo)
        .dependencyNotesError,
    );
  }
  assert.throws(() =>
    writeDependencyNote(
      "```markdown\n未完のコードブロック",
      repo,
      id(1),
      reason,
    ),
  );
  assert.equal(writeDependencyNote(outside, repo, id(1), ""), outside);
  for (const value of ["制御\t文字", "<!-- 注入 -->", "あ".repeat(501)])
    assert.throws(() => writeDependencyNote(body, repo, id(1), value));
});

function fixture(body = outside) {
  const raw = (n) => ({
    number: n,
    state: "open",
    labels: [],
    body: n === 2 ? body : "",
    html_url: `https://github.com/${repo}/issues/${n}`,
  });
  const snapshot = {
    repo,
    version: 2,
    issues: [1, 2].map((n) => ({
      ...normalizeIssue(raw(n), repo),
      dependenciesKnown: true,
    })),
    dependencies: [{ source: id(2), target: id(1) }],
    problems: [],
  };
  return { raw, snapshot };
}
const input = (reason, expectedReason = null) => ({
  action: "note",
  source: id(2),
  target: id(1),
  reason,
  expectedReason,
});

test("removing the final reason removes its block and preserves surrounding Markdown", () => {
  const block = writeDependencyNote("", repo, id(1), reason);
  const emptyBlock = block.replace("- #1: " + reason, "");
  const trailing = "末尾の文章";
  for (const [body, expected] of [
    [block, ""],
    [emptyBlock, ""],
    [outside + "\n\n" + block, outside],
    [block + "\n\n" + trailing, trailing],
    ["前文\n\n" + block + "\n" + trailing, "前文\n\n" + trailing],
    [outside + "\n\n" + block + "\n\n" + trailing, outside + "\n\n" + trailing],
  ]) {
    for (const eol of ["\n", "\r\n"])
      assert.equal(
        writeDependencyNote(body.replaceAll("\n", eol), repo, id(1), " \r\n "),
        expected.replaceAll("\n", eol),
      );
  }
});

test("demo saves normalize pasted line endings before checking the length", () => {
  const { snapshot } = fixture();
  const firstLine = "あ".repeat(498);
  const pasted = firstLine + "\r\nい";
  const saved = applyDemoDependency(snapshot, input(pasted));
  assert.equal(saved.issues[1].dependencyNotes[id(1)], firstLine + "\nい");
  const removed = applyDemoDependency(saved, input("", pasted));
  assert.deepEqual(removed.issues[1].dependencyNotes, {});
  assert.throws(() => applyDemoDependency(snapshot, input("あ\rい")));
});

/** 実アダプターを通じた本文PATCHと再取得で追加・編集・削除を確認し、権限範囲を保つ。 */
test("reason saves patch only the issue body and survive a fresh read", async () => {
  const { raw, snapshot } = fixture();
  let stored = writeDependencyNote(outside, repo, id(3), "別の依存理由"),
    writes = 0;
  const request = githubRequest(
    "fake",
    "example/project",
    true,
    async (url, options) => {
      const path = new URL(url).pathname;
      if (options.method === "PATCH") {
        const data = JSON.parse(options.body);
        assert.deepEqual(Object.keys(data), ["body"]);
        stored = data.body;
        writes++;
      }
      if (path.endsWith("blocked_by")) return Response.json([raw(1)]);
      return Response.json({ ...raw(2), body: stored });
    },
  );
  const multiline = reason + "\n調査は先行できる。";
  const pasted = multiline.replaceAll("\n", "\r\n");
  let next = await editDependency(snapshot, input(pasted), request);
  assert.equal(next.issues[1].dependencyNotes[id(1)], multiline);
  next = await editDependency(next, input("新しい理由", multiline), request);
  assert.equal(
    normalizeIssue({ ...raw(2), body: stored }, repo).dependencyNotes[id(1)],
    "新しい理由",
  );
  next = await editDependency(next, input("", "新しい理由"), request);
  assert.deepEqual(next.issues[1].dependencyNotes, { [id(3)]: "別の依存理由" });
  assert.ok(stored.startsWith(outside));
  assert.equal(writes, 3);
  stored = writeDependencyNote(outside, repo, id(1), multiline);
  next = await editDependency(next, input("", pasted), request);
  assert.deepEqual(next.issues[1].dependencyNotes, {});
  assert.equal(stored, outside);
  assert.equal(writes, 4);
  await assert.rejects(
    request("/repos/other/repo/issues/2", { body: stored }, "PATCH"),
  );
  await assert.rejects(
    request(`/repos/${repo}/issues/2`, { body: stored, title: "bad" }, "PATCH"),
  );
});

/** 同じ理由・直前の本文・依存関係の競合では上書きを止め、確認不能を成功にしない。 */
test("reason saves reject concurrent edits and missing dependencies", async () => {
  const { raw, snapshot } = fixture();
  for (const scenario of [
    "reason changed",
    "body changed",
    "dependency removed",
    "readback failed",
  ]) {
    let reads = 0,
      writes = 0;
    const request = async (path, data, method) => {
      if (method) {
        writes++;
        return raw(2);
      }
      if (path.includes("blocked_by"))
        return scenario === "dependency removed" ? [] : [raw(1)];
      reads++;
      return {
        ...raw(2),
        body:
          scenario === "reason changed"
            ? writeDependencyNote(outside, repo, id(1), "別の編集")
            : scenario === "body changed" && reads > 1
              ? outside + "追記"
              : outside,
      };
    };
    await assert.rejects(editDependency(snapshot, input(reason), request));
    assert.equal(writes, scenario === "readback failed" ? 1 : 0);
  }
});
