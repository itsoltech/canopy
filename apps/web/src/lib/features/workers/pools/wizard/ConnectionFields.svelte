<script lang="ts">
  import { profileLabel } from "@canopy/domain/pool-editor";
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import { automaticBoat } from "../pools.ts";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";

  let {
    config = $bindable(),
    profiles,
    class: className,
  }: {
    config: ui.PoolConfiguration;
    profiles: ui.PoolProfile[];
    class?: ClassValue;
  } = $props();

  const key = (item: ui.PoolProfile | ui.WorkerPool) => item.provider + "/" + item.profileId;
  const options = $derived(profiles.map((profile) => ({ value: key(profile), label: profileLabel(profile) })));

  function choose(value: string) {
    const profile = profiles.find((item) => key(item) === value);

    if (!profile || !config.pool) return;
    config.pool.provider = profile.provider;
    config.pool.profileId = profile.profileId;
  }
</script>

{#if config.pool}
  <div class={["grid min-w-0 gap-4", className]}>
    <Field
      label="Agent profile"
      description={profiles.length
        ? "Workers receive this profile’s shared API endpoint key and secrets."
        : "Set up a shared API endpoint for Codex or Claude in Settings → Providers to see profiles here."}
    >
      <Select
        name="profile"
        placeholder="Choose a profile"
        {options}
        disabled={!profiles.length}
        value={key(config.pool)}
        onchange={choose}
      />
    </Field>
    <Field label="Gateway address" description="Use the HTTPS address workers can reach, including the gateway port.">
      <Input
        name="gatewayUrl"
        type="url"
        autocomplete="off"
        spellcheck={false}
        placeholder="https://gateway.example.com:7443"
        bind:value={config.gatewayUrl}
      />
    </Field>
    <Field
      label="Certificate fingerprint (SHA-256)"
      optional
      description="For a self-signed certificate, verify the fingerprint with the gateway operator before pasting it."
    >
      <Input name="fingerprint" autocomplete="off" spellcheck={false} maxlength={95} bind:value={config.fingerprint} />
    </Field>
    <Field
      label="Runtime limit (minutes)"
      description={automaticBoat(config.pool)
        ? "Allow time for initial setup within the 5-minute to 24-hour limit."
        : "Set a limit for each run, from 5 minutes to 24 hours."}
    >
      <Input name="ttlMinutes" type="number" min={5} max={1440} bind:value={config.pool.ttlMinutes} />
    </Field>
  </div>
{/if}
