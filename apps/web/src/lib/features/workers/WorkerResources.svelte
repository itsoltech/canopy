<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { observeActivity } from "#lib/shared/activity.ts";
  import { clock } from "#lib/shared/clock.svelte.ts";
  import { revalidateEvery } from "#lib/shared/queries.svelte.ts";
  import { resourceMetrics, resources } from "./worker-resources.ts";

  let {
    worker,
    view = "list",
    class: className,
  }: { worker: ui.Worker; view?: "list" | "compact" | "thread" | "details"; class?: ClassValue } = $props();

  const capabilities = useGatewayCapabilities();
  let active = $state(false);

  const enabled = $derived(
    worker.online && !worker.revokedAt && capabilities?.supportsMethod("GetDiagnostics") !== false,
  );

  const read = $derived(active && enabled ? resources.snapshot : undefined);
  const sample = $derived(!read?.error && read?.data?.get(worker.id));
  const host = $derived(sample && sample.expires > clock.now ? sample.host : undefined);
  const metrics = $derived(resourceMetrics(host));

  $effect(() => (active && enabled ? revalidateEvery(resources.key, 15_000) : undefined));
</script>

{#if enabled}
  <dl
    aria-label="Computer resources"
    class={[
      "flex min-w-0 flex-wrap items-baseline gap-y-0.5 text-sm/5 text-zinc-600 tabular-nums sm:text-xs/5 dark:text-zinc-400",
      view === "compact" ? "justify-between gap-x-2" : "gap-x-4",
      className,
    ]}
    {@attach (element) => observeActivity(element, (visible) => (active = visible))}
  >
    {#each metrics as metric (metric.label)}
      <div
        class={[
          "flex flex-wrap items-baseline gap-x-1",
          view === "thread" && "last:basis-full",
          metric.low && "font-medium text-amber-800 dark:text-amber-300",
        ]}
      >
        <dt>{metric.label}</dt>
        <dd class="contents">
          <span class={["font-medium whitespace-nowrap", !metric.low && "text-zinc-900 dark:text-zinc-100"]}
            >{metric.value}</span
          >
          {#if view !== "compact" && metric.detail}<span>({metric.detail})</span>{/if}
        </dd>
      </div>
    {/each}
  </dl>
  {#if view === "details"}
    <p class="text-sm/5 text-muted">
      {#if host}
        CPU and RAM cover the whole computer. Disk space refers to the drive that stores worker data.
      {:else if read?.loaded || read?.error}
        No recent measurements. Check this computer in Diagnostics.
      {/if}
    </p>
  {/if}
{/if}
