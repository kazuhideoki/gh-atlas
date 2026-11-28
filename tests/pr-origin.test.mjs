import test from "node:test";
import assert from "node:assert/strict";
import {
  pullRequestOrigin,
  pullRequestAutomation,
  readPullRequestAutomation,
} from "../lib/pr-origin.mjs";
import { collect } from "../lib/github.mjs";
const repo = "example/project",
  id = "0b7f36a3b6a17542fb88a953";
const marker = `<!-- dependency-remediation:${id} -->`;
const ci = {
  author: { login: "github-actions", __typename: "Bot" },
  headRefName: `codex/dependency-${id}`,
  isCrossRepository: false,
  body: `主対象Issue: #956\n${marker}`,
};
test("Dependabot is identified by its bot identity, not dependency titles or branch names", () => {
  for (const author of [
    { login: "dependabot", __typename: "Bot" },
    { login: "dependabot[bot]", type: "Bot" },
  ])
    assert.equal(pullRequestOrigin({ author }, repo), "dependabot");
  for (const author of [
    null,
    { login: "dependabot", __typename: "User" },
    { login: "dependabot-impostor", __typename: "Bot" },
  ])
    assert.equal(
      pullRequestOrigin(
        { author, headRefName: "dependabot/npm/pkg", title: "Dependabot fix" },
        repo,
      ),
      null,
    );
});
const page = (nodes, next = null) => ({
  nodes,
  pageInfo: { hasNextPage: !!next, endCursor: next },
});
const commit = (login) => ({
  commit: { author: { user: { login, __typename: "User" } } },
});
const human = { login: "kazuhideoki", __typename: "User" };
test("human-created PRs detect bot-authored commits in the middle and retain multiple sources", () => {
  const pr = {
    author: human,
    automationCommits: page([
      commit("kazuhideoki"),
      commit("dependabot[bot]"),
      commit("github-actions[bot]"),
      commit("kazuhideoki"),
    ]),
  };
  assert.deepEqual(pullRequestAutomation(pr, repo), [
    "dependabot",
    "github-actions",
  ]);
  assert.deepEqual(pullRequestAutomation({ ...ci, ...pr }, repo), [
    "dependabot",
    "github-actions",
  ]);
  assert.deepEqual(
    pullRequestAutomation(
      { author: { login: "github-actions", __typename: "Bot" } },
      repo,
    ),
    ["github-actions"],
  );
});
test("automation detection ignores free-form Git authors, committer-only data and CI check results", () => {
  assert.deepEqual(
    pullRequestAutomation(
      {
        author: human,
        commits: {
          nodes: [{ commit: { statusCheckRollup: { state: "SUCCESS" } } }],
        },
        automationCommits: page([
          commit("dependabot"),
          commit("github-actions-impostor"),
          {
            commit: {
              author: {
                name: "dependabot[bot]",
                email: "dependabot[bot]@users.noreply.github.com",
                user: null,
              },
            },
          },
          {
            commit: {
              author: { user: human },
              committer: { user: { login: "github-actions[bot]" } },
            },
          },
        ]),
      },
      repo,
    ),
    [],
  );
});
test("commit pagination finds bot changes beyond the first page and pins every page to the initial PR head", async () => {
  const head = "a".repeat(40),
    calls = [];
  const pr = {
    number: 202,
    headRefOid: head,
    author: human,
    automationCommits: page(
      Array.from({ length: 20 }, () => commit("kazuhideoki")),
      "second",
    ),
  };
  const result = await readPullRequestAutomation(
    pr,
    repo,
    async (path, body) => {
      calls.push({ path, body });
      return {
        data: {
          repository: {
            pullRequest: {
              headRefOid: head,
              automationCommits:
                body.variables.cursor === "second"
                  ? page(
                      [
                        ...Array.from({ length: 99 }, () =>
                          commit("kazuhideoki"),
                        ),
                        commit("dependabot[bot]"),
                      ],
                      "third",
                    )
                  : page([
                      commit("github-actions[bot]"),
                      commit("kazuhideoki"),
                    ]),
            },
          },
        },
      };
    },
  );
  assert.deepEqual(result, {
    automationSources: ["dependabot", "github-actions"],
    automationKnown: true,
  });
  assert.deepEqual(
    calls.map((c) => c.body.variables.cursor),
    ["second", "third"],
  );
  assert.ok(
    calls.every(
      (c) => c.path === "/graphql" && c.body.variables.number === 202,
    ),
  );
  for (const request of [
    async () => {
      throw Error("permission or timeout");
    },
    async () => ({
      data: {
        repository: {
          pullRequest: {
            headRefOid: "b".repeat(40),
            automationCommits: page([commit("github-actions[bot]")]),
          },
        },
      },
    }),
    async () => ({
      data: {
        repository: {
          pullRequest: {
            headRefOid: head,
            automationCommits: page([], "second"),
          },
        },
      },
    }),
  ]) {
    const partial = await readPullRequestAutomation(
      { ...pr, automationCommits: page([commit("dependabot[bot]")], "second") },
      repo,
      request,
    );
    assert.deepEqual(partial, {
      automationSources: ["dependabot"],
      automationKnown: false,
    });
  }
});
test("absent commit data remains unknown while a fully read human commit list means no matching automation", async () => {
  const forbidden = async () => {
    throw Error("must not fetch");
  };
  assert.deepEqual(
    await readPullRequestAutomation({ author: human }, repo, forbidden),
    { automationSources: [], automationKnown: false },
  );
  assert.deepEqual(
    await readPullRequestAutomation(
      { author: human, automationCommits: page([commit("kazuhideoki")]) },
      repo,
      forbidden,
    ),
    { automationSources: [], automationKnown: true },
  );
  assert.deepEqual(
    await readPullRequestAutomation({ author: ci.author }, repo, forbidden),
    { automationSources: ["github-actions"], automationKnown: false },
  );
});
