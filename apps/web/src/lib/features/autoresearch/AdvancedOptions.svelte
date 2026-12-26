<script lang="ts">
  import { researchStrategies } from "@canopy/domain/autoresearch";
  import { planFields } from "@canopy/ui/autoresearch-plans";
  import type { ClassValue } from "svelte/elements";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import type { RunSetup } from "./setup.svelte.ts";

  let { setup, class: className }: { setup: RunSetup; class?: ClassValue } = $props();

  const hints = {
    auto: "Let the agent choose a strategy for each round.",
    explore: "Try a new direction.",
    exploit: "Build on a promising result.",
    backtrack: "Return to an earlier round and try a different path.",
    replicate: "Repeat a test to check its reliability.",
    falsify: "Look for evidence against a hypothesis.",
    optimize: "Refine a proposal to improve the result.",
    ablate: "Remove one part to measure its effect.",
    merge: "Combine ideas from different branches.",
    ensemble: "Combine the predictions of several approaches.",
  };

  const strategies = researchStrategies.map((value) => ({
    value,
    label: value === "auto" ? "Automatic" : value.charAt(0).toUpperCase() + value.slice(1),
    description: hints[value],
  }));

  const fields = $derived(
    planFields.filter((field) => {
      if (field.key.startsWith("reviewer")) return !setup.measured && !setup.fleet.autoAgents;

      if (field.key.startsWith("implementer")) return setup.measured && setup.directed && !setup.fleet.autoAgents;

      return setup.measured || !field.measureOnly;
    }),
  );

  const groups = $derived([...new Set(fields.map((field) => field.group))]);
</script>

<section class={["grid min-w-0 grid-cols-1 gap-3 border-t border-divider pt-4", className]}>
  <h2 class="font-medium">Advanced options</h2>
  <Field label="Research strategy" description={hints[setup.strategy]}>
    <Select name="strategy" options={strategies} bind:value={setup.strategy} />
  </Field>
  <Checkbox
    name="autoAgents"
    label="Choose agents automatically"
    description={setup.measured
      ? "Keep your researcher and let Canopy choose a separate implementer during validation."
      : "Keep your researcher and let Canopy choose the reviewer during validation."}
    bind:checked={setup.fleet.autoAgents}
  />
  {#if setup.measured && !setup.fleet.autoAgents}
    <Checkbox
      name="directed"
      label="Use a separate implementer"
      description="An agent in another thread turns each hypothesis into a proposal for the evaluator."
      bind:checked={setup.directed}
    />
  {/if}
  <div class="grid min-w-0 grid-cols-1 divide-y divide-divider">
    {#each groups as group (group)}
      {@const items = fields.filter((field) => field.group === group)}
      <Disclosure summaryClass="py-2 font-medium hover:bg-hover">
        {#snippet summary()}
          {group}
          {#if items.some((field) => setup.advanced[field.key]?.trim())}
            <span class="font-normal text-muted"> · Configured</span>
          {/if}
        {/snippet}
        <div class="grid min-w-0 grid-cols-1 items-start gap-3 pt-1 pb-4 @lg:grid-cols-2">
          {#each items as item (item.key)}
            <Field
              label={item.label}
              description={item.hint}
              class={["min-w-0 wrap-anywhere", (item.multiline || items.length === 1) && "col-span-full"]}
            >
              {#if item.multiline}
                <Textarea name={item.key} rows={3} bind:value={setup.advanced[item.key]} />
              {:else}
                <Input name={item.key} spellcheck={false} bind:value={setup.advanced[item.key]} />
              {/if}
            </Field>
          {/each}
        </div>
      </Disclosure>
    {/each}
  </div>
</section>
