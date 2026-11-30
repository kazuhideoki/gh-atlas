import { openStatusCategories } from "./issue-status.mjs";

export class IssueStatusError extends Error {}

export const statusMutation = `mutation TaskMapIssueStatus($issueId:ID!,$statusId:ID!){
  setIssueStatus(input:{issueId:$issueId,statusId:$statusId}){issue{id}}
}`;

const issueSelection =
  "issue(number:$number){id state stateReason viewerCanSetStatus status{id name category{key}}}";
const repositoryQuery = (selection) =>
  `query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){${selection}}}`;

export async function setIssueStatus(
  request,
  repo,
  number,
  target,
  { start = false } = {},
) {
  if (
    !Number.isSafeInteger(number) ||
    number < 1 ||
    !Object.hasOwn(openStatusCategories, target)
  )
    throw new Error("Invalid issue status input");
  const [owner, name] = repo.split("/");
  const read = async (selection) => {
    const result = await request("/graphql", {
      query: repositoryQuery(selection),
      variables: { owner, name, number },
    });
    return result.data?.repository;
  };
  const repository = await read(
    `${issueSelection} planningStatuses(first:100){nodes{id name category{key}}}`,
  );
  const issue = repository?.issue;
  if (!issue?.id || issue.state !== "OPEN" || !Object.hasOwn(issue, "status"))
    throw new IssueStatusError(
      "Open Issue のステータスを取得できませんでした。",
    );
  if (start && issue.status?.category?.key === "started") return issue;
  if (
    start &&
    issue.status &&
    !["backlog", "planned"].includes(issue.status.category?.key)
  )
    throw new IssueStatusError("現在のステータスから着手できません。");
  const selected = repository.planningStatuses?.nodes?.find(
    (s) =>
      s?.name === target && s.category?.key === openStatusCategories[target],
  );
  if (!selected?.id)
    throw new IssueStatusError(
      "このリポジトリで指定のステータスを利用できません。",
    );
  if (issue.status?.id === selected.id) return issue;
  if (!issue.viewerCanSetStatus)
    throw new IssueStatusError("Issue ステータスを変更する権限がありません。");
  await request("/graphql", {
    query: statusMutation,
    variables: { issueId: issue.id, statusId: selected.id },
  });
  const verified = (await read(issueSelection))?.issue;
  if (
    verified?.id !== issue.id ||
    verified.state !== "OPEN" ||
    verified.status?.id !== selected.id
  )
    throw new IssueStatusError(
      "ステータスの変更結果を確認できませんでした。再取得してください。",
    );
  return verified;
}
