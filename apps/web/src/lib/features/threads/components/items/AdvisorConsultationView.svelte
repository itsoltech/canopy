<script lang="ts">
  import { ItemStatus, type AdvisorConsultation } from "@canopy/contracts";
  import { advisorConsultationCopy } from "@canopy/ui/advisor";
  import LongText from "#lib/shared/ui/LongText.svelte";
  import { advisorName, consultationKind } from "#lib/features/models/advisor.ts";
  import ItemFrame from "./ItemFrame.svelte";
  import Section from "./tools/Section.svelte";

  /**
   * A consultation of the thread's advisor: one the main model asked for ("Asked Claude Opus 5.5") or a review the
   * advisor ran on a ready plan or diff ("Automatic diff review · …"). Inside: what it got and its advice.
   */
  let { consultation, status }: { consultation: AdvisorConsultation; status: ItemStatus } = $props();

  const copy = $derived(advisorConsultationCopy(consultationKind(consultation.trigger)));
  const running = $derived(status === ItemStatus.IN_PROGRESS);
  const name = $derived(advisorName(consultation.advisor) || "the advisor");
  const failed = $derived(status === ItemStatus.FAILED || !!consultation.error);
</script>

<ItemFrame icon="chat-bubble-left-right" {status} tone={failed ? "rose" : "neutral"}>
  {#snippet title()}
    <span class="flex min-w-0 gap-1.5"
      ><span class="shrink-0">{running ? copy.running : copy.lead}</span><span
        class="truncate font-medium text-zinc-800 dark:text-zinc-200">{name}</span
      ></span
    >
  {/snippet}
  {#if consultation.question}
    <Section label={copy.material}><LongText text={consultation.question} markdown lines={6} /></Section>
  {/if}
  {#if consultation.advice}
    <Section label="Advice"><LongText text={consultation.advice} markdown lines={10} /></Section>
  {/if}
  {#if consultation.error}
    <p class="text-base/6 text-rose-700 sm:text-sm/5 dark:text-rose-400">{consultation.error}</p>
  {:else if !consultation.advice && !running}
    <p class="text-sm/5 text-zinc-500 italic sm:text-xs/5 dark:text-zinc-400">No advice recorded.</p>
  {/if}
</ItemFrame>
