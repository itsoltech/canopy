import type { JsonObject } from "@canopy/domain/json";
import { MAX_PLUGIN_CANVAS_FRAME_RATE } from "../contract.ts";
import { pluginInstallations, type PluginPackage } from "../installation/state.svelte.ts";
import type { PluginRuntime } from "../runtime/client.ts";
import { fitWorkActivityInput } from "./work-activity-feed.ts";

interface Session {
  count: number;
  runtime: Promise<PluginRuntime>;
  tail: Promise<void>;
  queued: number;
  nextCall: number;
}

const viewSessions = new Map<PluginPackage, Session>();
const layerSessions = new Map<PluginPackage, Session>();
const widgetSessions = new Map<PluginPackage, Session>();
const assetMaps = new WeakMap<PluginPackage, ReadonlyMap<string, Blob>>();
const executionGroups = { views: viewSessions, layers: layerSessions, widgets: widgetSessions };

export function pluginAssets(plugin: PluginPackage): ReadonlyMap<string, Blob> {
  const prior = assetMaps.get(plugin);

  if (prior) return prior;

  const files = new Map<string, Blob>();

  for (const [key, path] of Object.entries(plugin.manifest.assets ?? {})) {
    const asset = plugin.assets.get(path);

    if (asset) files.set(key, asset);
  }

  assetMaps.set(plugin, files);

  return files;
}

export function pluginEnabled(plugin: PluginPackage): boolean {
  return pluginInstallations.active.includes(plugin);
}

export function pluginModel(plugin: PluginPackage, model: JsonObject, hasWindowCanvas = true): JsonObject {
  const data = hasWindowCanvas ? { ...model, maxCanvasFrameRate: MAX_PLUGIN_CANVAS_FRAME_RATE } : model;

  return plugin.manifest.contributions.settings ? { ...data, settings: pluginInstallations.settingsFor(plugin) } : data;
}

export function usePluginExecution(plugin: PluginPackage, group: keyof typeof executionGroups = "views") {
  const sessions = executionGroups[group];

  const canRun =
    group === "widgets"
      ? () =>
          pluginInstallations.backgroundApproved.includes(plugin) &&
          pluginInstallations.widgetPlacementFor(plugin).enabled
      : () => pluginEnabled(plugin);

  function createSession(): Session {
    const runtime = import("../runtime/client.ts").then(({ PluginRuntime }) => {
      if (!canRun()) throw new Error("Plugin disabled");

      return new PluginRuntime(plugin.source);
    });

    const session = { count: 0, runtime, tail: Promise.resolve(), queued: 0, nextCall: 0 };
    sessions.set(plugin, session);
    void runtime.catch(() => {});

    return session;
  }

  const session = sessions.get(plugin) ?? createSession();
  session.count++;
  let released = false;

  return {
    call(handler: string, input: { model?: JsonObject; event: JsonObject }, isCurrent?: () => boolean) {
      if (released || !canRun()) return Promise.resolve(undefined);

      if (session.queued >= 256) return Promise.reject(new Error("Too many pending plugin renders"));
      session.queued++;

      const call = session.tail.then(async () => {
        if (released || !canRun() || isCurrent?.() === false) return;
        const runtime = await session.runtime;
        const delay = session.nextCall - performance.now();

        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));

        if (released || !canRun() || isCurrent?.() === false) return;
        session.nextCall = performance.now() + 20;
        const result = await runtime.call(handler, fitWorkActivityInput(input));

        return !released && canRun() ? result : undefined;
      });

      session.tail = call
        .then(
          () => {},
          () => {},
        )
        .finally(() => session.queued--);

      return call;
    },
    close() {
      if (released) return;
      released = true;

      if (--session.count > 0) return;
      sessions.delete(plugin);
      void session.runtime.then(
        (runtime) => runtime.close(),
        () => {},
      );
    },
  };
}

export async function callPluginCommand(plugin: PluginPackage, handler: string) {
  const session = usePluginExecution(plugin, "layers");

  try {
    const model = plugin.manifest.contributions.settings ? pluginModel(plugin, {}, false) : undefined;
    await session.call(handler, { ...(model && { model }), event: { type: "command" } });
  } finally {
    session.close();
  }
}
