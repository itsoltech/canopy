<script lang="ts">
  import { ItemStatus, type AdvisorConsultation } from "@canopy/contracts";
  import { advisorConsultationCopy, advisorReviewOutcome, consultationKind } from "@canopy/ui/advisor";
  import LongText from "#lib/shared/ui/LongText.svelte";
  import TruncatedText from "#lib/shared/ui/TruncatedText.svelte";
  import { advisorName } from "#lib/features/models/advisor.ts";
  import ItemFrame from "./ItemFrame.svelte";
  import Section from "./tools/Section.svelte";

  let { consultation, status }: { consultation: AdvisorConsultation; status: ItemStatus } = $props();

  const copy = $derived(advisorConsultationCopy(consultationKind(consultation.trigger)));
  const running = $derived(status === ItemStatus.IN_PROGRESS);
  const name = $derived(advisorName(consultation.advisor) || "the advisor");
  const failed = $derived(status === ItemStatus.FAILED || !!consultation.error);

  const outcome = $derived(status === ItemStatus.COMPLETED && !failed ? advisorReviewOutcome(consultation) : undefined);
</script>

<ItemFrame icon="chat-bubble-left-right" {status} tone={failed ? "rose" : "neutral"}>
  {#snippet title()}
    <TruncatedText class="activity-summary text-zinc-500 group-open/disclosure:text-inherit dark:text-zinc-400">
      {running ? copy.running : copy.lead}
      <span
        class="group-open/disclosure:font-medium group-open/disclosure:text-zinc-800 dark:group-open/disclosure:text-zinc-200"
        >{name}</span
      >
    </TruncatedText>
  {/snippet}
  {#snippet aside()}{#if outcome}{outcome}{/if}{/snippet}
  {#if consultation.question}
    <Section label={copy.material}><LongText text={consultation.question} markdown lines={6} /></Section>
  {/if}
  {#if consultation.advice}
    <Section label="Advice"><LongText text={consultation.advice} markdown lines={10} /></Section>
  {/if}
  {#if consultation.error}
    <p class="text-base/6 text-rose-700 sm:text-sm/5 dark:text-rose-400">{consultation.error}</p>
  {:else if !consultation.advice && !running && !outcome}
    <p class="text-sm/5 text-zinc-500 italic sm:text-xs/5 dark:text-zinc-400">No advice recorded.</p>
  {/if}
</ItemFrame>
