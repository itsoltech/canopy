<script lang="ts">
  import PoolTailscale from "../PoolTailscale.svelte";
  import GatewayFields from "./GatewayFields.svelte";
  import PoolProfileDialog from "./PoolProfileDialog.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import type { NetworkAccessState } from "#lib/features/network/network-access.svelte.ts";
  import {
    automaticCloud,
    cloudConnectionHint,
    cloudNetworkHint,
    profileLabel,
    deferredConnectionHint,
    connectionMissing,
    poolUsesTailscale,
    setConnectionMode,
    applyPoolRoute,
  } from "@canopy/domain/pool-editor";
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { automaticBoat } from "../pools.ts";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";

  let {
    config = $bindable(),
    snapshot,
    network,
    onenable,
    onsaved,
    onrefresh,
    class: className,
  }: {
    config: ui.PoolConfiguration;
    snapshot: ui.WorkerPoolsSnapshot;
    network: NetworkAccessState;
    onenable: () => void;
    onsaved: (next: ui.WorkerPoolsSnapshot) => void;
    onrefresh: () => void;
    class?: ClassValue;
  } = $props();

  let adding = $state(false);
  const shared = $derived(snapshot.connectionDefaults?.tailscaleRevision ?? "");
  const tailscale = $derived(poolUsesTailscale(config, snapshot));
  const mode = $derived(config.connectionMode || "direct");

  function saved(next: ui.WorkerPoolsSnapshot) {
    if (mode === "tailscale" && !next.connectionDefaults?.tailscaleRevision) config.connectionMode = "auto";

    if (mode !== "direct") applyPoolRoute(config, next.connectionDefaults);
    onsaved(next);
  }

  const profiles = $derived(snapshot.profiles);
  const canDefer = $derived(!!snapshot.connectionDefaults && !config.pool?.policy?.enabled);
  const key = (item: ui.PoolProfile | ui.WorkerPool) => (item.profileId ? item.provider + "/" + item.profileId : "");

  const options = $derived([
    ...profiles.map((profile) => ({ value: key(profile), label: profileLabel(profile) })),
    ...(canDefer ? [{ value: "", label: "Set up later" }] : []),
  ]);

  function select(provider: string, id: string) {
    if (!config.pool) return;
    config.pool.provider = provider;
    config.pool.profileId = id;
  }

  function choose(value: string) {
    const profile = profiles.find((item) => key(item) === value);
    select(profile?.provider ?? "", profile?.profileId ?? "");
  }
</script>

{#if config.pool}
  <div class={["grid min-w-0 gap-4", className]}>
    <div class="grid min-w-0 gap-2">
      {#if profiles.length || config.pool.profileId}
        <Field
          label="Agent profile"
          description={config.pool.profileId
            ? "Workers receive the profile’s API key and secrets to access the model."
            : "Choose how workers access the model."}
        >
          <Select
            name="profile"
            placeholder={config.pool.profileId ? "Profile unavailable" : "Choose a profile"}
            {options}
            value={key(config.pool)}
            onchange={choose}
          />
        </Field>
      {:else}
        <div>
          <p class="font-medium">No shared agent profiles</p>
          <p class="text-sm/5 text-muted">
            Workers need an API key for Codex or Claude. They can’t use your computer’s login.
          </p>
        </div>
      {/if}
      <div><Button size="sm" onclick={() => (adding = true)}>Add agent profile</Button></div>
    </div>
    {#if automaticCloud(config.pool)}
      <div class="grid min-w-0 gap-1">
        <h3 class="font-medium">Gateway connection</h3>
        <p class="text-sm/5 text-pretty text-muted">{cloudConnectionHint}</p>
        <p class="text-sm/5 text-pretty wrap-anywhere text-muted">{cloudNetworkHint}</p>
      </div>
    {:else if snapshot.adapters.includes("pool-tailscale")}
      <div class="grid min-w-0 gap-2">
        <Field label="Gateway connection">
          <Select
            name="connectionMode"
            value={mode}
            options={[
              { value: "auto", label: "Automatic", description: "Use Tailscale for remote pools when available." },
              { value: "tailscale", label: "Tailscale", description: "Join workers to your private network." },
              { value: "direct", label: "Direct", description: "Choose a gateway address workers can reach." },
            ]}
            onchange={(value) => setConnectionMode(config, value, snapshot)}
          />
        </Field>
        {#if mode !== "direct"}
          {#if config.gatewayUrl}
            <p class="text-sm/5 wrap-anywhere text-muted">
              {tailscale ? "Tailscale" : "Direct"} · <span class="select-text">{config.gatewayUrl}</span>
            </p>
          {:else if !tailscale || shared}
            <p class="text-sm/5 text-muted">
              {tailscale
                ? "Connect the gateway to Tailscale and allow Tailscale in Network access."
                : "Turn on network access or choose Direct to enter a gateway address."}
            </p>
            {#if network.loaded && !network.error && (network.status.state === "off" || tailscale)}
              <div>
                <Button size="sm" loading={network.busy} onclick={onenable}
                  >{network.status.state === "off" ? "Turn on network access" : "Check Tailscale"}</Button
                >
              </div>
            {/if}
          {/if}
          {#if tailscale && !automaticBoat(config.pool)}
            <p class="text-sm/5 text-muted">
              Include tailscale and tailscaled in the worker image alongside Canopy and the agent CLI.
            </p>
          {/if}
          <div><PoolTailscale compact revision={shared} onsaved={saved} /></div>
        {/if}
      </div>
    {/if}
    {#if mode === "direct"}
      <GatewayFields bind:config defaults={snapshot.connectionDefaults} {network} {onenable} />
    {/if}
    <Field
      label="Runtime limit (minutes)"
      description={automaticBoat(config.pool)
        ? "Allow time for initial setup within the 5-minute to 24-hour limit."
        : "Set a limit for each run, from 5 minutes to 24 hours."}
    >
      <Input name="ttlMinutes" type="number" min={5} max={1440} bind:value={config.pool.ttlMinutes} />
    </Field>
    {#if canDefer && connectionMissing(config)}
      <p class="text-sm/5 text-muted">
        {deferredConnectionHint(config)}
      </p>
    {/if}
  </div>
  {#if adding}
    <PoolProfileDialog
      pool={config.pool}
      onexited={() => (adding = false)}
      onadded={(provider, id) => {
        select(provider, id);
        onrefresh();
      }}
    />
  {/if}
{/if}
