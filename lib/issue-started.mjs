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
  const issue = await request(path);
  if (issue.pull_request || issue.state.toLowerCase() !== "open")
    throw new Error("An open issue is required");
  const labelled = issue.labels.some((label) => label.name === "atlas:started");
  if (started && !labelled) {
    const labels = "/repos/" + repo + "/labels";
    try {
      await request(labels + "/atlas%3Astarted");
    } catch (error) {
      if (error.status !== 404) throw error;
      try {
        await request(
          labels,
          { name: "atlas:started", color: "356bc4" },
          "POST",
        );
      } catch (createError) {
        if (createError.status !== 422) throw createError;
        await request(labels + "/atlas%3Astarted");
      }
    }
    await request(path + "/labels", { labels: ["atlas:started"] }, "POST");
  } else if (!started && labelled) {
    try {
      await request(path + "/labels/atlas%3Astarted", undefined, "DELETE");
    } catch (error) {
      if (error.status !== 404) throw error;
    }
  }
  const verified = await request(path);
  if (
    verified.pull_request ||
    verified.state.toLowerCase() !== "open" ||
    verified.labels.some((label) => label.name === "atlas:started") !== started
  )
    throw new Error("Could not verify issue status");
  return verified;
}
