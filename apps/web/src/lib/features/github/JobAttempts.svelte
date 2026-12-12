<script lang="ts">
  import { github } from "@canopy/contracts";
  import { JobAttempts, attemptView } from "@canopy/client-state/job-attempts";
  import { Code, ConnectError } from "@connectrpc/connect";
  import { HttpError } from "#lib/shared/http.ts";
  import type { ClassValue } from "svelte/elements";
  import { untrack } from "svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Select from "#lib/shared/ui/Select.svelte";
  import JobAttempt from "./JobAttempt.svelte";
  import { page } from "./api.ts";

  let {
    snapshot,
    check,
    onclose,
    class: className,
  }: {
    onclose: () => void;
    snapshot: github.PullRequestSnapshot;
    check: github.PullRequestCheck;
    class?: ClassValue;
  } = $props();

  function failure(cause: unknown): never {
    if (cause instanceof HttpError) {
      if (cause.status === 403) throw new ConnectError("", Code.PermissionDenied);

      if (cause.status === 429) throw new ConnectError("", Code.ResourceExhausted);

      if ([404, 409].includes(cause.status)) throw new ConnectError("", Code.FailedPrecondition);
    }

    throw cause;
  }

  const history = untrack(
    () =>
      new JobAttempts(
        {
          list: (r) => page("jobs", github.PullRequestJobsPageSchema, r).catch(failure),
          error: (r) => page("log", github.PullRequestJobLogPageSchema, r).catch(failure),
        },
        snapshot.summary?.ref?.id ?? "",
        snapshot.summary?.headSha ?? "",
        check.runId,
        check.name,
      ),
  );

  let open = $state(true);
  let ui = $state.raw(history.read());
  const view = $derived(attemptView(ui));

  $effect(() => {
    const off = history.subscribe(() => (ui = history.read()));
    void history.load();

    return off;
  });
</script>

<Dialog bind:open onexited={onclose} title="Job attempts" size="lg" stickyHeader class={className}>
  <div class="grid min-w-0 gap-4 text-base/6 sm:text-sm/6">
    <div class="flex min-w-0 items-start justify-between gap-3">
      <h3 class="min-w-0 font-medium wrap-anywhere">{ui.name}</h3>
      <p class="shrink-0 font-mono text-zinc-500 dark:text-zinc-400" title={history.headSha}>
        {history.headSha.slice(0, 7)}
      </p>
    </div>
    {#if ui.problem}
      <p role="alert">{ui.problem}</p>
      <Button class="justify-self-start" onclick={() => void history.load(true)}>Retry</Button>
    {:else if ui.busy && !ui.jobs.length}
      <p role="status">Loading attempts…</p>
    {:else}
      {#if view.names.length && (ui.name !== check.name || !view.visible.length)}
        <Field label="Job">
          <Select
            options={view.names}
            value={ui.name}
            placeholder="Choose a job"
            onchange={(name) => history.selectJob(name)}
          />
        </Field>
      {/if}
      {#if view.notice}<p role="status" class="text-pretty text-zinc-600 dark:text-zinc-400">{view.notice}</p>{/if}
      {#if ui.cursor}
        <Button class="justify-self-start" loading={ui.busy} onclick={() => void history.load()}>Load more jobs</Button>
      {/if}
      <div
        class={[
          "grid min-w-0 gap-5",
          view.visible.length === 2 && !view.ambiguous && !ui.partial && !ui.cursor && "sm:grid-cols-2",
        ]}
      >
        {#each view.visible as job, index (view.choose ? index : job.id)}
          <div class="grid min-w-0 content-start gap-3 border-t border-divider pt-3">
            {#if view.choose}
              <Field label={index ? "With" : "Compare"}>
                <Select
                  value={job.id}
                  options={view.options(index)}
                  onchange={(id) => history.selectAttempt(index, id)}
                />
              </Field>
            {:else}
              <h4 class="font-medium">Attempt {job.attempt}</h4>
            {/if}
            <JobAttempt
              {job}
              evidence={ui.evidence.get(job.id)}
              ambiguous={view.ambiguous}
              showError={() => void history.showError(job)}
            />
          </div>
        {/each}
      </div>
    {/if}
  </div>
</Dialog>
