import { readPages } from "./github-pages.mjs";

export const automationCommitsField =
  "automationCommits:commits(first:20){nodes{commit{author{user{login __typename}}}} pageInfo{hasNextPage endCursor}}";

function botSource(actor, commitAuthor = false) {
  if (!actor) return null;
  const login = actor.login?.toLowerCase();
  // GitActor.user is a User even for bots. Only accept GitHub-associated
  // accounts, never the free-form Git author name/email or commit message.
  if (
    ![actor.__typename, actor.type].includes("Bot") &&
    !(
      commitAuthor && ["dependabot[bot]", "github-actions[bot]"].includes(login)
    )
  )
    return null;
  return (
    {
      dependabot: "dependabot",
      "github-actions": "github-actions",
    }[login?.replace(/\[bot\]$/, "")] || null
  );
}

// Creation provenance only; it does not attest to the current diff or its quality.
export function pullRequestOrigin(pr, repo) {
  return botSource(pr.author);
}

export function pullRequestAutomation(pr, repo) {
  const sources = new Set([
    botSource(pr.author),
    ...(pr.automationCommits?.nodes || []).map((node) =>
      botSource(node.commit?.author?.user, true),
    ),
  ]);
  return ["dependabot", "github-actions"].filter((s) =>
    sources.has(s),
  );
}

// Read the full PR commit connection; a bot may have authored a middle commit.
// Missing/failed pages are explicit partial data and do not hide the PR itself.
export async function readPullRequestAutomation(pr, repo, request) {
  const nodes = [];
  let known = false;
  if (pr.automationCommits) {
    const [owner, name] = repo.split("/");
    try {
      await readPages(
        async (cursor) => {
          if (!cursor) return pr.automationCommits;
          const result = await request("/graphql", {
            query: `query($owner:String!,$name:String!,$number:Int!,$cursor:String){repository(owner:$owner,name:$name){pullRequest(number:$number){headRefOid automationCommits:commits(first:100,after:$cursor){nodes{commit{author{user{login __typename}}}} pageInfo{hasNextPage endCursor}}}}}`,
            variables: { owner, name, number: pr.number, cursor },
          });
          const latest = result.data?.repository?.pullRequest;
          if (!pr.headRefOid || latest?.headRefOid !== pr.headRefOid)
            throw new Error("PR head changed during commit collection");
          return latest.automationCommits;
        },
        {
          stop: (page) => {
            nodes.push(...page.nodes);
            return false;
          },
        },
      );
      known = true;
    } catch {
      // Provenance is informational; preserve CI/review/merge checks separately.
    }
  }
  return {
    automationSources: pullRequestAutomation(
      { ...pr, automationCommits: { nodes } },
      repo,
    ),
    automationKnown: known,
  };
}
