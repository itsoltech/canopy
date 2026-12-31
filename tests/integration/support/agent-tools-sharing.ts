import { expect } from "bun:test";
import { timestampFromMs, timestampNow } from "@bufbuild/protobuf/wkt";
import { AgentTool, type DeviceInventory, type ui } from "@canopy/contracts";
import { sharingChoices } from "@canopy/domain/agent-tool-settings";
import { DEVICE_DISCOVERY_FAILED } from "@canopy/domain/device-inventory";
import { REMOTE_DEVICE_CAPABILITY } from "@canopy/domain/release/protocol";
import { GatewayStore } from "@canopy/gateway/store";
import { Code, ConnectError } from "@connectrpc/connect";
import { SqlClient } from "effect/sql";
import { hasDeviceSharing, listDeviceHosts } from "../../../apps/gateway/src/core/device-sharing.ts";
import { eventually, type TestGateway } from "./gateway.ts";

const remote = { hello: { capabilities: ["agent_tools_v1", REMOTE_DEVICE_CAPABILITY] } };

const sim = {
  id: "11111111-2222-3333-4444-555555555555",
  name: "Simulator",
  platform: "ios",
  kind: "simulator",
  booted: true,
};

const phone = { ...sim, id: "R58N123456A", name: "Phone", platform: "android", kind: "device" };
const desktop = { ...phone, id: "mac-123", name: "Mac", platform: "macos" };
const wirelessEmulator = { ...phone, kind: "emulator", id: "emulator-lab._adb._tcp.local" };

const wirelessIds = [
  "192.0.2.10:5555",
  "phone.example:5555",
  "[2001:db8::1]:5555",
  "adb-R58N123456A-paired",
  "adb-R58N123456A-paired._adb-tls-connect._tcp.local",
];

