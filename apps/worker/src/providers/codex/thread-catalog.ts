import type { v2 } from "@canopy/codex-protocol";
import { PermissionMode, type ThreadSpec } from "@canopy/contracts";
import { Effect, Semaphore } from "effect";
import { pickDefaultEffort } from "../default-effort.ts";
import { codexModel } from "../models.ts";
import { listCodexProxyModels } from "./proxy-models.ts";
import type { TurnSettings } from "../turn-input.ts";
import { codexTurnPermissions } from "./permissions.ts";
import { expireModelCache, modelRefreshDetail, originalImageModels } from "./model-cache.ts";

import { CodexThreadError, fail, type CodexThreadContext } from "./thread-types.ts";

export function threadCatalog(ctx: CodexThreadContext, instanceEffort: Effect.Effect<string | undefined>) {
  const { options, codex } = ctx;
  // One instance process has its own account-aware catalog.
  let catalog: v2.Model[] | undefined;
  const proxyDefaults = new Map<string, Map<string, string>>();
  let originals = new Set<string>();

  const mediaForModel = (model: string) => {
    const modalities = catalog?.find((m) => (m.model || m.id) === model)?.inputModalities;

    return {
      audioInput: modalities?.includes("audio") === true,
      originalImage: modalities?.includes("image") === true && originals.has(model),
    };
  };

  const loading = Semaphore.makeUnsafe(1);

  const readCatalog = Effect.gen(function* () {
    const models: v2.Model[] = [];
    let cursor: string | null = null;

    do {
      const page: v2.ModelListResponse = yield* codex.request("model/list", {
        includeHidden: true,
        ...(cursor && { cursor }),
      });

      models.push(...page.data);
      cursor = page.nextCursor;
    } while (cursor);

    originals = yield* Effect.promise(() => originalImageModels(options.launch.env["CODEX_HOME"]));
    catalog = models;

    return models;
  });

  const loadCatalog = Effect.suspend(() => (catalog ? Effect.succeed(catalog) : readCatalog.pipe(loading.withPermit)));

  const configuredEffort = (profileId: string) => {
    const appEffort = options.profile(profileId)?.runtime.codexSettings?.model_reasoning_effort;

    return appEffort
      ? Effect.map(instanceEffort, (effort) => effort ?? appEffort)
      : Effect.sync(() => options.configuredEffort?.());
  };

  return {
    mediaForModel,
    proxyDefault: (profileId: string, model: string) => proxyDefaults.get(profileId)?.get(model),
    loadCatalog,
    configuredEffort,
    listModels: Effect.fn("CodexThreads.listModels")(function* (profileId: string, refresh = false) {
      const profile = options.profile(profileId);

      if (!profile)
        return yield* new CodexThreadError({
          threadId: "",
          operation: "model/list",
          message: `provider profile "${profileId || "native"}" is not available`,
        });
      const configured = yield* configuredEffort(profileId);

      const { entries, detail } = yield* Effect.gen(function* () {
        const cache =
          refresh && profile.kind === "native"
            ? yield* Effect.promise(() => expireModelCache(options.launch.env["CODEX_HOME"]))
            : undefined;

        const entries = yield* readCatalog.pipe(
          Effect.tapError(() =>
            Effect.sync(() => {
              catalog = undefined;
            }),
          ),
          Effect.mapError(fail("", "model/list")),
        );

        const detail = cache && (yield* Effect.promise(() => modelRefreshDetail(cache)));

        return { entries, detail };
      }).pipe(loading.withPermit);

      const models = entries.map((m) =>
        codexModel(profile.kind === "cliproxyapi" ? { ...m, serviceTiers: [] } : m, configured),
      );

      if (profile.kind !== "cliproxyapi") return { models, ...(detail && { detail }) };

      return yield* Effect.tryPromise(() => listCodexProxyModels(profile, models, codex.userAgent, configured)).pipe(
        Effect.map((served) => ({ models: served })),
        Effect.tapError(() => Effect.sync(() => proxyDefaults.delete(profileId))),
        Effect.tap(({ models: served }) =>
          Effect.sync(() => {
            const defaults = new Map<string, string>();

            for (const model of served) {
              if (model.id && model.defaultEffort) defaults.set(model.id, model.defaultEffort);
            }

            proxyDefaults.set(profileId, defaults);
          }),
        ),
        Effect.catch((error) =>
          Effect.succeed({
            models,
            detail: `the proxy's models are unknown: ${error instanceof Error ? error.message : String(error)}`,
          }),
        ),
      );
    }),
  };
}

export function threadTurnSettings(
  ctx: CodexThreadContext,
  {
    loadCatalog,
    configuredEffort,
    proxyDefault,
  }: Pick<ReturnType<typeof threadCatalog>, "loadCatalog" | "configuredEffort" | "proxyDefault">,
) {
  const { options } = ctx;

  /**
   * Every turn names its model, effort and permission mode: Codex keeps a turn's override for the turns after
   * it, so a turn without an override goes back to the catalog's default model and the default effort the
   * catalog reports for it (the configured effort when the model offers it, else the model's own),
   * and to the thread's permission mode. Approvals already pending in a running turn keep their own policy.
   */
  const turnSettings = (spec: ThreadSpec, settings: TurnSettings | undefined) =>
    Effect.gen(function* () {
      const models = yield* loadCatalog.pipe(Effect.orElseSucceed((): v2.Model[] => []));
      const model = settings?.model || spec.model || models.find((m) => m.isDefault)?.model || "";
      const listed = models.find((m) => m.model === model);

      const effort =
        settings?.effort ||
        (listed &&
          pickDefaultEffort(
            listed.supportedReasoningEfforts.map((e) => e.reasoningEffort),
            yield* configuredEffort(spec.providerProfileId),
            listed.defaultReasoningEffort,
          )) ||
        proxyDefault(spec.providerProfileId, model) ||
        "";

      const serviceTier = settings?.serviceTier || spec.serviceTier || "default";

      if (
        serviceTier !== "default" &&
        (options.profile(spec.providerProfileId)?.kind === "cliproxyapi" ||
          !listed?.serviceTiers?.some((tier) => tier.id === serviceTier))
      )
        return yield* new CodexThreadError({
          threadId: spec.threadId,
          operation: "turn/start",
          message: "The selected speed is unavailable for this model and account. Refresh the model list.",
        });

      return {
        serviceTier,
        ...(model && { model }),
        ...(effort && { effort }),
        // The verified named profile is sticky. A legacy override would replace it. Re-selecting
        // the name here would reload config sources after its effective policy was checked.
        ...(spec.sandboxProfile
          ? { approvalPolicy: "never" as const }
          : codexTurnPermissions(
              options.browser ? PermissionMode.READ_ONLY : settings?.permissionMode || spec.permissionMode,
            )),
      };
    });

  return turnSettings;
}
