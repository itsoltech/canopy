<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { formatBytes, formatLocalDateTime } from "#lib/shared/format.ts";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import type { RunSetup } from "./setup.svelte.ts";

  let {
    setup,
    class: className,
  }: {
    setup: RunSetup;
    class?: ClassValue;
  } = $props();
</script>

<div class={["grid min-w-0 grid-cols-1 gap-3", className]}>
  <Field
    label="Evaluator script"
    description={setup.branch ? "A new baseline uses the original evaluator." : "Use a path from the Git root."}
    error={setup.errors.evaluator}
  >
    <Input
      name="evaluator"
      readonly={!!setup.branch}
      maxlength={256}
      placeholder="experiments/evaluate.py"
      spellcheck={false}
      bind:value={setup.evaluator}
    />
  </Field>
  <div class="grid min-w-0 grid-cols-1 items-start gap-3 @xs:grid-cols-2">
    <Field label="Metric" error={setup.errors.metric}>
      <Input name="metric" maxlength={64} placeholder="latency_ms" spellcheck={false} bind:value={setup.metric} />
    </Field>
    <Field label="Goal">
      <Select
        name="direction"
        bind:value={setup.direction}
        options={[
          { value: "min", label: "Lower is better" },
          { value: "max", label: "Higher is better" },
        ]}
      />
    </Field>
    <Field label="Random seed" error={setup.errors.seed}>
      <Input name="seed" type="number" min={0} max={2147483647} steppers={false} bind:value={setup.seed} />
    </Field>
    <Field label="Time limit per evaluator call (s)" error={setup.errors.timeout}>
      <Input name="timeout" type="number" min={5} max={1800} bind:value={setup.timeoutSeconds} />
    </Field>
  </div>
  <Checkbox name="guard" label="Set a limit on another metric" bind:checked={setup.guard} />
  {#if setup.guard}
    <div class="grid min-w-0 grid-cols-1 items-start gap-3 @sm:grid-cols-3">
      <Field label="Required metric" error={setup.errors.guardMetric}>
        <Input
          name="guardMetric"
          maxlength={64}
          placeholder="accuracy"
          spellcheck={false}
          bind:value={setup.guardMetric}
        />
      </Field>
      <Field label="Condition">
        <Select
          name="guardDirection"
          bind:value={setup.guardDirection}
          options={[
            { value: "max", label: "At least" },
            { value: "min", label: "At most" },
          ]}
        />
      </Field>
      <Field label="Limit" error={setup.errors.guardLimit}>
        <Input name="guardLimit" type="number" steppers={false} bind:value={setup.guardLimit} />
      </Field>
    </div>
  {/if}
  {#if !setup.branch}
    <Checkbox
      name="shareCache"
      label="Reuse a cache between trials"
      description="Canopy saves one file up to 256 KiB on the gateway."
      bind:checked={
        () => setup.shareCache,
        (enabled) => {
          setup.shareCache = enabled;
          if (!enabled) setup.cacheFromRunId = "";
        }
      }
    />
  {/if}
  {#if setup.shareCache}
    <Field
      label="Starting cache"
      description="Earlier runs must use the same project, evaluator, arguments, container image and seed."
      error={setup.cacheIssue}
    >
      <Select
        name="cache"
        bind:value={setup.cacheFromRunId}
        options={[
          { value: "", label: "Start empty" },
          ...setup.caches.map((run) => ({
            value: run.id,
            label: run.config.question,
            tooltip: run.config.question,
            description: [
              formatLocalDateTime(new Date(run.createdAt)),
              run.workerName,
              run.revision.slice(0, 10),
              formatBytes(run.cacheBytes),
            ].join(" · "),
          })),
        ]}
      />
    </Field>
    {#if setup.saved}
      <p class="text-sm/5 wrap-anywhere text-muted">
        Canopy uses commit <code>{setup.saved.revision.slice(0, 10)}</code> from the earlier run. Check that you trust this
        version.
      </p>
    {/if}
  {/if}
</div>