export async function expectDeviceSharing(gateway: TestGateway) {
  const origin = await gateway.addWorker("Device sharing origin");
  const target = await gateway.addWorker("Device sharing host");
  const source = await gateway.connect(origin.workerId, origin.credential, undefined, remote);
  const worker = await gateway.connect(target.workerId, target.credential, undefined, remote);
  const request = { workerId: target.workerId, tool: AgentTool.DEVICE };
  const project = (await gateway.api.createProject({ name: "Device sharing project" })).project!;
  const other = await gateway.runtime.runPromise(GatewayStore.use((s) => s.ensureUser("sharing@other.test", "Other")));
  const foreign = await gateway.runtime.runPromise(GatewayStore.use((s) => s.createProject(other, "Foreign project")));

  const view = async () =>
    (await gateway.api.getOverview({})).workers.find((w) => w.id === target.workerId)?.agentTools[0];

  const edit = (
    deviceSharing: NonNullable<Parameters<typeof gateway.api.setAgentToolEnabled>[0]["deviceSharing"]>,
    expectedRevision?: string,
  ) => gateway.api.setAgentToolEnabled({ ...request, deviceSharing, ...(expectedRevision && { expectedRevision }) });

  const rejected = async (task: Promise<ui.WorkerOperationResponse>, code: Code) =>
    expect(
      await task.then(
        () => 0,
        (cause: unknown) => ConnectError.from(cause).code,
      ),
    ).toBe(code);

  const hosts = (projectId: string | null) => listDeviceHosts(gateway.core, origin.workerId, projectId);
  const ids = (inventory?: DeviceInventory) => inventory?.devices.map((device) => device.id);

  try {
    worker.link.send({
      case: "agentToolsReport",
      value: {
        tools: [
          {
            tool: AgentTool.DEVICE,
            installed: true,
            ready: false,
            version: "0.21.37",
            deviceInventory: {
              checkedAt: timestampNow(),
              detail: "secret diagnostic text",
              devices: [
                sim,
                phone,
                desktop,
                wirelessEmulator,
                ...wirelessIds.map((id) => ({ ...phone, id })),
                { ...sim, id: "../private/path" },
                { ...sim, id: "dup" },
                { ...phone, id: "dup" },
              ],
            },
          },
        ],
      },
    });
    const first = await eventually(view, (v) => !!v?.tool?.deviceInventory);
    expect(ids(first?.tool?.deviceInventory)).toEqual([
      sim.id,
      phone.id,
      desktop.id,
      wirelessEmulator.id,
      ...wirelessIds,
    ]);
    expect(sharingChoices(first!, [project]).physical.map((choice) => choice.id)).toEqual([phone.id]);
    expect(first?.tool?.deviceInventory?.detail).not.toContain("secret");
    expect(first?.remoteDeviceSupported).toBe(true);
    expect(first?.deviceSharing?.projectIds).toEqual([]);
    expect(first?.deviceSharing?.allProjects).toBe(false);
    expect(first?.sharingRevision).toBe("0");

    await rejected(edit({ projectIds: [foreign.id] }), Code.InvalidArgument);

    for (const id of [sim.id, desktop.id, ...wirelessIds])
      await rejected(edit({ physicalDeviceIds: [id] }), Code.FailedPrecondition);
    await edit({ projectIds: [project.id] }, first?.sharingRevision);
    expect((await view())?.enabled).toBe(false);
    await gateway.api.setAgentToolEnabled({ ...request, enabled: true });
    const enabled = await view();
    expect(ids((await hosts(project.id))[0]?.inventory)).toEqual([sim.id]);
    expect(await hosts(null)).toEqual([]);
    expect(await hosts(foreign.id)).toEqual([]);
    await rejected(
      gateway.api.setAgentToolEnabled({ ...request, expectedRevision: enabled?.sharingRevision }),
      Code.InvalidArgument,
    );
    expect((await view())?.enabled).toBe(true);
    await edit({ projectIds: [project.id], allProjects: true }, enabled?.sharingRevision);
    const unlisted = (await gateway.api.createProject({ name: "Unlisted device sharing project" })).project!;
    const scratch = (await gateway.api.getOverview({})).projects.find((item) => item.kind === "scratch")!;
    expect((await view())?.deviceSharing).toMatchObject({ allProjects: true, projectIds: [project.id] });
    expect(ids((await hosts(unlisted.id))[0]?.inventory)).toEqual([sim.id]);
    expect(await hosts(null)).toEqual([]);
    expect(await hosts(scratch.id)).toEqual([]);
    expect(await hosts(foreign.id)).toEqual([]);

    const explicit = { projectIds: [project.id], physicalDeviceIds: [phone.id], noProject: true };
    // Older clients can save the other scopes without sending the new field.
    await edit(explicit, (await view())?.sharingRevision);
    expect((await view())?.deviceSharing?.allProjects).toBe(true);
    expect(ids((await hosts(unlisted.id))[0]?.inventory)).toEqual([sim.id, phone.id]);
    expect(ids((await hosts(null))[0]?.inventory)).toEqual([sim.id, phone.id]);
    expect(ids((await hosts(scratch.id))[0]?.inventory)).toEqual([sim.id, phone.id]);
    await rejected(edit({}, enabled?.sharingRevision), Code.Aborted);

    await gateway.api.archiveProject({ projectId: unlisted.id });
    expect(await hosts(unlisted.id)).toEqual([]);
    await edit({ ...explicit, allProjects: false }, (await view())?.sharingRevision);
    expect((await view())?.deviceSharing).toMatchObject({ allProjects: false, projectIds: [project.id] });
    expect(ids((await hosts(project.id))[0]?.inventory)).toEqual([sim.id, phone.id]);
    const revision = (await hosts(null))[0]?.revision;
    await gateway.api.setAgentToolEnabled({ ...request, enabled: false });
    expect(await hosts(null)).toEqual([]);
    await gateway.api.setAgentToolEnabled({ ...request, enabled: true });
    expect((await hosts(null))[0]?.revision).not.toBe(revision);

    const [durable] = await gateway.runtime.runPromise(
      SqlClient.SqlClient.use(
        (sql) =>
          sql<{
            inventory: number;
          }>`SELECT EXISTS(
            SELECT 1 FROM json_each(COALESCE(json_extract(capabilities, '$.agentTools.tools'), '[]'))
            WHERE json_type(value, '$.deviceInventory') IS NOT NULL
          ) AS inventory
        FROM workers WHERE id=${target.workerId}`,
      ),
    );

    expect(Boolean(durable?.inventory)).toBe(false);
    worker.link.close();

    const offline = await eventually(
      () => hosts(null),
      (list) => !list.length,
    );

    expect(offline).toEqual([]);
    expect(await hasDeviceSharing(gateway.core, origin.workerId, project.id)).toBe(true);
    const replacement = await gateway.connect(target.workerId, target.credential, undefined, remote);

    try {
      expect(await hosts(project.id)).toEqual([]);
      expect((await view())?.tool?.deviceInventory).toBeUndefined();
      expect((await view())?.deviceSharing?.physicalDeviceIds).toEqual([phone.id]);
      replacement.link.send({
        case: "agentToolsReport",
        value: {
          tools: [
            {
              tool: AgentTool.DEVICE,
              version: "0.21.37",
              installed: true,
              detail: "Replacement inventory",
              deviceInventory: { checkedAt: timestampFromMs(Date.now() - 60_000), devices: [sim] },
            },
          ],
        },
      });
      const stale = await eventually(view, (tool) => tool?.tool?.detail === "Replacement inventory");
      expect(stale?.tool?.detail).toBe("Replacement inventory");
      expect(stale?.tool?.deviceInventory).toBeUndefined();
      replacement.link.send({
        case: "agentToolsReport",
        value: {
          tools: [
            {
              tool: AgentTool.DEVICE,
              version: "0.21.37",
              installed: true,
              detail: "Transient discovery failure",
              deviceInventory: { checkedAt: timestampFromMs(Date.now() - 8_000), detail: DEVICE_DISCOVERY_FAILED },
            },
          ],
        },
      });
      const failed = await eventually(view, (tool) => tool?.tool?.detail === "Transient discovery failure");
      expect(failed?.tool?.detail).toBe("Transient discovery failure");
      replacement.handlers.set("remoteDevice", (cmd, reply) => {
        expect("action" in cmd && cmd.action).toBe("inventory");
        reply(true, { remoteDevice: { inventory: { checkedAt: timestampNow(), devices: [sim, phone] } } });
      });
      const refreshed = await listDeviceHosts(gateway.core, origin.workerId, project.id, true);
      expect(ids(refreshed[0]?.inventory)).toEqual([sim.id, phone.id]);
      replacement.link.send({
        case: "agentToolsReport",
        value: {
          tools: [{ tool: AgentTool.DEVICE, version: "0.21.37", installed: true, detail: "Refreshing inventory" }],
        },
      });
      const probing = await eventually(view, (tool) => tool?.tool?.detail === "Refreshing inventory");
      expect(probing?.tool?.detail).toBe("Refreshing inventory");
      expect(ids(probing?.tool?.deviceInventory)).toEqual([sim.id, phone.id]);
    } finally {
      replacement.link.close();
    }
  } finally {
    source.link.close();
    worker.link.close();
  }
}
