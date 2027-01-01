<script lang="ts">
  import { expandTemplate, flowPath, isTrigger, type FlowGraph } from "@canopy/domain/automations";
  import { inputLimit, scenarioInputs } from "@canopy/domain/automation-testing";
  import TestData from "./TestData.svelte";
  import Scenarios from "./Scenarios.svelte";
  import type { PreviewState } from "./preview-state.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import type { ClassValue } from "svelte/elements";
  import Field from "#lib/shared/ui/Field.svelte";
  import FieldError from "#lib/shared/ui/FieldError.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import { previewInputs, threadTargets } from "@canopy/domain/automation-choices";
  import { names, icons } from "@canopy/domain/automation-editor";
  import { stepSummary } from "./schedule.ts";

  let {
    flow,
    session,
    automationId,
    class: className,
  }: {
    flow: FlowGraph;
    session: PreviewState;
    automationId: string | undefined;
    class?: ClassValue;
  } = $props();

  let expanded = $state(false);
  const trigger = $derived(session.trigger);
  const inputs = $derived(previewInputs(flow, trigger));
  const others = $derived(scenarioInputs(trigger).filter((f) => !inputs.some((x) => x.value === f.value)));
  const event = $derived(session.event);
  const targets = $derived(threadTargets(trigger));
  const path = $derived(flowPath(flow, event));
</script>

<div class={["grid min-w-0 grid-cols-1 gap-4", className]}>
  <div class="grid min-w-0 grid-cols-1 gap-2">
    <div class="flex items-center justify-between gap-2">
      <h2 class="min-w-0 text-sm/5 font-medium wrap-anywhere">{session.source}{session.edited ? " · Edited" : ""}</h2>
      <IconButton label="Reset to sample data" icon="arrow-path" size="sm" onclick={() => session.reset()} />
    </div>
    <p class="text-sm/5 text-muted">Test this draft without running actions.</p>
    <TestData {session} />
    {#if automationId}
      <Scenarios {session} {flow} {automationId} />
    {:else}
      <p class="text-sm/5 text-muted">
        Save and reopen this workflow to save scenarios. Closing the editor clears test inputs.
      </p>
    {/if}
  </div>
  {#if trigger.kind === "cron"}
    <SegmentedChoice
      label="Trigger event"
      options={[
        { value: "cron", label: "Scheduled" },
        { value: "manual", label: "Manual" },
      ]}
      bind:value={session.values.event}
    />
  {/if}
  {#snippet input(field: (typeof inputs)[number])}
    <Field label={field.label}>
      {#if field.value === "description"}
        <Textarea rows={4} bind:value={session.values.description} maxlength={inputLimit(field.value)} />
      {:else}
        <Input name={field.value} bind:value={session.values[field.value]} maxlength={inputLimit(field.value)} />
      {/if}
    </Field>
  {/snippet}
  {#each inputs as field (field.value)}
    {@render input(field)}
  {/each}
  {#if others.length}
    <div>
      <Button
        size="sm"
        variant="text"
        aria-expanded={expanded}
        icon={expanded ? "chevron-down" : "chevron-right"}
        onclick={() => (expanded = !expanded)}>{expanded ? "Hide extra fields" : "Show all fields"}</Button
      >
    </div>
    {#if expanded}
      {#each others as field (field.value)}{@render input(field)}{/each}
    {/if}
  {/if}
  <h2 class="border-t border-zinc-950/10 pt-4 text-sm/5 font-medium dark:border-white/10">Preview path</h2>
  <ol class="divide-y divide-zinc-950/10 dark:divide-white/10">
    {#each path as { id, step, port } (id)}
      <li class="flex gap-2 py-3 text-sm/5">
        <Icon name={icons[step.kind]} class="mt-0.5 shrink-0" />
        <div class="grid min-w-0 gap-1 wrap-anywhere">
          <div class="font-medium">
            {names[step.kind]}{step.kind === "condition" ? (port === "yes" ? " · Yes" : " · No") : ""}
          </div>
          {#if step.kind === "create" && step.title}<p>{expandTemplate(step.title, event).trim().slice(0, 200)}</p>{/if}
          {#if step.kind === "rename" || step.kind === "message"}
            {@const threadId = step.threadId}
            {@const target = targets.find(({ value }) => value === threadId)}
            {#if target && target.value}<p>{target.label}</p>{/if}
          {/if}
          {#if step.kind === "rename"}
            {@const title = expandTemplate(step.title, event).trim()}
            {#if !title || title.length > 200 || /[\r\n\p{Cc}]/u.test(title)}
              <FieldError message="The new title needs 1 to 200 characters. Keep it on one line." />
            {:else}
              <p class="text-muted">{title}</p>
            {/if}
          {:else}
            <div class="whitespace-pre-wrap text-muted">
              {"prompt" in step ? expandTemplate(step.prompt, event) : stepSummary(step)}
            </div>
          {/if}
        </div>
      </li>
    {/each}
  </ol>
  {#if !path.some(({ step }) => !isTrigger(step) && step.kind !== "condition")}
    <p class="text-sm text-muted">This path ends without an action.</p>
  {/if}
</div>
