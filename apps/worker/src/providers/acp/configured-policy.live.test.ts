import { expect, test } from "bun:test";
import { chmodSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { create } from "@bufbuild/protobuf";
import {
  InteractionResponseSchema,
  PermissionMode,
  Provider,
  ThreadEventSchema,
  ThreadSpecSchema,
  UserInputSchema,
} from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { ConfiguredAcpThreads } from "./configured.ts";
import { cliFixture, localModel } from "./fixtures/local-cli.ts";

for (const cli of ["vibe", "qwen", "fx"] as const) {
  const executable = process.env[`CANOPY_${cli.toUpperCase()}_EXECUTABLE`];
  test.skipIf(process.env["CANOPY_LIVE"] !== "1" || !executable)(
    `${cli} asks before a native write in new and restored sessions`,
    async () => {
      const root = tempDir(`canopy-live-${cli}-`);
      const model = localModel();
      const { cwd, args, env } = cliFixture(root, cli, model.url);

      const spec = create(ThreadSpecSchema, {
        threadId: crypto.randomUUID(),
        provider: Provider.ACP,
        providerProfileId: "local",
        cwd,
        permissionMode: PermissionMode.ASK,
      });

      const permissions: string[] = [];

      const threads = new ConfiguredAcpThreads({
        executable: executable!,
        dataDir: join(root, "worker"),
        linkDeviceLogin: true,
        profile: () => ({ id: "local", providers: ["acp"], kind: "native", runtime: { launchArgs: args }, env }),
        record: async (threadId, { $typeName: _name, ...init }) => create(ThreadEventSchema, { ...init, threadId }),
        interact: async (request) => {
          permissions.push(request.turnId);

          return create(InteractionResponseSchema, { allow: request.turnId === "allow" });
        },
        callTool: async () => {
          throw new Error("Unexpected Canopy tool call");
        },
      });

      try {
        if (cli === "vibe") {
          const config = Bun.file(join(root, ".vibe", "config.toml"));
          const before = await config.text();
          const { models } = await threads.listModels("local");
          expect(models.find((m) => m.id === "local")).toMatchObject({
            efforts: ["off", "low", "medium", "high", "max"],
            defaultEffort: "off",
          });
          expect(models).toContainEqual(expect.objectContaining({ id: "alternate" }));
          expect(models.find((m) => m.id === "alternate")?.efforts).toBeUndefined();
          expect(await config.text()).toBe(before);
        } else if (cli === "qwen") {
          args.push("--allowed-tools", "write_file");
          await expect(threads.create(spec)).rejects.toThrow("Remove --allowed-tools");
          args.splice(-2);
        } else {
          // fx tags both its provider and its model as category=model. Discovery must stay on the local route.
          expect((await threads.listModels("local")).models.map(({ id }) => id).sort()).toEqual(["first", "second"]);
          spec.model = "second";
          args.push("--auto");
          await expect(threads.create(spec)).rejects.toThrow("Remove automatic or full-access arguments");
          args.pop();
        }

        spec.providerThreadId = await threads.create(spec);
        const marker = join(cwd, "marker.txt");

        for (const turn of ["deny", "allow"]) {
          model.call("write_file", { [cli === "qwen" ? "file_path" : "path"]: marker, content: "approved" });
          await threads.startTurn(spec, turn, create(UserInputSchema, { text: turn }));
          expect(permissions).toContain(turn);

          if (turn === "deny") {
            expect(existsSync(marker)).toBe(false);
            await threads.unload(spec.threadId);
          } else expect(await Bun.file(marker).text()).toBe("approved");
        }

        if (cli === "fx") {
          expect(model.selections.has("second/")).toBe(true);
          expect(model.messages.at(-1)).toContain("deny");
          expect(await Bun.file(join(root, ".fx", "settings.json")).json()).toMatchObject({
            permission_mode: "full-access",
            provider: "local",
          });
        }
      } finally {
        await threads.close();
        await model.close();
        // Vibe makes its bundled skill snapshots read-only, including each enclosing directory.
        const packages = join(root, ".vibe", "logs", "session", "plugins", "packages");

        if (cli === "vibe" && existsSync(packages))
          for (const entry of readdirSync(packages, { recursive: true, withFileTypes: true }))
            if (entry.isDirectory()) chmodSync(join(entry.parentPath, entry.name), 0o700);
      }
    },
    90_000,
  );
}
