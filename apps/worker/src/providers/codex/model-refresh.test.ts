import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import {
  AgentToolResultSchema,
  InteractionResponseSchema,
  PermissionMode,
  ThreadSpecSchema,
  TurnOutcome,
  UserInputSchema,
} from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { Effect, Layer } from "effect";
import { linkSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Journal } from "../../journal/index.ts";
import { SHELL_VARIABLES } from "../../cli-tools/shell-env.ts";
import { fakeModelHandler } from "../../import/fixtures/fake-model.ts";
import { codexTextCatalog } from "../generate-text.ts";
import { resolveProfiles } from "../profiles.ts";
import { CodexThreads } from "./threads.ts";
import { decodeJsonObject } from "../json.ts";

const temp = tempDirs();
const codex = Bun.which("codex");

test.skipIf(!codex)(
  "manual Codex refresh discovers a new provider model during an active turn",
  async () => {
    const root = temp("canopy-codex-model-refresh-");
    const home = join(root, "codex");
    mkdirSync(home);
    let model = "original";
    let available = true;
    const requested: string[] = [];
    const inference = fakeModelHandler();
    const admitted = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<TurnOutcome>();

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;

        if (path === "/v1/responses") {
          if (request.headers.has("upgrade")) return new Response(null, { status: 426 });
          const body = await request.text();
          admitted.resolve();
          await release.promise;

          return inference.respond(request.method, path, body);
        }

        if (path !== "/v1/models") return new Response(null, { status: 404 });
        requested.push(model);

        if (!available) return new Response(null, { status: 503 });

        return Response.json(codexTextCatalog(model, "low"));
      },
    });

    try {
      writeFileSync(join(home, "auth.json"), '{"OPENAI_API_KEY":"fixture"}');
      writeFileSync(
        join(home, "config.toml"),
        [
          'cli_auth_credentials_store = "file"',
          'model_provider = "fixture"',
          `openai_base_url = "${server.url}v1"`,
          "analytics.enabled = false",
          "[features]",
          "api_key_model_discovery = true",
          "apps = false",
          "plugins = false",
          "[model_providers.fixture]",
          'name = "Fixture"',
          `base_url = "${server.url}v1"`,
          `model_catalog_url = "${server.url}v1/models"`,
          "requires_openai_auth = true",
          "request_max_retries = 0",
        ].join("\n"),
      );
      const profile = resolveProfiles([{ id: "native", kind: "native", providers: ["codex"] }])[0]!.resolved!;

      const layer = CodexThreads.layer({
        launch: {
          command: [codex!, "app-server"],
          env: {
            ...Object.fromEntries(SHELL_VARIABLES.map((name) => [name, process.env[name]])),
            PATH: process.env["PATH"],
            HOME: root,
            CODEX_HOME: home,
          },
        },
        clientVersion: "test",
        profile: () => profile,
        publish: (event) => {
          if (event.body.case === "turnFinished") finished.resolve(event.body.value.outcome);
        },
        interact: async () => create(InteractionResponseSchema),
        callTool: async () => create(AgentToolResultSchema),
      }).pipe(Layer.provide(Journal.layer(join(root, "journal.db"))));

      await Effect.runPromise(
        Effect.gen(function* () {
          const threads = yield* CodexThreads;

          const ids = (refresh: boolean) =>
            threads.listModels("native", refresh).pipe(Effect.map(({ models }) => models.map((m) => m.id)));

          expect(yield* ids(false)).toEqual(["original"]);

          const spec = create(ThreadSpecSchema, {
            threadId: crypto.randomUUID(),
            cwd: root,
            model: "original",
            permissionMode: PermissionMode.READ_ONLY,
          });

          spec.providerThreadId = yield* threads.create(spec);
          yield* threads.startTurn(spec, crypto.randomUUID(), create(UserInputSchema, { text: "FIXTURE_HELLO" }));
          yield* Effect.promise(() => admitted.promise).pipe(Effect.timeout("8 seconds"));
          model = "new-model";
          expect(yield* ids(false)).toEqual(["original"]);
          expect(requested).not.toContain("new-model");
          const sharedCache = join(root, "shared-models.json");
          const cache = join(home, "models_cache.json");
          linkSync(cache, sharedCache);
          const shared = yield* threads.listModels("native", true);
          expect(shared.detail).toContain("cached");
          expect(shared.models.map((m) => m.id)).toEqual(["original"]);
          expect(requested).not.toContain("new-model");
          unlinkSync(sharedCache);
          const snapshot = () => decodeJsonObject(JSON.parse(readFileSync(cache, "utf8")));
          const warm = snapshot();
          available = false;
          const fallback = yield* threads.listModels("native", true);
          expect(fallback.detail).toContain("fresh provider catalog");
          expect(requested).toContain("new-model");
          const retained = snapshot();
          const expiredAt = String(retained["fetched_at"]);
          expect(Date.parse(expiredAt)).toBeLessThan(Date.now() - 300_000);
          expect(retained).toEqual({ ...warm, fetched_at: expiredAt });
          available = true;
          const retry = yield* threads.listModels("native", true);
          expect(retry.detail).toBeUndefined();
          expect(retry.models.map((m) => m.id)).toEqual(["new-model"]);
          release.resolve();
          expect(yield* Effect.promise(() => finished.promise).pipe(Effect.timeout("8 seconds"))).toBe(
            TurnOutcome.COMPLETED,
          );
        }).pipe(Effect.provide(layer)),
      );
    } finally {
      release.resolve();
      await server.stop(true);
    }
  },
  20_000,
);
