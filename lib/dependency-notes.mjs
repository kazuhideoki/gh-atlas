import { fromMarkdown } from "mdast-util-from-markdown";

const prefix = "task-map-dependency-notes:";
const start = "<!-- task-map-dependency-notes:v1:start -->";
const end = "<!-- task-map-dependency-notes:v1:end -->";
export const maxReasonLength = 500;
const fail = () => {
  throw new Error(
    "依存理由の形式が不正です。Issue本文のマーカーと項目を確認してください。",
  );
};
function targetId(value, repo) {
  const local = value.match(/^#([1-9]\d*)$/);
  const remote = value.match(
    /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)$/,
  );
  const number = Number(local?.[1] || remote?.[2]);
  if (!Number.isSafeInteger(number) || number <= 0) return fail();
  return `${local ? repo : remote[1]}#${number}`;
}
export function validReason(reason) {
  return (
    typeof reason === "string" &&
    reason.length <= maxReasonLength &&
    !Array.from(reason).some(
      (c) => (c.charCodeAt(0) < 32 && c !== "\n") || c.charCodeAt(0) === 127,
    ) &&
    !reason.includes("<!--") &&
    !reason.includes("-->")
  );
}
// トップレベルの独立したコメントだけを採用し、引用・コード中の記載例は無視する。
export function readDependencyNotes(body = "", repo) {
  if (!body.includes(prefix)) return { notes: {}, block: null };
  const markers = fromMarkdown(body).children.filter(
    (n) => n.type === "html" && n.value.includes(prefix),
  );
  if (!markers.length) return { notes: {}, block: null };
  if (
    markers.length !== 2 ||
    markers[0].value !== start ||
    markers[1].value !== end
  )
    return fail();
  const from = markers[0].position.start.offset;
  const contentStart = markers[0].position.end.offset;
  const contentEnd = markers[1].position.start.offset;
  const to = markers[1].position.end.offset;
  const lines = body.slice(contentStart, contentEnd).trim().split(/\r?\n/);
  if (lines.shift() !== "## 依存理由") return fail();
  const notes = {};
  let currentId = null;
  for (const line of lines) {
    if (line.startsWith("  ") && currentId) {
      notes[currentId] += "\n" + line.slice(2);
      continue;
    }
    if (!line.trim()) continue;
    const match = line.match(
      /^- (#[1-9]\d*|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/[1-9]\d*): (.+)$/,
    );
    if (!match || !validReason(match[2]) || !match[2].trim()) return fail();
    const id = targetId(match[1], repo);
    if (Object.hasOwn(notes, id)) return fail();
    notes[id] = match[2];
    currentId = id;
  }
  if (Object.values(notes).some((value) => !validReason(value))) return fail();
  return { notes, block: { from, to } };
}
export function writeDependencyNote(body, repo, target, reason) {
  if (!validReason(reason)) return fail();
  const { notes, block } = readDependencyNotes(body, repo);
  if (!block && !reason.trim()) return body;
  if (reason.trim()) notes[target] = reason.trim();
  else delete notes[target];
  const rows = Object.entries(notes).map(([id, value]) => {
    const [targetRepo, number] = id.split("#");
    const [first, ...rest] = value.split("\n");
    return `- ${targetRepo === repo ? `#${number}` : `https://github.com/${targetRepo}/issues/${number}`}: ${first}${rest.map((line) => `\n  ${line}`).join("")}`;
  });
  const text = `${start}\n## 依存理由\n\n${rows.join("\n")}\n${end}`;
  const next = block
    ? body.slice(0, block.from) + text + body.slice(block.to)
    : `${body}${body ? "\n\n" : ""}${text}`;
  if (
    JSON.stringify(readDependencyNotes(next, repo).notes) !==
    JSON.stringify(notes)
  )
    return fail();
  return next;
}
export function dependencyReason(pair, issues) {
  return issues.get(pair.source)?.dependencyNotes?.[pair.target] || "";
}
export function dependencyTooltip(pairs, issues) {
  return pairs
    .map((pair) => {
      const source = issues.get(pair.source),
        target = issues.get(pair.target);
      return `#${source?.number} の前提 #${target?.number}\n${source?.dependencyNotesError || dependencyReason(pair, issues) || "依存理由は未記入です。"}`;
    })
    .join("\n\n");
}
