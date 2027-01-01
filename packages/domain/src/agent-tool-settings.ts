import { clone, create } from "@bufbuild/protobuf";
import {
  AgentTool,
  AgentToolSessionDefaultsSchema,
  BrowserSessionDefaultsSchema,
  DesktopSessionDefaultsSchema,
  DeviceSharingSchema,
  DeviceSessionDefaultsSchema,
  type AgentToolSessionDefaults,
  type Item,
  type AgentPreviewEvent,
  type AgentPreviewTarget,
  type RemoteDeviceTarget,
  type ui,
} from "@canopy/contracts";
import { activeAgentToolVersion, agentToolVersionMatches } from "./release/agent-tools.ts";
import { isShareablePhysicalDevice } from "./device-inventory.ts";

export const MAX_PREVIEW_FPS = 60;

// Only stable Agent Browser handles are safe to close. Bare numbers can select a different tab after a reorder.
export const BROWSER_TAB_ID = /^t[1-9]\d{0,18}$/;
export const CLOSE_TAB_FAILED = "Canopy couldn’t close the tab. Check the tab list and try again.";

/** Stable return-blocked detail recognized by earlier gateways and clients. */
export const BROWSER_MASKS_LOST =
  "Canopy can’t protect private text in this browser. Save your work. Archive the thread, then unarchive it to start a new browser.";

export const BROWSER_RESET_NOTICE =
  "Canopy can’t protect private text in this browser. Save your work before you reset the browser.";

/** Normalize only this tool so unrelated saves do not interrupt an editor. */
export function sessionDefaults(value: AgentToolSessionDefaults | undefined, tool: AgentTool) {
  if (tool === AgentTool.BROWSER)
    return create(AgentToolSessionDefaultsSchema, {
      browser: value?.browser ?? create(BrowserSessionDefaultsSchema),
    });

  if (tool === AgentTool.DESKTOP)
    return create(AgentToolSessionDefaultsSchema, {
      desktop: value?.desktop ?? create(DesktopSessionDefaultsSchema),
    });

  return create(AgentToolSessionDefaultsSchema, {
    device: value?.device ?? create(DeviceSessionDefaultsSchema),
  });
}

export const agentTools: { tool: AgentTool; name: string; description: string }[] = [
  {
    tool: AgentTool.BROWSER,
    name: "Agent Browser",
    description: "Browse websites and interact with pages.",
  },
  {
    tool: AgentTool.DESKTOP,
    name: "Agent Desktop",
    description: "Use desktop apps and control windows.",
  },
  {
    tool: AgentTool.DEVICE,
    name: "Agent Device",
    description: "Use apps on devices, emulators and simulators.",
  },
];

export type ToolWorker = { worker: ui.Worker; computer: string; readOnly: string };

export const toolKey = (workerId: string, tool: AgentTool) => `${workerId}/${tool}`;

/** Keep the worker report intact so enabling access restores the last check immediately. */
export function workerTool(worker: ui.Worker, tool: AgentTool): ui.WorkerAgentTool | undefined {
  const item = worker.agentTools.find((entry) => entry.tool?.tool === tool);

  if (!item?.tool || item.enabled) return item;

  const info = item.tool;
  // The gateway also uses "update" for a repair of a mismatched binary.
  const repair = info.installed && !agentToolVersionMatches(info);

  const failedUpdate =
    info.installed && info.install?.state === "failed" && info.install.targetVersion !== activeAgentToolVersion(info);

  return {
    ...item,
    latest: undefined,
    action: item.action === "update" ? (repair ? "install" : "") : item.action,
    ...(failedUpdate && { tool: { ...info, install: undefined }, log: [] }),
  };
}

export function canPreviewSharedDevice(
  source: ui.Worker | undefined,
  overview: Pick<ui.GetOverviewResponse, "workers" | "projects">,
  projectId: string,
) {
  if (!source?.online || source.nodeId || !workerTool(source, AgentTool.DEVICE)?.remoteDeviceSupported) return false;

  const project = overview.projects.find((project) => project.id === projectId);
  const noProject = !projectId || project?.kind === "scratch";
  const activeProject = project?.kind === "project" && !project.archivedAt && !project.nodeId;

  return overview.workers.some((worker) => {
    if (worker.id === source.id || !worker.online || worker.nodeId) return false;
    const item = workerTool(worker, AgentTool.DEVICE);
    const sharing = item?.deviceSharing;

    return Boolean(
      item?.remoteDeviceSupported &&
      item.enabled &&
      sharing &&
      (noProject
        ? sharing.noProject
        : (sharing.allProjects && activeProject) || sharing.projectIds.includes(projectId)),
    );
  });
}

export function devicePreviewRequest(tool: AgentTool, shared: boolean, target?: AgentPreviewTarget) {
  if (tool !== AgentTool.DEVICE) return {};

  if (target?.deviceWorkerId || target?.deviceLeaseId)
    return { remoteDevice: true, deviceWorkerId: target.deviceWorkerId, deviceLeaseId: target.deviceLeaseId };

  return { remoteDevice: shared && !target?.deviceId };
}

