import { backgroundFailure } from "../background-failure.ts";
import { detachDatabaseScope } from "../database-runner.ts";
import { create } from "@bufbuild/protobuf";
import { github } from "@canopy/contracts";
import { Code, ConnectError } from "@connectrpc/connect";
import { Effect, Match, Schema } from "effect";
import { attemptView, uuid, type AttemptRow } from "./records.ts";
import { DeviceResponse, OAuthError, TokenResponse, User } from "./schemas.ts";
import { GitHubHttp } from "./http.ts";
import { tokenPair, type RunGitHub } from "./access.ts";

function schedulePoll(delay: number, wake: () => Promise<void>) {
  const timer = setTimeout(() => void wake(), delay);
  timer.unref();

  return () => clearTimeout(timer);
}

export class GitHubDeviceFlow {
  #cancelTimer: (() => void) | undefined;
  #scheduledAt = Infinity;
  #started = false;
  #running: Promise<void> | undefined;
  #stopped = false;
  #starting = new Map<string, Promise<github.GitHubDeviceAuthResponse>>();
  constructor(
    readonly run: RunGitHub,
    readonly http: GitHubHttp,
    readonly owner: string,
    readonly connected: (id: string) => Promise<void>,
    private readonly schedule = schedulePoll,
  ) {}

  start() {
    if (this.#started || !this.http.config.configured) return;
    this.#started = true;
    this.#stopped = false;
    this.#schedule(this.http.now());
  }

  /** A pending code, its expiry or a crashed poller's lease is the only reason to wake. */
  #schedule(at: number) {
    if (!this.#started || at >= this.#scheduledAt) return;
    this.#cancelTimer?.();
    this.#scheduledAt = at;
    this.#cancelTimer = this.schedule(Math.max(0, at - this.http.now()), () => {
      this.#scheduledAt = Infinity;
      this.#cancelTimer = undefined;

      return detachDatabaseScope(() => this.#wake());
    });
  }

  async #wake() {
    try {
      // The in-flight scan may have read its last deadline before this attempt was saved.
      if (this.#running) await this.#running;
      await this.tick();
    } catch (cause) {
      if (this.#stopped) return;
      backgroundFailure("GitHub device authorization poll failed")(cause);
      this.#schedule(this.http.now() + 1_000);
    }
  }

  async stop() {
    this.#stopped = true;
    this.#started = false;
    this.#scheduledAt = Infinity;
    this.#cancelTimer?.();
    this.#cancelTimer = undefined;
    await this.#running;
  }
  tick() {
    if (this.#stopped) return Promise.resolve();

    return (this.#running ??= this.#tick().finally(() => {
      this.#running = undefined;
    }));
  }
  async begin(request: github.BeginGitHubDeviceAuthRequest) {
    if (!this.http.config.configured) return create(github.GitHubDeviceAuthResponseSchema, { configured: false });

    if (!uuid(request.clientRequestId)) throw new ConnectError("Start a new GitHub sign-in.", Code.InvalidArgument);
    const key = `${request.clientBinding}/${request.clientRequestId}`;
    const old = this.#starting.get(key);

    if (old) return old;
    const promise = this.#begin(request);
    this.#starting.set(key, promise);

    try {
      return await promise;
    } finally {
      this.#starting.delete(key);
    }
  }
  async #begin(request: github.BeginGitHubDeviceAuthRequest) {
    const previous = (
      await this.run((s) => s.previousAttempt(this.owner, request.clientBinding, request.clientRequestId))
    )[0];

    if (previous) return this.get(previous.id, request.clientBinding);

    const value = Schema.decodeUnknownSync(DeviceResponse)(
      await this.http.post("/login/device/code", { client_id: this.http.config.clientId }),
    );

    if (
      value.interval > 3600 ||
      value.expires_in > 3600 ||
      value.user_code.length > 32 ||
      value.device_code.length > 1024
    )
      throw new Error("Invalid device flow limits");
    const now = this.http.now();

