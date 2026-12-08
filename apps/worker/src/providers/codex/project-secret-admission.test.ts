import { expect, test } from "bun:test";
import { resolveProfiles } from "../profiles.ts";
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

test.skipIf(process.platform !== "win32")(
  "Codex on Windows refuses project secret protection for CLIProxyAPI",
  async () => {
    const proxy = launch("cliproxyapi");
    expect(proxy.httpInference).toBeDefined();
    expect(Bun.which("curl", { PATH: proxy.env["PATH"] ?? "" }) !== null).toBe(true);
    expect(
      Object.keys(process.env).some((name) => /^(http|https|all)_proxy$/i.test(name) && Boolean(process.env[name])),
    ).toBe(false);

    const protection = codexProjectSecretProtection(proxy, userAgent);

    try {
      expect(protection).toBeUndefined();
    } finally {
      await protection?.close();
    }
  },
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
