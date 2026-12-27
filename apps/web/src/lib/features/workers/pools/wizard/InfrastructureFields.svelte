<script lang="ts">
  import {
    automaticCloud,
    canChooseCloudSetup,
    cloudRateHint,
    cloudSetupOptions,
    configurationInfrastructure,
    dockerFields,
    dockerHostMode,
    dockerHostOptions,
    selectDockerHost,
    infrastructureChoices,
    type PublicField,
    publicFieldError,
    selectInfrastructure,
    setManualImage,
  } from "@canopy/domain/pool-editor";
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { automaticBoat } from "../pools.ts";
  import BoatFields from "./infra/BoatFields.svelte";
  import CredentialField from "./infra/CredentialField.svelte";
  import DockerWorkerField from "./infra/DockerWorkerField.svelte";

  let {
    config = $bindable(),
    snapshot,
    original,
    storedCredentials,
    class: className,
  }: {
    config: ui.PoolConfiguration;
    snapshot: ui.WorkerPoolsSnapshot;
    original: ui.PoolConfiguration | undefined;
    storedCredentials: string[];
    class?: ClassValue;
  } = $props();

  const options = $derived(infrastructureChoices(snapshot.adapters));
  const entry = $derived(configurationInfrastructure(config));
  const unavailable = $derived(options.find((item) => item.value === config.infrastructure)?.disabled);
  const pool = $derived(config.pool);
  const cloud = $derived(automaticCloud(pool));
  const chooseSetup = $derived(canChooseCloudSetup(config, snapshot.adapters));
  const boat = $derived(config.infrastructure === "boat");
  const supportsBoatSetup = $derived(snapshot.adapters.includes("boat-fork"));
  const automatic = $derived(automaticBoat(pool));
  const docker = $derived(config.infrastructure === "docker" && snapshot.dockerHostsSupported);
  const hostMode = $derived(dockerHostMode(config));

  const hostOptions = $derived(
    snapshot.dockerRemoteUnavailable
      ? dockerHostOptions.filter(({ value }) => value === "gateway" || value === "worker")
      : dockerHostOptions,
  );

  const fields = $derived(docker && hostOptions.some(({ value }) => value === hostMode) ? dockerFields(config) : entry);
  let touched = $state<Record<string, boolean>>({});

  function choose(id: string) {
    selectInfrastructure(config, id, snapshot);
    touched = {};
  }

  function changeSetup(mode: string) {
    selectInfrastructure(config, config.infrastructure, snapshot, mode);
    touched = {};
  }

  function chooseHost(mode: string) {
    selectDockerHost(config, mode, original);
    touched = {};
  }

  function updateHost(key: string, value: string) {
    if (config.settings[key] === value) return;
    config.settings[key] = value;
    config.credentials = {};
  }
</script>

