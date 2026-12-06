<script lang="ts">
  import type { BlobRef } from "@canopy/contracts";
  import FileAvailability from "#lib/features/attachments/FileAvailability.svelte";
  import { useThreadDirectory } from "#lib/features/threads/thread-directory.ts";
  import { formatBytes } from "#lib/shared/format.ts";
  import Badge from "#lib/shared/ui/Badge.svelte";
  import { languageOfPath } from "#lib/shared/ui/code/languages.ts";
  import type { Tone } from "#lib/shared/ui/tone.ts";
  import Diff from "../Diff.svelte";
  import DiffCounts from "./DiffCounts.svelte";
  import { diffCounts } from "@canopy/domain/tools";
  import { devicePreferences as device } from "#lib/features/settings/device-preferences.svelte.ts";
  import IconButton from "#lib/shared/ui/IconButton.svelte";

  let expanded = $state<boolean>();
  const shown = $derived(expanded ?? device.values.diffFileState === "expanded");

  /** One changed file: what happened to it, its path, lines added and removed, and its diff (highlighted by file type). */
  let {
    path,
    kind,
    movePath = "",
    diff,
    diffBlob,
  }: { path: string; kind: string; movePath?: string; diff: string; diffBlob?: BlobRef | undefined } = $props();

  interface KindLook {
    label: string;
    tone: Tone;
  }

  const CHANGED: KindLook = { label: "Changed", tone: "neutral" };

  const kinds = new Map<string, KindLook>([
    ["add", { label: "Added", tone: "emerald" }],
    ["update", { label: "Edited", tone: "sky" }],
    ["delete", { label: "Deleted", tone: "rose" }],
    ["move", { label: "Moved", tone: "violet" }],
  ]);

  const look = $derived(kinds.get(kind) ?? CHANGED);
  const counts = $derived(diffCounts([{ diff }]));
  const directory = useThreadDirectory();
</script>

<div class="grid gap-1.5">
  <div class="flex min-w-0 items-center gap-2 text-sm/5">
    <IconButton
      size="sm"
      icon={shown ? "chevron-down" : "chevron-right"}
      aria-expanded={shown}
      label={`${shown ? "Collapse" : "Expand"} ${path}`}
      onclick={() => (expanded = !shown)}
    />
    <Badge tone={look.tone}>{look.label}</Badge>
    <code class="truncate font-mono text-xs text-zinc-950 dark:text-white" title={path}
      >{path}{movePath ? ` → ${movePath}` : ""}</code
    >
    {#if diff}
      <DiffCounts {...counts} />
    {/if}
  </div>
  {#if diff && shown}
    <Diff
      data-quote-kind="diff"
      {diff}
      label="Diff of {path}"
      lang={languageOfPath(movePath || path)}
      toolbar={false}
    />
  {:else if diffBlob && shown}
    <FileAvailability entityId={directory.currentId} name="Diff ({formatBytes(diffBlob.sizeBytes)})">
      <p class="text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
        The gateway has the diff ({formatBytes(diffBlob.sizeBytes)}). Canopy cannot display it here.
      </p>
    </FileAvailability>
  {/if}
</div>
