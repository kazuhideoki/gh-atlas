export const validStartedInput = (input) =>
  input !== null &&
  typeof input === "object" &&
  typeof input.started === "boolean";

export async function setIssueStarted(request, repo, number, started) {
  if (
    !Number.isSafeInteger(number) ||
    number < 1 ||
    typeof started !== "boolean"
  )
    throw new Error("Invalid issue status input");
  const path = `/repos/${repo}/issues/${number}`;
  {
    const issue = await request(path);
    if (issue.pull_request || issue.state.toLowerCase() !== "open")
      throw new Error("An open issue is required");
    if (started)
      await request(path + "/labels", { labels: ["atlas:started"] }, "POST");
    else if (issue.labels.some((label) => label.name === "atlas:started"))
      await request(`${path}/labels/atlas%3Astarted`, undefined, "DELETE");
  }
  const verified = await request(path);
  if (
    verified.state.toLowerCase() !== "open" ||
    verified.labels.some((label) => label.name === "atlas:started") !== started
  )
    throw new Error("Could not verify issue status");
  return verified;
}
