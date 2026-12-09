import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import { ThreadSpecSchema } from "@canopy/contracts";
import type { JsonValue } from "@canopy/domain";
import { Effect } from "effect";
import { resolveProfiles } from "../profiles.ts";
import { CodexAppServerError, type CodexMethods } from "./app-server.ts";
import { codexAppServerLaunch } from "./launch.ts";
import { codexProjectSecretProtection } from "./project-secret-protection.ts";

const profiles = resolveProfiles(
  [{ id: "fixture", kind: "cliproxyapi", baseUrl: "https://model.invalid", apiKey: "synthetic-marker" }],
  ["codex"],
);

const userAgent = "codex/0.172.0";

function launch(kind: "native" | "cliproxyapi") {
  const profile = profiles.find((entry) => entry.resolved?.kind === kind)?.resolved;

  if (!profile) throw new Error(`Missing ${kind} test profile`);

  return codexAppServerLaunch([profile], { PATH: process.env["PATH"] });
}

for (const kind of ["native", "cliproxyapi"] as const)
  test.skipIf(process.platform !== "win32")(
    `Codex on Windows sets up project secret protection for ${kind}`,
    async () => {
      const protection = codexProjectSecretProtection(launch(kind), userAgent);

      try {
        expect(protection).toBeDefined();
      } finally {
        await protection?.close();
      }
    },
  );

test.skipIf(process.platform !== "win32")(
  "Codex on Windows refuses the route when the account changes during discovery",
  async () => {
    const profile = profiles.find((entry) => entry.resolved?.kind === "native")?.resolved;
    const protection = codexProjectSecretProtection(launch("native"), userAgent);

    if (!profile || !protection) throw new Error("Missing Windows native protection");
    const accountRead = Promise.withResolvers<void>();
    const accountReply = Promise.withResolvers<void>();

    const replies: Partial<Record<keyof CodexMethods, JsonValue>> = {
      "config/read": { config: { model_provider: "openai", openai_base_url: "http://127.0.0.1:8001/v1" } },
      "configRequirements/read": { requirements: null },
      getAuthStatus: { requiresOpenaiAuth: true, authMethod: "apikey", authToken: null },
      "account/read": { requiresOpenaiAuth: true, account: { type: "apiKey" }, workspaceRouting: null },
    };

    const ctx = {
      options: { profile: () => profile },
      codex: {
        request<M extends keyof CodexMethods>(method: M) {
          const reply = replies[method];

          if (reply === undefined)
            return Effect.fail(new CodexAppServerError({ method, message: "Unexpected RPC in test" }));

          // SAFETY: the fixture supplies the corresponding wire result keyed by RPC method.
          const result = reply as CodexMethods[M]["result"];

          if (method !== "account/read") return Effect.succeed(result);
          accountRead.resolve();

          return Effect.promise(() => accountReply.promise).pipe(Effect.as(result));
        },
      },
    };

    const spec = create(ThreadSpecSchema, {
      threadId: crypto.randomUUID(),
      cwd: process.cwd(),
      enableAgentBus: true,
      projectSecretsConfigured: true,
    });

    const signal = new AbortController().signal;
    const stale = protection.config(ctx, spec, signal);

    try {
      expect(await Promise.race([accountRead.promise.then(() => true), stale.then(() => false)])).toBe(true);
      protection.accountChanged();
      accountReply.resolve();
      expect(await stale).toBeUndefined();
      expect(await protection.config(ctx, spec, signal)).toHaveProperty("openai_base_url");
    } finally {
      accountReply.resolve();
      await stale;
      await protection.close();
    }
  },
  15_000,
);

test.skipIf(process.platform === "win32")(
  "Codex native sign-in refuses project secret protection on Unix",
  async () => {
    const proxy = codexProjectSecretProtection(launch("cliproxyapi"), userAgent);

    try {
      expect(proxy).toBeDefined();
      const native = codexProjectSecretProtection(launch("native"), userAgent);

      try {
        expect(native).toBeUndefined();
      } finally {
        await native?.close();
      }
    } finally {
      await proxy?.close();
    }
  },
);
