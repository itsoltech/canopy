<script lang="ts">
  import type { Snippet } from "svelte";
  import type { JsonObject } from "@canopy/domain/json";
  import type { PluginActivitySubscription } from "@canopy/domain/plugin-package";
  import { untrack } from "svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import { parsePluginView, type PluginView as View } from "../contract.ts";
  import type { PluginPackage } from "../installation/state.svelte.ts";
  import PluginView from "../render/PluginView.svelte";
  import { pluginAssets, pluginEnabled, pluginModel, usePluginExecution } from "./execution.ts";
  import { useWorkActivity, type WorkActivityOrigin } from "./work-activity.svelte.ts";

  let {
    plugin,
    render,
    model,
    original,
    onhostaction,
    requireOriginal = false,
    decoration = false,
    instance,
    eventType = "render",
    activity,
    activityOrigin,
    preserveOriginal = false,
  }: {
    plugin: PluginPackage;
    render: string;
    model: JsonObject;
    original?: Snippet;
    onhostaction?: (action: string) => boolean;
    requireOriginal?: boolean;
    decoration?: boolean;
    instance?: string;
    eventType?: "render" | "command";
    activity?: PluginActivitySubscription | undefined;
    activityOrigin?: WorkActivityOrigin | undefined;
    preserveOriginal?: boolean;
  } = $props();

  let view = $state.raw<View>();
  let viewInstance = $state<string>();
  let failed = $state(false);
  let session: ReturnType<typeof usePluginExecution> | undefined;
  let revision = 0;
  let lastWorkActivity: JsonObject | null | undefined;

  const workActivity = useWorkActivity(
    () => activity,
    () => pluginEnabled(plugin),
    () => activityOrigin,
  );

  function modelWithActivity(snapshot: JsonObject | null | undefined): JsonObject {
    return pluginModel(plugin, snapshot === undefined ? model : { ...model, workActivity: snapshot });
  }

  function usesOriginal(candidate: View): boolean {
    if (candidate.type === "Original") return true;

    if (candidate.type === "Stack" || candidate.type === "Row") return candidate.children.some(usesOriginal);

    return false;
  }

  async function renderView(handler: string, data: JsonObject, event: JsonObject) {
    const current = ++revision;
    const mounted = instance;
    const sameActivity = workActivity.capture();

    try {
      const result = await session?.call(handler, { model: data, event }, sameActivity);

      if (revision !== current || mounted !== instance || !pluginEnabled(plugin) || sameActivity?.() === false) return;
      const candidate = parsePluginView(result);
      const usesBuiltin = usesOriginal(candidate);

      view =
        (requireOriginal && !usesBuiltin) || (usesBuiltin && !original && !preserveOriginal) ? undefined : candidate;
      viewInstance = mounted;
      failed = !view;
    } catch {
      if (revision === current) {
        view = undefined;
        failed = true;
      }
    }
  }

  $effect(() => {
    const owner = plugin;

    if (!pluginEnabled(owner)) return;
    session = usePluginExecution(owner);

    return () => {
      revision++;
      session?.close();
      session = undefined;
    };
  });

  $effect(() => {
    void instance;
    const snapshot = workActivity.snapshot;
    const data = modelWithActivity(snapshot);
    const handler = render;
    const type = lastWorkActivity !== undefined && lastWorkActivity !== snapshot ? "activity.snapshot" : eventType;
    lastWorkActivity = snapshot;

    untrack(() => void renderView(handler, data, { type }));
  });

  function select(action: string, value?: string | boolean) {
    if (!pluginEnabled(plugin) || viewInstance !== instance) return;

    if (value === undefined && onhostaction?.(action)) return;
    const data = modelWithActivity(workActivity.snapshot);
    void renderView(action, data, value === undefined ? { type: "action" } : { type: "action", value });
  }
</script>

{#if view && viewInstance === instance && pluginEnabled(plugin)}
  <PluginView {view} assets={pluginAssets(plugin)} {original} onaction={select} />
{:else if original && !decoration}
  {@render original()}
{:else if eventType === "command"}
  {#if failed}
    <div class="flex flex-col items-start gap-3">
      <p class="text-sm text-muted" role="status">Could not open this plugin view.</p>
      <ButtonLink href="/settings/plugins" variant="secondary">Open Plugins</ButtonLink>
    </div>
  {:else}
    <p class="text-sm text-muted" role="status">Opening plugin…</p>
  {/if}
{/if}
