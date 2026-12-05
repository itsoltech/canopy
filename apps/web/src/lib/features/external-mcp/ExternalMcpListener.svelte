<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import GrowIn from "#lib/shared/ui/GrowIn.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import Switch from "#lib/shared/ui/Switch.svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import McpPortField from "./McpPortField.svelte";
  import McpSettingRow from "./McpSettingRow.svelte";
  import McpProblem from "./McpProblem.svelte";
  import type { ListenerSettings } from "./external-mcp.svelte.ts";
  import {
    listenInterfaceOptions,
    mayChangeEndpoint,
    parseOrigin,
    portError,
    savedListenerSettings,
  } from "./listener-settings.ts";

  let {
    status,
    disabled,
    onsave,
    class: className,
  }: {
    status: ui.ExternalMcpStatus;
    disabled: boolean;
    onsave: (settings: ListenerSettings) => Promise<string>;
    class?: ClassValue;
  } = $props();

  const methods = [
    {
      value: "tailscale",
      label: "Tailscale Serve",
      description: "Let Canopy set up and monitor HTTPS for your tailnet.",
    },
    { value: "proxy", label: "Reverse proxy", description: "Provide the origin of a reverse proxy you manage." },
  ];

  /** Padding of a settings row, for blocks that are not rows (an alert, the save action). */
  const inset = "px-(--settings-row-x) py-(--settings-row-y)";

  const initial = untrack(() => savedListenerSettings(status));

  let enabled = $state(initial.enabled);
  let exposure = $state(initial.exposure ?? "proxy");
  let origin = $state(initial.origin);
  let listenHost = $state(initial.listenHost ?? "");
  let localPortMode = $state(initial.port ? "manual" : "automatic");
  let localPort = $state(initial.port ? String(initial.port) : "");
  let httpsPortMode = $state(initial.tailscalePort ? "manual" : "automatic");
  let httpsPort = $state(initial.tailscalePort ? String(initial.tailscalePort) : "");
  let error = $state("");
  let saving = $state(false);
  let attempted = $state(false);
  let advancedOpen = $state(false);
  let confirmEndpoint = $state(false);
  let form = $state<HTMLFormElement>();

  const managedSupported = initial.exposure !== undefined;
  const useTailscale = $derived(exposure === "tailscale");
  const tailscale = $derived(status.tailscale);
  const unavailable = $derived(tailscale?.unavailable || (tailscale?.state === "unavailable" ? tailscale.error : ""));
  const localPortHint = $derived(status.portAutomatic && !status.listening ? 0 : status.port);
  const localInterfaces = $derived(listenInterfaceOptions(status, listenHost));
  const parsedOrigin = $derived(parseOrigin(origin.trim()));

  const originError = $derived(
    !useTailscale && (parsedOrigin === undefined || (enabled && !parsedOrigin))
      ? "Enter an HTTPS origin or a local HTTP origin. Leave out paths and credentials."
      : "",
  );

  const localPortError = $derived(localPortMode === "manual" ? portError(localPort, 1024) : "");
  const httpsPortError = $derived(useTailscale && httpsPortMode === "manual" ? portError(httpsPort, 1) : "");

  const settings = $derived<ListenerSettings>({
    enabled,
    origin: useTailscale ? initial.origin : (parsedOrigin ?? origin.trim()),
    port: localPortMode === "automatic" ? 0 : Number(localPort),
    exposure: managedSupported ? exposure : undefined,
    listenHost: useTailscale ? initial.listenHost : managedSupported ? listenHost : undefined,
    tailscalePort: useTailscale ? (httpsPortMode === "automatic" ? 0 : Number(httpsPort)) : initial.tailscalePort,
  });

  const changed = $derived(
    settings.enabled !== initial.enabled ||
      settings.origin !== initial.origin ||
      settings.port !== initial.port ||
      settings.exposure !== initial.exposure ||
      settings.listenHost !== initial.listenHost ||
      settings.tailscalePort !== initial.tailscalePort,
  );

  const canRetry = $derived(
    Boolean(status.error || tailscale?.state === "error" || (status.enabled && tailscale?.state === "unavailable")),
  );

  async function save(next: ListenerSettings) {
    if (disabled || saving) return;
    saving = true;
    error = "";

    try {
      error = await onsave(next);

      if (error) return;
      confirmEndpoint = false;

      if (changed) toast("MCP server settings saved");
    } finally {
      saving = false;
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();

    if ((!changed && !canRetry) || disabled || saving) return;
    attempted = true;

    if (originError || localPortError || httpsPortError) {
      if (localPortError || httpsPortError) advancedOpen = true;
      await tick();
      form?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();

      return;
    }

    if (changed && mayChangeEndpoint(status, settings)) {
      error = "";
      confirmEndpoint = true;
    } else {
      void save(settings);
    }
  }
</script>

<form bind:this={form} class={["grid min-w-0 gap-3", className]} onsubmit={(event) => void submit(event)} novalidate>
  <SettingsGroup title="Connection">
    <SettingsRow title="Enable MCP server" description="Turning it off pauses access for authorized apps.">
      {#snippet control()}
        <Switch name="enabled" label="Enable MCP server" {disabled} bind:checked={enabled} />
      {/snippet}
    </SettingsRow>
    {#if managedSupported}
      <McpSettingRow
        label="Connection method"
        description={useTailscale
          ? "Apps need access to your tailnet."
          : "Point your reverse proxy to the listen address."}
      >
        <Select
          name="exposure"
          options={methods}
          {disabled}
          bind:value={exposure}
          onchange={() => {
            attempted = false;
            error = "";
          }}
        />
      </McpSettingRow>
    {/if}
    {#if useTailscale}
      {#if unavailable}
        <GrowIn class={inset}>
          <Alert tone="warning">
            <div class="grid gap-2">
              <p>{unavailable}</p>
              {#if tailscale?.adminUrl}
                <div>
                  <ButtonLink size="sm" href={tailscale.adminUrl} target="_blank" rel="noopener noreferrer">
                    Open Tailscale admin console
                  </ButtonLink>
                </div>
              {/if}
            </div>
          </Alert>
        </GrowIn>
      {/if}
    {:else}
      <GrowIn>
        <McpSettingRow
          label="Public origin"
          description="For direct local testing, set a manual Local port and include it in your loopback URL."
          error={attempted ? originError : ""}
        >
          <Input
            name="origin"
            inputmode="url"
            placeholder="https://mcp.example.com"
            autocomplete="off"
            spellcheck={false}
            required={enabled}
            {disabled}
            bind:value={origin}
          />
        </McpSettingRow>
      </GrowIn>
    {/if}
    {#if managedSupported}
      <Disclosure
        bind:open={advancedOpen}
        align="center"
        summaryClass="px-(--settings-row-x) py-(--settings-row-y) focus-visible:-outline-offset-2"
      >
        {#snippet summary()}
          <span class="text-base/6 font-medium text-zinc-950 sm:text-sm/6 dark:text-white">Advanced settings</span>
        {/snippet}
        <!-- Indented under the summary text, past the chevron, so the rows read as part of it. -->
        <div class="pl-6">
          <div class="divide-y divide-zinc-950/5 border-t border-zinc-950/5 dark:divide-white/8 dark:border-white/8">
            {#if !useTailscale}
              <McpSettingRow label="Listen interface">
                <Select name="listen-host" options={localInterfaces} {disabled} bind:value={listenHost} />
              </McpSettingRow>
            {/if}
            <McpPortField
              name="local-port"
              label="Local port"
              {disabled}
              port={localPortHint}
              automaticPort={status.portAutomatic ? localPortHint : 0}
              bind:mode={localPortMode}
              bind:value={localPort}
              error={attempted ? localPortError : ""}
            />
            {#if useTailscale}
              <McpPortField
                name="https-port"
                label="Tailscale HTTPS port"
                {disabled}
                port={tailscale?.port ?? 0}
                automaticPort={tailscale?.portAutomatic ? tailscale.port : 0}
                bind:mode={httpsPortMode}
                bind:value={httpsPort}
                error={attempted ? httpsPortError : ""}
              />
            {/if}
          </div>
        </div>
      </Disclosure>
    {:else}
      <McpSettingRow label="Local port" error={attempted ? localPortError : ""}>
        <Input name="port" inputmode="numeric" class="tabular-nums" {disabled} bind:value={localPort} />
      </McpSettingRow>
    {/if}
  </SettingsGroup>
  {#if error && !confirmEndpoint}
    <McpProblem title="Could not save MCP server settings" detail={error}>
      <p>Review the connection settings, then try again.</p>
    </McpProblem>
  {/if}
  <DialogActions>
    <Button type="submit" variant="primary" disabled={disabled || (!changed && !canRetry)} loading={saving}>
      {canRetry && !changed ? "Retry connection" : "Save settings"}
    </Button>
  </DialogActions>
</form>

<Dialog
  bind:open={confirmEndpoint}
  title="Change MCP endpoint?"
  description="If the address changes, Canopy revokes app authorizations. Each app must request access again."
  dismissible={!saving}
>
  <div class="grid gap-3">
    {#if error}
      <McpProblem title="Could not change the MCP endpoint" detail={error}>
        <p>Check the connection settings, then try again.</p>
      </McpProblem>
    {/if}
    <DialogActions>
      <Button data-autofocus disabled={saving} onclick={() => (confirmEndpoint = false)}>Cancel</Button>
      <Button variant="danger" {disabled} loading={saving} onclick={() => void save(settings)}>
        Change MCP endpoint
      </Button>
    </DialogActions>
  </div>
</Dialog>
