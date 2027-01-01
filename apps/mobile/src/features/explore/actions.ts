import { randomUUID } from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { createContext, useContext, useMemo, useSyncExternalStore } from "react";
import type { ui } from "@canopy/contracts";
import type { PlanTiming } from "@canopy/client-state/discovery/schedule-plan";

export interface ScheduleInput {
  prompt?: string;
  threadId?: string;
  timing?: PlanTiming;
  projectId?: string;
  name?: string;
  newThread?: ui.NewThreadSchedule;
  check?: () => Promise<string | undefined>;
  runs?: number;
  editId?: string;
  duplicateId?: string;
}

export interface DraftInput {
  message: string;
  task?: string;
  projectId?: string;
  workspaceId?: string;
  workerId?: string;
  askFirst?: boolean;
}

interface Inputs {
  draft: DraftInput;
  bot: { instructions?: string; role?: string };
  schedule: ScheduleInput;
  workflow: { template?: string; prompt?: string; threadId?: string };
  library: { task?: string; projectId?: string; own?: boolean };
  ask: { query?: string; projectId?: string };
  plan: { query: string; projectId?: string };
}

type Entry = { [K in keyof Inputs]: { kind: K; input: Inputs[K] } }[keyof Inputs];

// Only the random, short-lived handle travels through Expo Router, including during thread creation.
export class DiscoveryRoutes {
  private entries = new Map<string, Entry>();

  open(entry: Entry, parent?: string) {
    const discovery = randomUUID();
    this.entries.set(discovery, entry);

    if (parent && parent === guide) setGuide(discovery);

    return discovery;
  }

  get(key?: string) {
    return key ? this.entries.get(key) : undefined;
  }

  release(key: string) {
    this.entries.delete(key);

    if (guide === key) dismissDiscoveryGuide();
  }
}

export const DiscoveryContext = createContext<DiscoveryRoutes | null>(null);
export const GuideEnabled = createContext(false);

function useRoutes() {
  const routes = useContext(DiscoveryContext);

  if (!routes) throw new Error("Missing DiscoveryContext");

  return routes;
}

export function useDiscoveryEntry() {
  const { discovery } = useLocalSearchParams<{ discovery?: string }>();

  return useRoutes().get(discovery);
}

export function useDiscoveryInput<K extends keyof Inputs>(kind: K): Inputs[K] | undefined;
export function useDiscoveryInput(kind: keyof Inputs) {
  const entry = useDiscoveryEntry();

  if (entry?.kind === kind) return entry.input;

  return undefined;
}

let guide: string | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

function setGuide(key?: string) {
  if (guide === key) return;
  guide = key;

  for (const listener of listeners) listener();
}

export function dismissDiscoveryGuide() {
  setGuide();
}

export function useGuide() {
  const enabled = useContext(GuideEnabled);
  const { discovery } = useLocalSearchParams<{ discovery?: string }>();
  const entry = useDiscoveryEntry();
  const active = useSyncExternalStore(subscribe, () => Boolean(entry && discovery && discovery === guide));

  function start() {
    if (enabled && discovery && entry?.kind === "library" && entry.input.task) setGuide(discovery);
  }

  return { active: enabled && active, start };
}

export function useDiscovery() {
  const routes = useRoutes();
  const { discovery: parent } = useLocalSearchParams<{ discovery?: string }>();

  return useMemo(() => {
    const next = (entry: Entry) => ({ discovery: routes.open(entry, parent) });
    const library = (entry: Entry) => router.push({ pathname: "/explore", params: { discovery: routes.open(entry) } });

    return {
      explore: (task?: string, projectId?: string, own?: boolean) =>
        library({ kind: "library", input: { task, projectId, own } }),
      ask: (query?: string, projectId?: string) => library({ kind: "ask", input: { query, projectId } }),
      plan: (query: string, projectId?: string) => library({ kind: "plan", input: { query, projectId } }),
      draft: (input: DraftInput) => router.push({ pathname: "/new-thread", params: next({ kind: "draft", input }) }),
      bot: (instructions?: string, role?: string) =>
        router.push({ pathname: "/create-bot", params: next({ kind: "bot", input: { instructions, role } }) }),
      schedule: (input: ScheduleInput) =>
        router.push({
          pathname: "/settings/[section]",
          params: { section: "schedules", ...next({ kind: "schedule", input }) },
        }),
      workflow: (input: Inputs["workflow"]) =>
        router.push({ pathname: "/automations", params: next({ kind: "workflow", input }) }),
      today: () => router.push("/today"),
    };
  }, [routes, parent]);
}
