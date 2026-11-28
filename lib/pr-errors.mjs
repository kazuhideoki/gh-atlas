export class PullRequestError extends Error {
  constructor(message, status = 409, uncertain = false) {
    super(message);
    this.status = status;
    this.uncertain = uncertain;
  }
}