{#snippet publicInput(field: PublicField, value: string, update: (next: string) => void, wide = false)}
  <Field
    label={field.label}
    description={field.key === "hostFingerprint" ? "Verify the SHA-256 fingerprint with the Docker host operator." : ""}
    class={["min-w-0", wide && "col-span-full"]}
    error={touched[field.key] && value ? publicFieldError(field, value) || undefined : undefined}
  >
    <Input
      name={field.key}
      placeholder={field.example}
      inputmode={["port", "network", "account", "diskGiB"].includes(field.key) ? "numeric" : "text"}
      spellcheck={false}
      autocapitalize="off"
      autocomplete="off"
      bind:value={() => value, update}
      onblur={() => (touched[field.key] = true)}
    />
  </Field>
{/snippet}

<div class={["@container grid min-w-0 grid-cols-1 gap-4", className]}>
  <Field
    label="Run workers on"
    description={boat || chooseSetup ? "" : (entry?.hint ?? "")}
    error={unavailable ? "This infrastructure is unavailable. Ask the gateway operator to restore access." : undefined}
  >
    <Select
      name="infrastructure"
      aria-label="Run workers on"
      {options}
      disabled={Boolean(config.revision)}
      bind:value={() => config.infrastructure, choose}
    />
  </Field>

  {#if pool && entry && fields}
    {#if chooseSetup}
      <Field label="Machine setup" description={entry.hint}>
        <Select
          name="cloudSetup"
          aria-label="Machine setup"
          options={cloudSetupOptions}
          value={cloud ? "automatic" : "private"}
          onchange={changeSetup}
        />
      </Field>
    {/if}
    {#key cloud ? entry.cloud : entry.id}
      <div class="grid min-w-0 grid-cols-1 items-start gap-4 @sm:grid-cols-2">
        {#if docker}
          <Field
            label="Docker host"
            class="col-span-full min-w-0"
            description={snapshot.dockerRemoteUnavailable
              ? "Windows gateways don’t support remote Docker connections over SSH or TLS."
              : ""}
          >
            <Select
              name="dockerHost"
              aria-label="Docker host"
              options={hostOptions}
              bind:value={() => hostMode, chooseHost}
            />
          </Field>
          {#if hostMode === "worker"}
            <DockerWorkerField
              class="col-span-full"
              workers={snapshot.dockerWorkers}
              workerId={config.settings["workerId"]}
              onselect={(id) => (config.settings["workerId"] = id)}
            />
          {/if}
          {#each fields.settings as field (field.key)}
            {@render publicInput(field, config.settings[field.key] ?? "", (next) => updateHost(field.key, next))}
          {/each}
        {/if}
        {#if boat && config.pool}
          <BoatFields
            class="col-span-full"
            bind:pool={config.pool}
            {entry}
            supported={supportsBoatSetup}
            originalImage={original?.pool?.image ?? ""}
          />
        {:else}
          {#if !cloud}
            {@render publicInput(
              entry.image,
              pool.image,
              (next) => setManualImage(pool, next),
              entry.id === "docker" || entry.id === "kubernetes",
            )}
          {/if}
          {#if entry.size}
            {@render publicInput(entry.size, pool.size, (next) => (pool.size = next))}
          {/if}
        {/if}
        {#each entry.settings as field (field.key)}
          {@render publicInput(
            field,
            config.settings[field.key] ?? "",
            (next) => (config.settings[field.key] = next),
            field.key === "networkCidr" && entry.id === "ec2",
          )}
        {/each}
      </div>

      <div class="grid min-w-0 grid-cols-1 gap-4 @sm:grid-cols-2 @xl:grid-cols-3">
        <Field label="vCPUs" class="min-w-0">
          <Input name="cpus" type="number" min={1} max={256} disabled={boat} steppers={false} bind:value={pool.cpus} />
        </Field>
        <Field label="Memory (MiB)" class="min-w-0">
          <Input
            name="memoryMb"
            type="number"
            min={256}
            max={1_048_576}
            disabled={boat}
            steppers={false}
            bind:value={pool.memoryMb}
          />
        </Field>
        <Field
          label={cloud ? "Hourly estimate (USD)" : "Hourly rate (USD)"}
          class="col-span-full min-w-0 @xl:col-span-1"
        >
          <Input
            name="hourlyUsd"
            type="number"
            min={0}
            max={10_000}
            step={0.001}
            steppers={false}
            bind:value={pool.hourlyUsd}
          />
        </Field>
      </div>
      <div class="grid gap-1 text-sm/5 text-pretty text-muted">
        {#if entry.size}
          <p>Match the CPU count and memory to the machine type.</p>
        {/if}
        {#if cloud}
          <p>{cloudRateHint}</p>
        {/if}
        {#if entry.id === "hetzner"}
          <p>Hetzner charges for stopped servers until you delete them.</p>
        {/if}
        {#if automatic}
          <p>Canopy leaves your Boat plan unchanged. Check what Boat charges for extra starts.</p>
        {/if}
        <p>Canopy uses this rate to check the budget. At 0, the budget can’t limit worker costs.</p>
      </div>

      {#if pool.driver !== "external" && !automatic}
        <Checkbox
          name="runSetup"
          label="Run setup after copying the project"
          description="Use the image’s setup script only with trusted projects."
          bind:checked={pool.runSetup}
        />
      {/if}

      {#if fields.credentials.length}
        <div class="grid min-w-0 gap-4 border-t border-divider pt-4">
          <div class="grid gap-1">
            <h3 class="text-base/6 font-medium sm:text-sm/6">Credentials</h3>
            {#if automatic}
              <p class="text-sm/5 text-pretty text-muted">
                Use a Boat API key that can read limits, manage and fork machines, and run commands.
              </p>
            {/if}
            {#if docker && hostMode === "ssh"}
              <p class="text-sm/5 text-pretty text-muted">Paste an unencrypted OpenSSH or PEM key.</p>
            {/if}
            {#if cloud && entry.cloud}
              <p class="text-sm/5 text-pretty text-muted">{entry.cloud.credentialHint}</p>
            {/if}
            {#if storedCredentials.length}
              <p class="text-sm/5 text-pretty text-muted">Leave saved credentials blank to keep them.</p>
            {/if}
            {#if config.storedCredentials.length && fields.editHint}
              <p class="text-sm/5 text-pretty text-muted">{fields.editHint}</p>
            {/if}
          </div>
          <div class="grid min-w-0 grid-cols-1 gap-4 @sm:grid-cols-2">
            {#each fields.credentials as field (field.key)}
              <CredentialField
                {field}
                bind:credentials={config.credentials}
                stored={storedCredentials.includes(field.key)}
                class={[(field.wide || fields.credentials.length === 1) && "col-span-full"]}
              />
            {/each}
          </div>
        </div>
      {/if}
    {/key}
  {/if}
</div>
