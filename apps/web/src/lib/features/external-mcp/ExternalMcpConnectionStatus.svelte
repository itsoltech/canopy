<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import StatusDot from "#lib/shared/ui/StatusDot.svelte";
  import type { Tone } from "#lib/shared/ui/tone.ts";
  import McpProblem from "./McpProblem.svelte";

  let {
    status,
    class: className,
  }: {
    status: ui.ExternalMcpStatus;
    class?: ClassValue;
  } = $props();

  type Look = { label: string; tone: Tone; active?: boolean };

  const serveLooks = new Map<string, Look>([
    ["on", { label: "On", tone: "emerald" }],
    ["starting", { label: "Starting…", tone: "sky", active: true }],
    ["stopping", { label: "Stopping…", tone: "sky", active: true }],
    ["error", { label: "Error", tone: "rose" }],
    ["unavailable", { label: "Unavailable", tone: "amber" }],
    ["off", { label: "Off", tone: "neutral" }],
  ]);

  /** Padding of a settings row, for the problems under the rows. */
  const inset = "px-(--settings-row-x) py-(--settings-row-y)";
  const managed = $derived(status.exposure === "tailscale");
  const tailscale = $derived(status.tailscale);

  const serveLook = $derived<Look>(
    serveLooks.get(tailscale?.state ?? "") ??
      (status.enabled ? { label: "Starting…", tone: "sky", active: true } : { label: "Off", tone: "neutral" }),
  );

  const listenerLook = $derived<Look>(
    status.listening
      ? { label: "Listening", tone: "emerald" }
      : status.enabled
        ? { label: "Stopped", tone: "amber" }
        : { label: "Off", tone: "neutral" },
  );

  const listenHost = $derived(status.listenHost.includes(":") ? `[${status.listenHost}]` : status.listenHost);

  const activeEndpoint = $derived(
    status.listening && (!managed || tailscale?.state === "on") ? status.endpointUrl : "",
  );
</script>

{#snippet stateRow(title: string, look: Look, name: string)}
  <!-- A row on phones too: the state is one short word. -->
  <div class="settings-row flex items-center gap-3 px-4 py-3.5">
    <p class="min-w-0 flex-1 truncate text-base/6 font-medium text-zinc-950 sm:text-sm/6 dark:text-white">{title}</p>
    <p role="status" aria-label={name} class="flex shrink-0 items-center gap-1.5 text-sm/5 font-medium text-ink">
      <StatusDot tone={look.tone} active={look.active} />
      {#key look.label}<span in:swap>{look.label}</span>{/key}
    </p>
  </div>
{/snippet}

<SettingsGroup title="Status" class={className}>
  {#if activeEndpoint}
    <!-- First and a row on phones too, so the URL and its copy button stay in the first screen. -->
    <div class="settings-row flex items-center gap-3 px-4 py-3.5">
      <div class="min-w-0 flex-1">
        <p class="text-base/6 font-medium text-zinc-950 sm:text-sm/6 dark:text-white">MCP endpoint</p>
        <p class="text-sm/5 text-pretty text-zinc-500 dark:text-zinc-400">Use this URL to connect an app.</p>
        <p dir="ltr" class="font-mono text-sm/5 wrap-anywhere text-ink select-text">{activeEndpoint}</p>
      </div>
      <CopyButton text={activeEndpoint} label="Copy MCP endpoint" />
    </div>
  {/if}
  {#if managed || tailscale?.state === "stopping"}
    {@render stateRow("Tailscale Serve", serveLook, "Tailscale Serve status")}
  {/if}
  {#if !managed}
    {@render stateRow("Listener", listenerLook, "Listener status")}
    {#if listenHost && status.port && (!status.portAutomatic || status.listening)}
      <SettingsRow title="Listen address">
        <p dir="ltr" class="font-mono text-sm/5 wrap-anywhere text-ink tabular-nums select-text">
          {listenHost}:{status.port}
        </p>
      </SettingsRow>
    {/if}
  {/if}
  {#if status.error}
    <div class={inset}>
      <McpProblem title="Could not start the MCP listener" detail={status.error}>
        <p>
          {managed ? "Check the local port, then try again." : "Check the listen interface and port, then try again."}
        </p>
      </McpProblem>
    </div>
  {/if}
  {#if tailscale?.state === "error" && (!status.error || tailscale.error !== status.error)}
    <div class={inset}>
      <McpProblem title="Could not update Tailscale Serve" detail={tailscale.error}>
        {#if tailscale.adminUrl && !tailscale.unavailable}
          <div>
            <ButtonLink size="sm" href={tailscale.adminUrl} target="_blank" rel="noopener noreferrer">
              Open Tailscale admin console
            </ButtonLink>
          </div>
        {:else}
          <p>Check the Tailscale settings on the gateway, then try again.</p>
        {/if}
      </McpProblem>
    </div>
  {/if}
</SettingsGroup>
