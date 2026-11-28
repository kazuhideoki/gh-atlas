// コメント送信後にCloseが失敗すると、両操作の結果は別々に確認する必要がある。
export async function completeIssue(request, repo, number, comment = "") {
  const path = `/repos/${repo}/issues/${number}`;
  if (comment.trim()) {
    try {
      await request(`${path}/comments`, { body: comment }, "POST");
    } catch {
      throw new Error("comment-unconfirmed");
    }
  }
  try {
    return await request(
      path,
      { state: "closed", state_reason: "completed" },
      "PATCH",
    );
  } catch {
    throw new Error(
      comment.trim() ? "close-after-comment" : "close-unconfirmed",
    );
  }
}

export function closeErrorMessage(error) {
  if (error?.message === "comment-unconfirmed")
    return "コメントの投稿を確認できませんでした。Closeは実行していません。重複を避けるためGitHubでコメントを確認してください。";
  if (error?.message === "close-after-comment")
    return "コメントは投稿されましたが、Closeを確認できませんでした。GitHubで状態を確認してください。";
  return "操作結果を確認できませんでした。GitHubでコメントとIssueの状態を確認してください。";
}

export function validCloseInput(input) {
  return (
    input && typeof input.comment === "string" && input.comment.length <= 60000
  );
}