/** Older gateways can ignore new request fields. Check the identity before showing a frame or enabling input. */
export function confirmDevicePreview(request: ui.WatchAgentPreviewRequest) {
  let worker = request.deviceWorkerId;
  let lease = request.deviceLeaseId;

  return (event: AgentPreviewEvent) => {
    if (!request.remoteDevice) return !event.deviceWorkerId && !event.deviceLeaseId;

    if (!event.previewId)
      return (
        !worker &&
        !lease &&
        event.state === "ready" &&
        !event.targetId &&
        !event.data.length &&
        event.targets.every(
          (t) => t.deviceId && t.platform && (t.deviceWorkerId || t.id === `${t.platform}:${t.deviceId}`),
        )
      );

    if (
      !event.deviceWorkerId ||
      !event.deviceLeaseId ||
      (worker && worker !== event.deviceWorkerId) ||
      (lease && lease !== event.deviceLeaseId)
    )
      return false;

    worker = event.deviceWorkerId;
    lease = event.deviceLeaseId;

    if (!event.targetId) return event.state !== "frame";

    return event.targets.some(
      (t) =>
        t.id === event.targetId &&
        t.deviceWorkerId === event.deviceWorkerId &&
        t.deviceLeaseId === event.deviceLeaseId &&
        (!request.scope?.deviceId || t.deviceId === request.scope.deviceId) &&
        (!request.scope?.platform || t.platform === request.scope.platform),
    );
  };
}

export interface DeviceSharingChoice {
  field: "projectIds" | "allProjects" | "noProject" | "physicalDeviceIds";
  id: string;
  label: string;
  checked: boolean;
}

export function canEditDeviceSharing(entry: ToolWorker, item: ui.WorkerAgentTool) {
  const policy = item.deviceSharing;

  return (
    !entry.worker.nodeId &&
    !entry.readOnly &&
    Boolean(
      item.sharingRevision &&
      (item.remoteDeviceSupported ||
        policy?.allProjects ||
        policy?.noProject ||
        policy?.projectIds.length ||
        policy?.physicalDeviceIds.length),
    )
  );
}

export function sharingChoices(item: ui.WorkerAgentTool, projects: ui.Project[]) {
  const policy = item.deviceSharing;
  const devices = item.tool?.deviceInventory?.devices ?? [];

  const projectNames = new Map(
    projects.flatMap((p) => (!p.nodeId && !p.archivedAt && p.kind === "project" ? [[p.id, p.name] as const] : [])),
  );

  const physicalNames = new Map(devices.filter(isShareablePhysicalDevice).map((device) => [device.id, device.name]));

  const choices = (names: Map<string, string>, field: "projectIds" | "physicalDeviceIds"): DeviceSharingChoice[] => {
    const selected = policy?.[field] ?? [];

    // Keep previous choices removable even when their device or project is no longer listed.
    return [...new Set([...names.keys(), ...selected])].map((id) => ({
      field,
      id,
      label: names.get(id) || id,
      checked: selected.includes(id) || (field === "projectIds" && policy?.allProjects === true && names.has(id)),
    }));
  };

  return {
    allProjects:
      policy?.allProjects === undefined
        ? undefined
        : ({
            field: "allProjects",
            id: "",
            label: "All projects",
            checked: policy.allProjects,
          } satisfies DeviceSharingChoice),
    projects: [
      ...choices(projectNames, "projectIds"),
      {
        field: "noProject",
        id: "",
        label: "No project",
        checked: policy?.noProject ?? false,
      } satisfies DeviceSharingChoice,
    ],
    physical: choices(physicalNames, "physicalDeviceIds"),
  };
}

export function changeDeviceSharing(item: ui.WorkerAgentTool, choice: DeviceSharingChoice, checked: boolean) {
  const next = item.deviceSharing ? clone(DeviceSharingSchema, item.deviceSharing) : create(DeviceSharingSchema);

  if (choice.field === "noProject" || choice.field === "allProjects") next[choice.field] = checked;
  else {
    const ids = new Set(next[choice.field]);

    if (checked) ids.add(choice.id);
    else ids.delete(choice.id);
    next[choice.field] = [...ids];
  }

  return next;
}

const platformLabels = new Map([
  ["ios", "iOS"],
  ["android", "Android"],
  ["macos", "macOS"],
]);

const kindLabels = new Map([
  ["device", "Physical device"],
  ["simulator", "Simulator"],
  ["emulator", "Emulator"],
]);

export function deviceDescription(device: RemoteDeviceTarget) {
  const platform = platformLabels.get(device.platform) ?? device.platform;
  const kind = kindLabels.get(device.kind) ?? device.kind;
  const state = device.busy ? "Busy" : device.booted ? "Available" : device.kind === "device" ? "Offline" : "Can start";

  const install =
    device.canInstall === undefined
      ? "App installation unknown"
      : device.canInstall
        ? "Can install apps"
        : "App installation unavailable";

  return [platform, kind, state, install].join(" · ");
}

export const viewportSizes = [
  { value: "", label: "Browser default" },
  { value: "1280x720", label: "1280 × 720" },
  { value: "1440x900", label: "1440 × 900" },
  { value: "1920x1080", label: "1920 × 1080" },
  { value: "390x844", label: "390 × 844" },
  { value: "custom", label: "Custom size" },
];

export const pageAppearances = [
  { value: "", label: "Browser default" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "no-preference", label: "No preference" },
];

export const devicePlatforms = [
  { value: "", label: "Any platform" },
  { value: "ios", label: "iOS" },
  { value: "android", label: "Android" },
  { value: "apple", label: "Apple" },
];

const previewServers = new Map([
  ["agent_browser", AgentTool.BROWSER],
  ["agent_desktop", AgentTool.DESKTOP],
  ["agent_device", AgentTool.DEVICE],
]);

export function previewWork(item: Item, tool: AgentTool) {
  const content = item.content;

  if (content.case === "toolCall") {
    const { server, name } = content.value;

    if (previewServers.get(server) === tool) return "visual";

    // The enclosing Codex call can span consecutive visual operations on the same watch.
    if ((!server || server === "functions") && ["exec", "wait", "functions.exec", "functions.wait"].includes(name))
      return undefined;
  }

  switch (content.case) {
    case "userMessage":
    case "agentMessage":
    case "reasoning":
    case undefined:
      return undefined;
    case "backgroundTask":
      return "background";
    default:
      return "other";
  }
}
