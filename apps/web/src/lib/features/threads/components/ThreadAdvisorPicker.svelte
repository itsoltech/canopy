<script lang="ts">
  import { ItemStatus, type AdvisorConfig, type ui } from "@canopy/contracts";
  import { advisorReviewOutcome } from "@canopy/ui/advisor";
  import AdvisorPicker from "#lib/features/models/AdvisorPicker.svelte";
  import { advisorName, advisorOptionOf, advisorOptions, sameAdvisor } from "#lib/features/models/advisor.ts";
  import { modelOptions } from "#lib/features/models/catalog.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { HttpError } from "#lib/shared/http.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { updateThread } from "../api.ts";
  import type { TimelineEntry } from "../thread-types.ts";
  import { useTurnFollowUps } from "../turn-follow-ups.svelte.ts";

  let {
    thread,
    worker,
    consultation,
    onconsultation,
    disabled,
    saving = $bindable(false),
  }: {
    thread: ui.Thread;
    worker: ui.Worker | undefined;
    consultation?: TimelineEntry | undefined;
    onconsultation?: ((id: string) => void) | undefined;
    disabled: boolean;
    saving?: boolean;
  } = $props();

  const overview = useOverview();
  const catalogs = useModelCatalog();

  const options = $derived(
    modelOptions({ worker, catalog: catalogs.of(thread.workerId), threads: overview.threads.values() }),
  );

  let open = $state(false);
  let error = $state("");
  let pending = $state.raw<AdvisorConfig>();

  // Unrelated thread updates can arrive before the stream reports the saved advisor.
  let confirmed = $state.raw<{
    threadId: string;
    previous: AdvisorConfig | undefined;
    advisor: AdvisorConfig | undefined;
  }>();

  const awaitingStream = $derived(
    confirmed?.threadId === thread.id && sameAdvisor(confirmed.previous, thread.advisor) ? confirmed : undefined,
  );

  const value = $derived(pending ?? (awaitingStream ? awaitingStream.advisor : thread.advisor));
  const followUps = useTurnFollowUps();

  $effect(() =>
    followUps?.connectAdvisor(() => {
      if (disabled || saving) return;
      const eligible = advisorOptions(options);

      if (!eligible.length) return;
      const selected = advisorOptionOf(value, eligible, worker);

      return selected && eligible.some((model) => model.key === selected.key) ? "ready" : () => (open = true);
    }),
  );

  $effect(() => {
    if (confirmed && !awaitingStream) confirmed = undefined;
  });

  async function save(advisor: AdvisorConfig | undefined) {
    if (!advisor || disabled || saving || sameAdvisor(advisor, value)) return;
    const source = thread;
    saving = true;
    pending = advisor;
    error = "";

    try {
      const updated = await updateThread(source.id, { advisor });

      if (!updated) throw new Error("Missing thread");
      confirmed = { threadId: source.id, previous: source.advisor, advisor: updated.advisor };
    } catch (cause) {
      error =
        cause instanceof HttpError && cause.status === 400 ? cause.message : "Could not save the advisor. Try again.";
    } finally {
      pending = undefined;
      saving = false;
    }
  }

  const last = $derived(consultation?.item);
  const result = $derived(last?.content.case === "advisorConsultation" ? last.content.value : undefined);

  const status = $derived.by(() => {
    if (!result) return;

    if (last?.status === ItemStatus.IN_PROGRESS) return "Consultation in progress";

    if (last?.status === ItemStatus.INTERRUPTED) return "Last consultation stopped";

    if (last?.status === ItemStatus.FAILED || result.error) return "Last consultation failed";

    if (last?.status === ItemStatus.COMPLETED) {
      const outcome = advisorReviewOutcome(result);

      return outcome ? `Last consultation · ${outcome}` : "Last consultation completed";
    }

    return "Last consultation status unavailable";
  });
</script>

<AdvisorPicker
  bind:open
  variant="pill"
  adaptive
  {options}
  {value}
  workerId={thread.workerId}
  {worker}
  readonly={disabled || saving}
  onchange={save}
>
  {#snippet details()}
    <p class="text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">
      {disabled ? "Advisor settings are unavailable right now." : "Changes apply to future turns."}
    </p>
    {#if consultation && result}
      <div class="flex min-w-0 items-center justify-between gap-2 border-t border-zinc-950/5 pt-2 dark:border-white/8">
        <div class="min-w-0 text-sm/5 text-zinc-700 sm:text-xs/4 dark:text-zinc-300" role="status">
          {status}
          {#if result.advisor}<TruncatedText
              text={advisorName(result.advisor)}
              class="text-zinc-500 dark:text-zinc-400"
            />{/if}
        </div>
        <Button
          size="sm"
          variant="ghost"
          onclick={() => {
            open = false;
            onconsultation?.(consultation.id);
          }}>View consultation</Button
        >
      </div>
    {/if}
  {/snippet}
  {#snippet feedback()}
    {#if saving || error}
      <div
        class="max-h-20 shrink-0 overflow-y-auto border-t border-zinc-950/5 px-3 py-1.5 text-sm/5 sm:text-xs/4 dark:border-white/8"
      >
        {#if error}
          <p class="text-rose-700 dark:text-rose-400" role="alert">{error}</p>
        {:else}
          <p class="text-zinc-500 dark:text-zinc-400" role="status">Saving advisor…</p>
        {/if}
      </div>
    {/if}
  {/snippet}
</AdvisorPicker>
