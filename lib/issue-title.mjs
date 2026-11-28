export const ISSUE_TITLE_LIMIT = 256;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const emojiStart =
  /^(?:\p{Emoji_Presentation}|\p{Extended_Pictographic}\uFE0F|[0-9#*]\uFE0F?\u20E3)/u;

export function leadingIssueEmoji(title) {
  const first = graphemes.segment(title.trimStart()).containing(0)?.segment;
  return first && !first.includes("\uFE0E") && emojiStart.test(first)
    ? first
    : "";
}

export function validIssueTitle(title) {
  return (
    typeof title === "string" &&
    title.length > 0 &&
    title.length <= ISSUE_TITLE_LIMIT &&
    title === title.trim() &&
    !/[\r\n\u2028\u2029]/u.test(title)
  );
}

export function validIssueTitleInput(input) {
  return (
    validIssueTitle(input?.title) &&
    typeof input.expectedTitle === "string" &&
    input.expectedTitle.length > 0
  );
}

export class IssueTitleConflict extends Error {
  constructor() {
    super(
      "GitHubでタイトルが変更されました。現在のタイトルを確認して、編集を開き直してください。",
    );
  }
}

export async function renameIssue(
  request,
  repo,
  number,
  { title, expectedTitle },
) {
  const path = `/repos/${repo}/issues/${number}`;
  const current = await request(path);
  if (current.pull_request || current.number !== number)
    throw new Error("Not the requested issue");
  if (current.title === title) return title;
  if (current.title !== expectedTitle) throw new IssueTitleConflict();

  const updated = await request(path, { title }, "PATCH");
  if (
    updated.pull_request ||
    updated.number !== number ||
    updated.title !== title
  )
    throw new Error("Title update not confirmed");
  return title;
}

export function withIssueTitle(snapshot, id, title) {
  return {
    ...snapshot,
    issues: snapshot.issues.map((issue) =>
      issue.id === id ? { ...issue, title } : issue,
    ),
  };
}
