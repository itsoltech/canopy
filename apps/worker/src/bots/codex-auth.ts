import { isDeepStrictEqual } from "node:util";
import { Provider } from "@canopy/contracts";
import type { AppliedConfig } from "../config/remote.ts";
import { providersOf, type ResolvedProfile } from "../providers/profiles.ts";
import type { HostContext } from "../runtime/host-context.ts";
import { Effect } from "effect";
import type { CodexAppServer, ServerRequestHandler } from "../providers/codex/app-server.ts";
import { readCodexBotAuthRoute, type CodexBotAuthRoute } from "../providers/codex/bot-auth-route.ts";
import { codexBotLoginScope, type CodexBotLoginScope } from "../providers/codex/profile-auth.ts";
import { BotHarnessFailure, type BotHarnessContext } from "./types.ts";

export function selectedCodexLogin(
  ctx: HostContext,
  profile: ResolvedProfile,
  admitted: AppliedConfig,
  signal: AbortSignal,
) {
  const key = `codex/${profile.id}`;
  const generation = ctx.state.loginGenerations.get(key);

  const checkProfile = () => {
    signal.throwIfAborted();
    const config = ctx.state.config;

    const current = config?.profiles.find((p) => p.config.id === profile.id && providersOf(p.config).includes("codex"));

    if (
      ctx.state.loginGenerations.get(key) !== generation ||
      !config?.codex.enabled ||
      profile.kind !== "native" ||
      !isDeepStrictEqual(current?.resolved, profile) ||
      !(profile.runtime.ownLogin || config.codex.linkDeviceLogin) ||
      (!profile.runtime.executablePath && admitted.codex.executable !== config.codex.executable)
    )
      throw new BotHarnessFailure("connection_changed");
  };

  return async (destination: CodexBotAuthRoute, scope?: CodexBotLoginScope) => {
    checkProfile();

    const login = await ctx.ops.runCodex(
      Provider.CODEX,
      (threads) => {
        checkProfile();

        return threads.botLogin(destination, scope);
      },
      ctx.ops.codexGroupOf(profile.id),
    );

    checkProfile();

    return login;
  };
}

/** A bot process owns one turn. Only its selected profile may renew that turn's identity. */
export function codexBotAuth(
  ctx: Pick<BotHarnessContext, "profile" | "codexLogin" | "signal"> & {
    session: Pick<BotHarnessContext["session"], "cwd" | "linkLogin">;
  },
) {
  let loginScope: CodexBotLoginScope | undefined;
  let destination: CodexBotAuthRoute | undefined;
  const denied = () => new BotHarnessFailure("auth_required", "Could not use the selected Codex login.");

  const login = (server: CodexAppServer["Service"]) =>
    Effect.gen(function* () {
      if (ctx.profile.kind !== "native" || !ctx.session.linkLogin) return;
      const read = ctx.codexLogin;

      if (!read) return yield* Effect.fail(denied());
      const route = yield* readCodexBotAuthRoute(server, ctx.session.cwd).pipe(Effect.mapError(denied));
      const credential = yield* Effect.tryPromise({ try: () => read(route), catch: denied });

      if (ctx.signal.aborted) return yield* Effect.fail(denied());

      const scope = codexBotLoginScope(credential);

      if (credential.type === "chatgptAuthTokens" && !scope) return yield* Effect.fail(denied());

      const result = yield* server.request("account/login/start", credential).pipe(Effect.mapError(denied));

      if (credential.type !== result.type) return yield* Effect.fail(denied());

      destination = route;
      loginScope = scope;
    });

  const onServerRequest: ServerRequestHandler = async (request) => {
    if (request.method !== "account/chatgptAuthTokens/refresh")
      throw new Error("Bots have no native tools or interactions");

    const scope = loginScope;

    if (!scope || !destination || !ctx.codexLogin || ctx.signal.aborted) throw denied();

    if (request.params.previousAccountId != null && request.params.previousAccountId !== scope.chatgptAccountId)
      throw denied();

    const next = await ctx.codexLogin(destination, scope).catch(() => {
      throw denied();
    });

    const nextScope = codexBotLoginScope(next);

    if (
      ctx.signal.aborted ||
      next.type !== "chatgptAuthTokens" ||
      nextScope?.chatgptAccountId !== scope.chatgptAccountId ||
      nextScope.chatgptUserId !== scope.chatgptUserId ||
      nextScope.accessTokenDigest === scope.accessTokenDigest
    )
      throw denied();

    loginScope = nextScope;

    return {
      accessToken: next.accessToken,
      chatgptAccountId: nextScope.chatgptAccountId,
      chatgptPlanType: next.chatgptPlanType ?? null,
    };
  };

  return { login, onServerRequest };
}
