import { create } from "@bufbuild/protobuf";
import { ui } from "@canopy/contracts";
import { checkCliTargets, cliInstallRequest, cliRowKey, type CliCheckTarget } from "@canopy/domain/release/cli-updates";
import { requestJson } from "#lib/shared/http.ts";
import { decode, encode } from "#lib/shared/wire.ts";

export { cliLabel, hasCliUpdates, methodLabel } from "@canopy/domain/release/cli-updates";

export const sentence = (text: string): string => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

/** Shared between the worker settings, Agent CLIs and the desktop popover. */
export class CliActions {
  pending = $state<Record<string, boolean>>({});
  errors = $state<Record<string, string>>({});
  notes = $state<Record<string, string>>({});

  async #run(key: string, action: () => Promise<string | void>): Promise<void> {
    if (this.pending[key]) return;
    this.pending[key] = true;
    delete this.errors[key];
    delete this.notes[key];

    try {
      const note = await action();

      if (note) this.notes[key] = note;
    } catch (error) {
      this.errors[key] = error instanceof Error ? error.message : String(error);
    } finally {
      delete this.pending[key];
    }
  }

  async install(worker: ui.Worker, item: ui.WorkerCliTool, bulk = false): Promise<void> {
    const request = cliInstallRequest(worker, item, bulk);

    if (!item.tool || !request) return;

    await this.#run(cliRowKey(worker.id, item.tool), async () => {
      if ("tool" in request) {
        await requestJson(
          "POST",
          "/api/workers/agent-tools/install",
          encode(ui.InstallAgentToolRequestSchema, create(ui.InstallAgentToolRequestSchema, request)),
          30_000,
        );

        return;
      }

      const response = decode(
        ui.InstallCliResponseSchema,
        await requestJson(
          "POST",
          "/api/workers/cli/install",
          encode(ui.InstallCliRequestSchema, create(ui.InstallCliRequestSchema, request)),
          75_000,
        ),
      );

      if (response.skipped.length) throw new Error(response.skipped.join("\n"));
    });
  }

  check(workerId = "", targets: readonly CliCheckTarget[] = [{ id: workerId, name: "" }]): Promise<void> {
    return this.#run(`check/${workerId}`, async () => {
      const response = await checkCliTargets(targets, async (workerId) =>
        decode(
          ui.CheckCliUpdatesResponseSchema,
          await requestJson(
            "POST",
            "/api/workers/cli/check",
            encode(ui.CheckCliUpdatesRequestSchema, create(ui.CheckCliUpdatesRequestSchema, { workerId })),
            75_000,
          ),
        ),
      );

      if (response.skipped.length) throw new Error(response.skipped.join("\n"));

      return "Check complete";
    });
  }
}

let shared: CliActions | undefined;
export const cliActions = (): CliActions => (shared ??= new CliActions());
