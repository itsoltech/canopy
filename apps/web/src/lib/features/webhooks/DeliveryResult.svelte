<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { timestampFromDate } from "@bufbuild/protobuf/wkt";
  import type { ClassValue } from "svelte/elements";
  import { formatLocalDateTime, formatRelative } from "#lib/shared/format.ts";
  import { deliveryStatus, eventLabel, successful } from "./webhook-options.ts";

  let {
    delivery,
    now = Date.now(),
    detailed = false,
    class: className,
  }: { delivery: ui.WebhookDelivery; now?: number; detailed?: boolean; class?: ClassValue } = $props();

  const date = $derived(new Date(delivery.timestamp));
  const recent = $derived(now - date.getTime() < 86_400_000);
  const passed = $derived(successful(delivery));
</script>

<div class={["flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm/5 text-muted tabular-nums", className]}>
  <span class={[detailed && "font-medium text-ink"]}>{eventLabel(delivery.event)}</span>
  <span class={["font-medium", passed ? "text-emerald-700 dark:text-emerald-400" : "text-rose-700 dark:text-rose-400"]}>
    {passed ? "Delivered" : "Failed"} · {deliveryStatus(delivery)}
  </span>
  <span>{delivery.latencyMs.toLocaleString()} ms</span>
  {#if detailed}
    <span>{delivery.attemptCount.toLocaleString()} {delivery.attemptCount === 1 ? "attempt" : "attempts"}</span>
  {/if}
  <time datetime={delivery.timestamp} title={formatLocalDateTime(date)}>
    {recent && !detailed ? formatRelative(timestampFromDate(date), now) : formatLocalDateTime(date)}
  </time>
</div>
