<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { formatLocalDateTime } from "#lib/shared/format.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import DeliveryResult from "./DeliveryResult.svelte";
  import { authTypes, eventLabel, hasFilters } from "./webhook-options.ts";
  import WebhookProblem from "./WebhookProblem.svelte";

  let {
    webhook,
    now,
    disabled,
    testing,
    pendingEnabled,
    error,
    ontest,
    ontoggle,
    onshow,
    class: className,
  }: {
    webhook: ui.Webhook;
    now: number;
    disabled: boolean;
    testing: boolean;
    pendingEnabled: boolean | undefined;
    error: { testing: boolean; detail: string } | undefined;
    ontest: () => void;
    ontoggle: (enabled: boolean) => void;
    onshow: (action: "edit" | "logs" | "rotate" | "delete") => void;
    class?: ClassValue;
  } = $props();

  const expiry = $derived(webhook.expiresAt ? new Date(webhook.expiresAt) : undefined);
  const expired = $derived(expiry && expiry.getTime() <= now);
  const inactive = $derived(webhook.createdViaMcp && !webhook.mcpActive);
  const status = $derived(pendingEnabled ?? webhook.enabled);

  const summary = $derived(
    [
      webhook.createdViaMcp && "Created through MCP",
      webhook.events.length === 1 ? eventLabel(webhook.events[0]!) : `${webhook.events.length} events`,
      hasFilters(webhook.filters) ? "Filtered threads" : "All threads",
      authTypes.find(({ value }) => value === webhook.authType)?.label,
      webhook.oneShot && "Send once",
      expiry && `${expired ? "Expired" : "Expires"} ${formatLocalDateTime(expiry)}`,
    ]
      .filter(Boolean)
      .join(" · "),
  );
</script>

<li aria-label={webhook.name} class={["@container min-w-0 px-(--settings-row-x) py-(--settings-row-y)", className]}>
  <div
    class="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 @2xl:grid-cols-[minmax(0,1fr)_auto_auto]"
  >
    <div class="flex min-w-0 flex-col items-start gap-1 @xs:flex-row @xs:items-center @xs:gap-2">
      <h2 class="max-w-full min-w-0 font-medium text-ink"><TruncatedText text={webhook.name} /></h2>
      <Badge compact tone={expired || inactive ? "amber" : status ? "emerald" : "neutral"}>
        {expired ? "Expired" : inactive ? "MCP inactive" : status ? "Enabled" : "Disabled"}
      </Badge>
    </div>
    <div class="col-span-full row-start-2 grid min-w-0 gap-1 text-sm/5 text-muted @2xl:col-span-1">
      <p dir="ltr" class="wrap-anywhere text-ink select-text">{webhook.urlOrigin}</p>
      <p class="text-pretty wrap-anywhere">{summary}</p>
      {#if inactive}
        <p>Check the MCP server and app authorization to resume deliveries.</p>
      {:else if expired}
        <p>Edit the expiry date to resume deliveries.</p>
      {/if}
      <div role="status" class="tabular-nums">
        {#if testing}
          Testing webhook…
        {:else if webhook.recentDelivery}
          <DeliveryResult delivery={webhook.recentDelivery} {now} />
        {:else}
          No deliveries yet
        {/if}
      </div>
    </div>
    <div
      class="col-span-full flex flex-wrap items-center gap-2 @2xl:col-span-1 @2xl:col-start-2 @2xl:row-span-2 @2xl:row-start-1"
    >
      <Button
        size="sm"
        icon="paper-airplane"
        disabled={disabled || inactive || expired}
        loading={testing}
        onclick={ontest}>Test</Button
      >
      <Button size="sm" variant="ghost" icon="clock" {disabled} onclick={() => onshow("logs")}>View deliveries</Button>
    </div>
    <div class="col-start-2 row-start-1 flex items-center gap-2 @2xl:col-start-3 @2xl:row-span-2">
      <Switch
        name="enabled-{webhook.id}"
        label="Enable {webhook.name}"
        {disabled}
        bind:checked={() => status, ontoggle}
      />
      <DropdownMenu label="Webhook actions" placement="bottom-end" sheet>
        {#snippet trigger(props)}
          <IconButton icon="ellipsis-horizontal" label="Actions for {webhook.name}" {disabled} {...props} />
        {/snippet}
        <MenuItem icon="pencil-square" onselect={() => onshow("edit")}>Edit webhook</MenuItem>
        {#if webhook.authType !== "none"}
          <MenuItem icon="arrow-path" onselect={() => onshow("rotate")}>Rotate secret</MenuItem>
        {/if}
        <MenuSeparator />
        <MenuItem icon="trash" danger onselect={() => onshow("delete")}>Delete webhook</MenuItem>
      </DropdownMenu>
    </div>
  </div>
  {#if error}
    <WebhookProblem
      title={error.testing ? "Could not test webhook" : "Could not change webhook status"}
      advice="Refresh webhooks and check the receiver settings."
      detail={error.detail}
      class="mt-2"
    />
  {/if}
</li>
