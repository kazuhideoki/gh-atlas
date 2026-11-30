// GitHub APIの外部境界を差し替える共通の擬似実装。収集・登録処理は実物を通す。

/** GraphQLの一覧ページ。続きがある場合だけendCursorを使う。 */
export const page = (nodes, hasNextPage = false, endCursor = "next") => ({
  nodes,
  pageInfo: { hasNextPage, endCursor },
});

/** GraphQLのIssue一覧が返す1件。差分は上書きで指定する。 */
export const graphqlIssue = (repo, number, overrides = {}) => ({
  repository: { nameWithOwner: repo },
  number,
  title: `Issue ${number}`,
  url: `https://github.com/${repo}/issues/${number}`,
  body: "",
  state: "OPEN",
  stateReason: null,
  labels: page([]),
  parent: null,
  ...overrides,
});

const list = (value, body) => {
  const result = typeof value === "function" ? value(body) : value;
  return Array.isArray(result) ? page(result) : result;
};

/**
 * `request(path, body, method)` 形式の擬似GitHub。
 * issues・prs・subIssuesは配列、ページ、またはGraphQL本文を受けてそれらを返す関数。
 * GraphQL以外のRESTはrestへ渡す。
 */
export function githubRequest({
  issues = [],
  prs = [],
  subIssues = [],
  rest = async () => [],
} = {}) {
  return async (path, body, method) => {
    if (path !== "/graphql") return rest(path, body, method);
    if (body.query.includes("pullRequests("))
      return { data: { repository: { pullRequests: list(prs, body) } } };
    if (body.query.includes("issue(number:"))
      return {
        data: { repository: { issue: { subIssues: list(subIssues, body) } } },
      };
    return { data: { repository: { issues: list(issues, body) } } };
  };
}
