<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import {
    boatAutoImage,
    boatSizes,
    publicFieldError,
    selectBoatSize,
    type Infrastructure,
  } from "@canopy/domain/pool-editor";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import { automaticBoat } from "../../pools.ts";

  let {
    pool = $bindable(),
    entry,
    supported,
    originalImage,
    class: className,
  }: {
    pool: ui.WorkerPool;
    entry: Infrastructure;
    supported: boolean;
    originalImage: string;
    class?: ClassValue;
  } = $props();

  const automatic = $derived(automaticBoat(pool));

  let snapshotName = $state(
    untrack(() => {
      const name = automatic ? originalImage : pool.image;

      return name === boatAutoImage ? "" : name;
    }),
  );

  let touched = $state(false);

  function rename(name: string) {
    snapshotName = name;
    // Only the explicit setup choice can opt in to preparing a machine.
    pool.image = name === boatAutoImage ? "" : name;
  }

  function choose(mode: string) {
    touched = false;

    if (mode === "automatic") {
      pool.image = boatAutoImage;
      pool.runSetup = false;
    } else {
      rename(snapshotName);
    }
  }
</script>

<div class={["grid min-w-0 grid-cols-1 items-start gap-4 @sm:grid-cols-2", className]}>
  {#if supported}
    <Field label="Machine setup" class="min-w-0">
      <Select
        name="boatSetup"
        aria-label="Machine setup"
        options={[
          { value: "automatic", label: "Automatic", description: "Use Boat without a saved snapshot." },
          { value: "snapshot", label: "Saved snapshot", description: "Use a snapshot from your Boat account." },
        ]}
        value={automatic ? "automatic" : "snapshot"}
        onchange={choose}
      />
    </Field>
  {/if}
  <Field label="Machine size" class="min-w-0">
    <Select
      name="size"
      options={boatSizes}
      bind:value={() => pool.size, (next: string) => selectBoatSize(pool, next)}
    />
  </Field>

  {#if automatic}
    <div class="col-span-full grid gap-1 text-sm/5 text-pretty text-muted">
      <p>
        Canopy prepares a private machine for the first worker, including a test or standby worker. It sets up systemd,
        Git, the Canopy worker and your agent’s CLI. Canopy stops the machine and forks a copy for each worker.
      </p>
      <p>On a Boat trial, choose Small or Default and set a runtime of up to 120 minutes.</p>
    </div>
  {:else}
    <Field
      label={entry.image.label}
      class={["min-w-0", supported && "col-span-full"]}
      description={entry.hint}
      error={touched && snapshotName ? publicFieldError(entry.image, snapshotName) || undefined : undefined}
    >
      <Input
        name="image"
        placeholder={entry.image.example}
        autocomplete="off"
        spellcheck={false}
        autocapitalize="off"
        bind:value={() => snapshotName, rename}
        onblur={() => (touched = true)}
      />
    </Field>
  {/if}
</div>