    const row = await this.run((s) =>
      s.saveAttempt(
        this.owner,
        request.clientBinding,
        request.clientRequestId,
        this.http.config.clientId,
        {
          deviceCode: value.device_code,
          userCode: value.user_code,
          verificationUri: value.verification_uri,
          expiresAt: now + value.expires_in * 1000,
          interval: value.interval,
        },
        now,
      ),
    );

    if (row.state === "pending")
      this.#schedule(Math.min(Number(new Date(row.next_poll_at)), Number(new Date(row.expires_at))));

    return create(github.GitHubDeviceAuthResponseSchema, { configured: true, attempt: attemptView(row) });
  }
  async get(id: string, client: string, cancel = false) {
    if (!uuid(id)) throw new ConnectError("GitHub sign-in not found", Code.NotFound);
    let row = await this.run((s) => s.attempt(this.owner, id, client));

    if (row.state === "pending" && (cancel || Number(new Date(row.expires_at)) <= this.http.now())) {
      await this.run((s) => s.stopAttempt(this.owner, id, client, cancel ? "cancelled" : "expired"));
      row = await this.run((s) => s.attempt(this.owner, id, client));
    }

    return create(github.GitHubDeviceAuthResponseSchema, {
      configured: this.http.config.configured,
      attempt: attemptView(row),
    });
  }
  async #tick() {
    const next = await this.run((s) => s.nextAttempt(this.owner));

    if (!next) return;

    const now = this.http.now();

    if (Number(new Date(next)) > now) {
      this.#schedule(Number(new Date(next)));

      return;
    }

    await this.run((s) => s.expireAttempts(this.owner, now));

    if (!this.http.config.configured) return;
    const claimed = await this.#claimDue();
    const pending = await this.run((s) => s.nextAttempt(this.owner));

    if (!pending) return;
    const at = Number(new Date(pending));
    // Back off only when an already due row could not be claimed. HTTP may have consumed the gap to the next code.
    this.#schedule(!claimed && at <= now ? this.http.now() + 1_000 : at);
  }

  async #claimDue() {
    // Bounded work per wake-up; leases also fence a second gateway process.
    for (let count = 0; count < 2 && !this.#stopped; count++) {
      const row = await this.run((s) => s.claimAttempt(this.owner, this.http.now()));

      if (!row) return count > 0;

      try {
        await this.#poll(row);
      } catch {
        await this.run((s) => s.finish(row, "failed"));
      }
    }

    return true;
  }
  async #poll(row: AttemptRow) {
    const code = await this.run((s) => Effect.sync(() => s.deviceCode(row)));

    const response = await this.http.post("/login/oauth/access_token", {
      client_id: row.client_id,
      device_code: code,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });

    if (Schema.is(OAuthError)(response)) {
      const error = Schema.decodeUnknownSync(OAuthError)(response).error;

      if (error === "authorization_pending" || error === "slow_down")
        await this.run((s) => s.pendingAttempt(row, error === "slow_down", this.http.now()));
      else
        await this.run((s) =>
          s.finish(
            row,
            Match.value(error).pipe(
              Match.when("expired_token", () => "expired"),
              Match.when("access_denied", () => "denied"),
              Match.orElse(() => "failed"),
            ),
          ),
        );

      return;
    }

    const tokens = tokenPair(Schema.decodeUnknownSync(TokenResponse)(response), row.client_id, this.http.now());

    const user = Schema.decodeUnknownSync(User)(
      await this.http.get("/user", tokens.accessToken, undefined, [tokens.refreshToken]),
    );

    const account = await this.run((s) =>
      s.connectAttempt(row, String(user.id), user.login, tokens, this.http.now(), user.type ?? "User"),
    );

    if (account)
      void detachDatabaseScope(() =>
        this.connected(account.id).catch((cause: unknown) => {
          if (!this.#stopped) backgroundFailure("Could not refresh the newly connected GitHub account")(cause);
        }),
      );
  }
}
