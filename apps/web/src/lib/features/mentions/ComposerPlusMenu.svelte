<script lang="ts">
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import MenuSeparator from "#lib/shared/ui/MenuSeparator.svelte";
  import type { TriggerChar } from "./editor.ts";
  import { kindLook } from "./kinds.ts";
  import { MentionKind } from "@canopy/contracts";

  /**
   * The composer's "+": attach files (the system picker; on phones also the camera and photos) and, for
   * discoverability, each mention trigger: choosing one types it at the caret and opens its list. The hint on the
   * right is the character that does the same while typing. `ongoal` adds "Set a goal" at the end.
   */
  let {
    onfiles,
    ontrigger,
    ongoal,
    triggers,
    roles = false,
    disabled = false,
  }: {
    onfiles?: ((files: File[]) => void) | undefined;
    ontrigger?: ((char: TriggerChar) => void) | undefined;
    ongoal?: (() => void) | undefined;
    triggers: ReadonlySet<TriggerChar>;
    /** "@" also offers project agent roles. */
    roles?: boolean;
    disabled?: boolean;
  } = $props();

  let input = $state<HTMLInputElement>();

  const entries: { char: TriggerChar; label: string; description?: string; kind: MentionKind }[] = $derived([
    { char: "/", label: "Command", kind: MentionKind.COMMAND },
    {
      char: "$",
      label: "Skill or plugin",
      kind: MentionKind.SKILL,
    },
    roles
      ? {
          char: "@",
          label: "Agent role or file",
          description: "A project role to delegate to, or a file in this thread’s workspace",
          kind: MentionKind.FILE,
        }
      : {
          char: "@",
          label: "File",
          description: "A file or directory in this thread’s workspace",
          kind: MentionKind.FILE,
        },
    { char: "#", label: "Mention", description: "Issues, pull requests and threads", kind: MentionKind.THREAD },
  ]);

  const offered = $derived(ontrigger ? entries.filter((e) => triggers.has(e.char)) : []);
</script>

{#if !ontrigger && !ongoal}
  <IconButton icon="paper-clip" label="Attach files" size="sm" {disabled} onclick={() => input?.click()} />
{:else}
  <DropdownMenu label="Add to the message" placement="top-start">
    {#snippet trigger(props)}<IconButton
        icon="plus"
        label="Add to the message"
        size="sm"
        {disabled}
        {...props}
      />{/snippet}
    {#if onfiles}
      <MenuItem icon="paper-clip" onselect={() => input?.click()}>Attach files</MenuItem>
    {/if}
    {#if onfiles && offered.length > 0}<MenuSeparator />{/if}
    {#each offered as entry (entry.char)}
      <MenuItem
        icon={kindLook({ kind: entry.kind, isDir: false, source: "" }).icon}
        shortcut={entry.char}
        description={entry.description}
        onselect={() => ontrigger?.(entry.char)}
      >
        {entry.label}
      </MenuItem>
    {/each}
    {#if ongoal}
      {#if onfiles || offered.length > 0}<MenuSeparator />{/if}
      <MenuItem icon="flag" description="The agent can keep working across turns" onselect={ongoal}>Set a goal</MenuItem
      >
    {/if}
  </DropdownMenu>
{/if}
{#if onfiles}
  <input
    bind:this={input}
    type="file"
    multiple
    class="sr-only"
    tabindex="-1"
    aria-hidden="true"
    onchange={(event) => {
      const target = event.currentTarget;
      onfiles?.([...(target.files ?? [])]);
      target.value = "";
    }}
  />
{/if}
