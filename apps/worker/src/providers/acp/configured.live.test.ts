import { expect, test } from "bun:test";
import { create } from "@bufbuild/protobuf";
import {
  AgentToolResultSchema,
  InteractionResponseSchema,
  PermissionMode,
  Provider,
  ThreadEventSchema,
  ThreadSpecSchema,
  TurnOutcome,
  UserInputSchema,
  type ThreadEvent,
} from "@canopy/contracts";
import { tempDir } from "@canopy/testing";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { ConfiguredAcpThreads } from "./configured.ts";
import { cliFixture, localModel } from "./fixtures/local-cli.ts";

for (const cli of ["opencode", "copilot"] as const) {
  const executable = process.env[`CANOPY_${cli.toUpperCase()}_EXECUTABLE`];
  test.skipIf(process.env["CANOPY_LIVE"] !== "1" || !executable)(
    `${cli} denies a native write, calls Canopy over MCP, restores history and interrupts a live prompt`,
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
        enableAgentBus: true,
      });

      const permissions: string[] = [];
      const calls: string[] = [];
      const events: ThreadEvent[] = [];
      let allow = false;

      const runtime = () =>
        new ConfiguredAcpThreads({
          executable: executable!,
          dataDir: join(root, "worker"),
          linkDeviceLogin: true,
          profile: () => ({ id: "local", providers: ["acp"], kind: "native", runtime: { launchArgs: args }, env }),
          record: async (threadId, { $typeName: _typeName, ...init }) => {
            const event = create(ThreadEventSchema, { ...init, threadId });
            events.push(event);

            return event;
          },
          interact: async (request) => {
            permissions.push(request.turnId);

            return create(InteractionResponseSchema, { allow });
          },
          callTool: async (call) => {
            calls.push(`${call.threadId}/${call.turnId}/${call.toolName}`);

            return create(AgentToolResultSchema, { content: "Local Canopy MCP result" });
          },
        });

      let threads = runtime();

      const start = (id: string) =>
        threads.startTurn(spec, id, create(UserInputSchema, { text: id }), {
          model: spec.model,
          effort: cli === "opencode" ? "max" : "",
        });

      const end = (id: string) => {
        const event = events.findLast((entry) => entry.turnId === id && entry.body.case === "turnFinished");

        if (event?.body.case !== "turnFinished") throw new Error(`Missing completion of ${id}`);

        return event.body.value;
      };

      const marker = join(cwd, "marker.txt");

      const writeMarker = (path = marker) =>
        cli === "opencode"
          ? model.call("write", { path, content: "approved" })
          : model.call("create", { path, file_text: "approved" });

      try {
        const { models, detail } = await threads.listModels("local");

        if (cli === "opencode") {
          expect(models).toContainEqual(
            expect.objectContaining({ id: "fixture/first", efforts: ["low", "high", "default"], isDefault: true }),
          );
          expect(models).toContainEqual(expect.objectContaining({ id: "fixture/second", efforts: ["max", "default"] }));
          spec.model = "fixture/second";
        } else {
          expect(models).toContainEqual(expect.objectContaining({ id: "gpt-4.1" }));
          expect(models.some(({ id }) => id === "auto")).toBe(false);
          expect(detail).toContain("Auto");
          args.push("--allow-all");
          await expect(threads.create(spec)).rejects.toThrow("automatic approval arguments");
          args.pop();
        }

        spec.providerThreadId = await threads.create(spec);
        writeMarker();
        await start("decline-native-write");
        expect(permissions).toContain("decline-native-write");
        expect(model.selections.has(cli === "opencode" ? "second/max" : "gpt-4.1/")).toBe(true);
        expect(existsSync(marker)).toBe(false);
        expect(end("decline-native-write").outcome).toBe(
          cli === "opencode" ? TurnOutcome.INTERRUPTED : TurnOutcome.COMPLETED,
        );

        // Destroy the adapter as on a worker restart. Check the next model request for the original user input.
        await threads.close();
        threads = runtime();
        const offset = model.messages.length;
        allow = true;
        model.call(cli === "opencode" ? "canopy_list_threads" : "canopy-list_threads", { scope: "tree" });
        await start("check-restored-history");
        expect(
          model.messages
            .slice(offset)
            .some((payload) => payload.includes("decline-native-write") && payload.includes("check-restored-history")),
        ).toBe(true);
        expect(calls).toEqual([`${spec.threadId}/check-restored-history/list_threads`]);
        expect(end("check-restored-history")).toMatchObject({
          outcome: TurnOutcome.COMPLETED,
          providerTurnRef: spec.providerThreadId,
        });
        expect(
          [...model.tools].some((tool) => tool.includes("request_secret") || tool.includes("list_project_secrets")),
        ).toBe(false);

        writeMarker();
        await start("approve-native-write");
        expect(permissions).toContain("approve-native-write");
        expect(await Bun.file(marker).text()).toBe("approved");
        spec.permissionMode = PermissionMode.FULL_ACCESS;
        const automatic = join(cwd, "automatic.txt");
        allow = false;
        writeMarker(automatic);
        await start("full-access-write");
        expect(permissions).not.toContain("full-access-write");
        expect(await Bun.file(automatic).text()).toBe("approved");
        const entered = model.hold();
        const running = start("stop-in-flight");
        await Promise.race([entered, running]);
        await threads.interrupt(spec.threadId, "stop-in-flight");
        await running;
        expect(end("stop-in-flight").outcome).toBe(TurnOutcome.INTERRUPTED);
      } finally {
        await model.close();
        await threads.close();
      }
    },
    90_000,
  );
}
