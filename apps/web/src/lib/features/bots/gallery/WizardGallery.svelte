<script lang="ts">
  import { plural } from "@canopy/domain/humanize";
  import { parseGeneratedMascotShape } from "@canopy/domain/bot-mascot";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import { modelOption } from "#lib/features/models/catalog.ts";
  import BotAvatar from "../components/BotAvatar.svelte";
  import { mascotShapes } from "../mascot.ts";
  import MascotFace from "../components/MascotFace.svelte";
  import CreateBotWizard from "../wizard/CreateBotWizard.svelte";
  import EditBotAppearance from "../wizard/EditBotAppearance.svelte";
  import type { BotAppearanceDraft, BotProviderInstance, CreateBotDraft } from "../wizard/draft.ts";
  import GallerySection from "./GallerySection.svelte";
  import Segmented from "./Segmented.svelte";

  let { class: className }: { class?: ClassValue } = $props();

  const instances: readonly BotProviderInstance[] = [
    {
      id: "CODEX:codex-personal",
      models: [
        {
          ...modelOption("CODEX", "codex-personal", "Personal", "gpt-6.1-sol", undefined, "catalog"),
          name: "GPT-6.1 Sol",
          isDefault: true,
        },
        {
          ...modelOption("CODEX", "codex-personal", "Personal", "gpt-6-luna", undefined, "catalog"),
          name: "GPT-6 Luna",
          efforts: [],
          defaultEffort: undefined,
        },
      ],
    },
    {
      id: "CODEX:codex-team",
      models: [
        {
          ...modelOption("CODEX", "codex-team", "Research and product design", "gpt-6.1-sol", undefined, "catalog"),
          name: "GPT-6.1 Sol",
          accent: "#8b5cf6",
          favoriteIndex: 0,
          serviceTiers: [{ id: "fast", name: "Fast", description: "" }],
        },
      ],
    },
    {
      id: "CLAUDE:claude-team",
      models: [
        {
          ...modelOption("CLAUDE", "claude-team", "Team", "claude-opus-5-5", undefined, "catalog"),
          name: "Opus 5.5",
          isDefault: true,
        },
        modelOption("CLAUDE", "claude-team", "Team", "sonnet", undefined, "catalog"),
      ],
    },
    { id: "CODEX:codex-lab", models: [] },
  ];

  let open = $state(false);
  let editOpen = $state(false);
  let scenario = $state<"success" | "error" | "empty">("success");
  let created = $state<CreateBotDraft[]>([]);
  let appearance = $state<BotAppearanceDraft>({ name: "Orbit", shape: "spark", color: "#8b5cf6" });
  let saved = $state("No bot created yet.");
  const existingNames = $derived(["Canopy Bot", "Sync Bot", appearance.name, ...created.map((b) => b.name)]);

  const generatedShape = parseGeneratedMascotShape(
    JSON.stringify({
      body: "M 6 22 C 6 17 7 11 8 6 Q 8 5 10 6 L 15 11 Q 20 9 25 11 L 30 6 Q 32 5 32 7 C 34 15 35 21 33 26 C 30 37 10 37 7 27 Q 6 24 6 22 Z",
      eyeY: 22,
    }),
  );

  async function generate() {
    await new Promise((resolve) => setTimeout(resolve, 750));

    return generatedShape ?? "";
  }

  async function create(draft: CreateBotDraft) {
    await new Promise((resolve) => setTimeout(resolve, 900));

    if (scenario === "error") throw new Error("The provider is unavailable. Try again with the same choices.");
    created = [...created, draft];
    saved = JSON.stringify(draft, null, 2);
  }
</script>

<GallerySection
  title="Create and edit bots"
  description="Try a name, shape and color. Canopy Bot, Sync Bot and Orbit are already taken. Saves use gallery data."
  class={className}
>
  <div class="flex flex-wrap items-center gap-3">
    <Button variant="primary" onclick={() => (open = true)}>Create bot</Button>
    <Button onclick={() => (editOpen = true)}>Edit bot appearance</Button>
    <BotAvatar
      participant={{ id: "editable-orbit", name: appearance.name, kind: "bot" }}
      {appearance}
      size="lg"
      label={appearance.name}
    />
    <Segmented
      label="Wizard scenario"
      bind:value={scenario}
      options={[
        { value: "success", label: "Success" },
        { value: "error", label: "Save error" },
        { value: "empty", label: "No providers" },
      ]}
    />
  </div>
  <div class="flex flex-wrap items-center gap-2">
    {#each mascotShapes as shape (shape.id)}
      <div class="grid justify-items-center gap-1">
        <MascotFace shape={shape.id} color="#8b5cf6" label={shape.label} class="size-10" />
        <MascotFace shape={shape.id} color="#fef3c7" class="size-4" />
      </div>
    {/each}
  </div>
  <div class="grid gap-2">
    <p class="text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400" role="status">
      {plural(created.length, "bot")} created in this gallery session.
    </p>
    <pre
      class="overflow-x-auto rounded-lg bg-zinc-950/3 p-3 text-sm/6 dark:bg-white/5"
      aria-label="Last created bot draft">{saved}</pre>
    <div class="flex flex-wrap gap-2">
      {#each created as bot (bot.name)}<BotAvatar
          participant={{ id: bot.name, name: bot.name, kind: "bot" }}
          appearance={bot}
          label={bot.name}
        />{/each}
    </div>
  </div>
  <CreateBotWizard
    bind:open
    instances={scenario === "empty" ? [] : instances}
    {existingNames}
    oncreate={create}
    ongeneratemascot={generate}
    allowReferenceImage
  />
  <EditBotAppearance
    bind:open={editOpen}
    value={appearance}
    {existingNames}
    generation={{ run: generate, allowReferenceImage: true }}
    onsave={async (draft) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      appearance = draft;
    }}
  />
</GallerySection>
