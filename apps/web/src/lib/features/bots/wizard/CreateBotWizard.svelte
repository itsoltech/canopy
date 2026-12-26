<script lang="ts" module>
  export type { BotProviderInstance, CreateBotDraft } from "./draft.ts";
</script>

<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import BotFormDialog from "./BotFormDialog.svelte";
  import type { BotProviderInstance, CreateBotDraft, GenerateDraftMascot } from "./draft.ts";
  import type { BotStarter } from "./starters.ts";

  /** Presentational: the caller supplies availability and persists the validated draft. */
  let {
    open = $bindable(false),
    initialStarter,
    initialInstructions,
    needsWorker = false,
    instances,
    existingNames,
    oncreate,
    ongeneratemascot,
    allowReferenceImage = false,
    loading = false,
    loadError = "",
    onreload,
    class: className,
  }: {
    open?: boolean;
    initialStarter?: BotStarter | undefined;
    initialInstructions?: string | undefined;
    needsWorker?: boolean;
    instances: readonly BotProviderInstance[];
    existingNames: readonly string[];
    oncreate: (draft: CreateBotDraft) => Promise<void>;
    ongeneratemascot?: GenerateDraftMascot | undefined;
    allowReferenceImage?: boolean;
    loading?: boolean;
    loadError?: string;
    onreload?: () => void;
    class?: ClassValue;
  } = $props();
</script>

<BotFormDialog
  bind:open
  {initialStarter}
  {initialInstructions}
  {needsWorker}
  {instances}
  {existingNames}
  {oncreate}
  {ongeneratemascot}
  {allowReferenceImage}
  {loading}
  {loadError}
  {onreload}
  class={className}
/>
