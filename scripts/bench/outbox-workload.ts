import { create, toBinary } from "@bufbuild/protobuf";
import { CommandSchema } from "@canopy/contracts";
import { GatewayStore } from "../../apps/gateway/src/store/index.ts";
import type { CoreRuntime } from "../../apps/gateway/src/core/core-context.ts";
import { ids } from "./seed.ts";

export function benchmarkCommand(ordinal: number) {
  const id = Bun.MD5.hash(`outbox-${ordinal}`, "hex");
  const uuid = `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;

  const payload = toBinary(
    CommandSchema,
    create(CommandSchema, { commandId: uuid, kind: { case: "unloadThread", value: { threadId: ids.thread } } }),
  );

  return { id: uuid, payload };
}

export async function readOutbox(r: CoreRuntime, all: boolean) {
  let after: string | undefined;
  let count = 0;

  for (;;) {
    const page = await r.runPromise(GatewayStore.use((s) => s.pendingCommands(ids.worker, after)));
    count += page.length;

    if (!all || !page.length) return count;
    const next = page.at(-1)!.command.commandId;

    if (next === after) throw new Error("Outbox cursor did not advance");
    after = next;
  }
}
