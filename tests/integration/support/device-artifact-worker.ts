import { spyOn } from "bun:test";
import { create, type MessageInitShape } from "@bufbuild/protobuf";
import { DeviceArtifactCommandSchema, WelcomeSchema } from "@canopy/contracts";
import { tempDirs } from "@canopy/testing";
import { ManagedRuntime } from "effect";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Journal } from "../../../apps/worker/src/journal/index.ts";
import { HostState } from "../../../apps/worker/src/runtime/host-state.ts";
import { HostContext } from "../../../apps/worker/src/runtime/host-context.ts";
import type { GatewayLink } from "../../../apps/worker/src/gateway-link/index.ts";
import { detachDeviceArtifacts, deviceArtifactCommand } from "../../../apps/worker/src/device-artifacts/index.ts";

const temp = tempDirs();

type Action = NonNullable<MessageInitShape<typeof DeviceArtifactCommandSchema>["action"]>;

export function deviceArtifactFixture() {
  const dataDir = temp("canopy-device-files-");
  const runtime = ManagedRuntime.make(Journal.layer(join(dataDir, "journal.db")));
  const state = new HostState({ runtime, dataDir, clientVersion: "test" });
  const host = new HostContext(state, { applyConfig: async () => ({}), sendPreviews: () => {} });

  const link: GatewayLink = {
    welcome: create(WelcomeSchema),
    messages: { async *[Symbol.asyncIterator]() {} },
    closed: Promise.withResolvers<{}>().promise,
    close() {},
    send() {},
  };

  const scope = {
    threadId: crypto.randomUUID(),
    turnId: crypto.randomUUID(),
    leaseId: crypto.randomUUID(),
    projectId: crypto.randomUUID(),
    callId: crypto.randomUUID(),
  };

  const cwd = join(dataDir, "workspace");
  mkdirSync(cwd);
  state.cwds.set(scope.threadId, cwd);
  state.imageExports.assign(scope.threadId, cwd, state.files.threadDir(scope.threadId));
  state.running.add(scope.threadId + "/" + scope.turnId);
  state.link = link;
  const lease = new AbortController();
  spyOn(host.remoteDevices, "artifactLease").mockImplementation((live, s) =>
    live === link && s.leaseId === scope.leaseId && s.threadId === scope.threadId && !lease.signal.aborted
      ? lease.signal
      : undefined,
  );

  const op = async (token: string, action: Action, binding = scope) =>
    (await deviceArtifactCommand(host, create(DeviceArtifactCommandSchema, { ...binding, token, action }), link))
      .deviceArtifact;

  return {
    host,
    state,
    cwd,
    dataDir,
    link,
    scope,
    lease,
    op,
    close: async () => {
      lease.abort();

      try {
        await detachDeviceArtifacts(host, link);
      } finally {
        await runtime.dispose().finally(() => state.secrets.close());
      }
    },
  };
}
