export class GitHubHttpFailure extends Error {
  constructor(
    readonly status: number,
    readonly retryAt: number,
    readonly headers = new Headers(),
  ) {
    super("GitHub request failed");
  }
}
