<script lang="ts">
  import { Provider } from "@canopy/contracts";
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import MenuCheckItem from "#lib/shared/ui/MenuCheckItem.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import PillButton from "#lib/shared/ui/PillButton.svelte";
  import Popover, { type PopoverTriggerProps } from "#lib/shared/ui/Popover.svelte";
  import { segmentedItem, segmentedTrack } from "#lib/shared/ui/segmented.ts";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import {
    isFullAccess,
    isPermissionModeAvailable,
    permissionDescription,
    permissionLabel,
    permissionLook,
    permissionModes,
    savedFullAutoDescription,
    type PermissionDisplayMode,
    type PermissionModeKey,
  } from "../labels.ts";
  import { defaultSandboxProfile, nativeWindowsSandboxMode } from "../sandbox-profiles.ts";
  import FullAccessConfirm from "./FullAccessConfirm.svelte";
  import PermissionModeTitle from "./PermissionModeTitle.svelte";

  /**
   * Composer pill for a thread's permission mode (new thread and side thread: the draft's pick; thread
   * composer: the next turn's mode, or the running turn for Claude with live permission updates).
   */
  let {
    value,
    provider,
    onselect,
    fullAuto,
    fullAccessDescription,
    disabled = false,
    fixed = false,
    scope,
    nextTurnMode,
    confirmFullAccess = false,
    onconfirmfullaccess,
    explanation,
    sandboxProfileName,
    sandboxProfiles,
    onmanage,
    compact = false,
    modeOnly = false,
    class: className,
  }: {
    value: PermissionDisplayMode;
    provider?: Provider | undefined;
    onselect: (mode: PermissionModeKey) => void;
    /** false hides Full auto for a selected worker without a sandbox. */
    fullAuto?: boolean | undefined;
    fullAccessDescription?: string | undefined;
    disabled?: boolean;
    /** A bound sandbox profile is managed in the thread permissions dialog. */
    fixed?: boolean;
    scope?: "message" | "now" | "next" | undefined;
    nextTurnMode?: PermissionModeKey | undefined;
    confirmFullAccess?: boolean;
    /** Let a shared composer own the confirmation across picker instances. */
    onconfirmfullaccess?: () => void;
    explanation?: string | undefined;
    sandboxProfileName?: string | undefined;
    sandboxProfiles?: Snippet;
    onmanage?: (() => void) | undefined;
    /** Show a compact set of access choices inside the composer's model panel. */
    compact?: boolean;
    /** Always show the mode name without a profile in forms that only pick a mode. */
    modeOnly?: boolean;
    class?: ClassValue;
  } = $props();

  const modes = $derived(permissionModes.filter((m) => isPermissionModeAvailable(m.value, fullAuto, provider)));

  const look = $derived(permissionLook(value));
  const tone = $derived(look.tone);
  const selected = $derived(permissionModes.find((mode) => mode.value === value));
  const savedFullAuto = $derived(provider === Provider.CLAUDE && value === "FULL_AUTO" && fullAuto === false);
  const sandboxSelected = $derived(value === "FULL_AUTO" || nextTurnMode === "FULL_AUTO");

  const modeIcons = {
    ASK: "lock-closed",
    ACCEPT_EDITS: "pencil-square",
    READ_ONLY: "eye",
    FULL_AUTO: "shield-exclamation",
    FULL_ACCESS: "shield-off",
  } as const;

  const modeName = (mode: PermissionDisplayMode) =>
    mode === "FULL_AUTO" && !modeOnly
      ? `Sandbox - ${sandboxProfileName ?? defaultSandboxProfile.label}`
      : permissionLabel(mode);

  const sandboxModeNote = $derived(
    provider === Provider.CLAUDE && fullAuto === false && !sandboxProfileName
      ? savedFullAuto
        ? savedFullAutoDescription
        : nativeWindowsSandboxMode
      : undefined,
  );

  const selection = $derived(
    nextTurnMode
      ? `Now: ${modeName(value)} · Next: ${modeName(nextTurnMode)}`
      : scope === "now"
        ? `Now: ${modeName(value)}`
        : scope === "message"
          ? `This message: ${modeName(value)}`
          : scope === "next"
            ? `Next turn: ${modeName(value)}`
            : modeName(value),
  );

  const label = $derived(`Permissions: ${selection}`);
  let confirming = $state<() => void>();
  let open = $state(false);
  let details = $state(false);

  $effect(() => {
    if (!open) details = false;
  });

  function pick(mode: PermissionModeKey) {
    if (disabled || fixed) return;

    if (isFullAccess(mode) && (mode !== value || confirmFullAccess)) {
      if (onconfirmfullaccess) onconfirmfullaccess();
      else confirming = () => onselect(mode);

      return;
    }

    onselect(mode);
  }
</script>

{#snippet trigger(props: PopoverTriggerProps)}
  <PillButton
    {...props}
    {disabled}
    class={[
      "max-w-full pl-1.5",
      compact && "bg-subtle",
      tone === "amber" &&
        "text-amber-700 hover:text-amber-800 aria-expanded:text-amber-800 dark:text-amber-400 dark:hover:text-amber-300 dark:aria-expanded:text-amber-300",
      tone === "rose" &&
        "text-rose-700 hover:text-rose-800 aria-expanded:text-rose-800 dark:text-rose-400 dark:hover:text-rose-300 dark:aria-expanded:text-rose-300",
      className,
    ]}
    aria-label={label}
    chevronClass={sandboxSelected ? "shrink-0 @max-[24rem]/context:hidden" : "shrink-0"}
    title={nextTurnMode || scope || sandboxSelected
      ? label
      : savedFullAuto
        ? savedFullAutoDescription
        : selected && tone !== "neutral"
          ? permissionDescription(selected, fullAuto, provider)
          : `Permissions: ${permissionLabel(value)}`}
  >
    <Icon name={look.icon} class={["size-3.5 shrink-0", tone !== "neutral" && look.iconClass]} />
    {#if compact || modeOnly || sandboxSelected || nextTurnMode || scope}
      <span class="min-w-0 truncate">{selection}</span>
    {:else}
      <span class="max-sm:sr-only @max-[34rem]/context:sr-only">{permissionLabel(value)}</span>
    {/if}
  </PillButton>
{/snippet}

{#if compact}
  <Popover bind:open {trigger} label="Permissions" placement="top-end" class="w-[min(20rem,calc(100vw-1rem))]">
    <div class="grid gap-2 p-3">
      <p class="text-sm/5 font-medium text-ink">Permissions</p>
      {#if !fixed}
        <div class={[segmentedTrack, "grid auto-cols-fr grid-flow-col"]} role="group" aria-label="Permission modes">
          {#each modes as mode (mode.value)}
            {@const name = permissionLabel(mode.value)}
            <button
              type="button"
              {disabled}
              aria-label={name}
              aria-pressed={mode.value === value}
              data-active={mode.value === value || undefined}
              data-autofocus={mode.value === value || undefined}
              class={[segmentedItem, "justify-center"]}
              onclick={() => pick(mode.value)}
              {@attach tooltip(name, { placement: "top" })}
              ><Icon name={modeIcons[mode.value]} class={permissionLook(mode.value).iconClass} /></button
            >
          {/each}
        </div>
      {/if}
      <div class="grid gap-0.5">
        <p class="text-sm/5 font-medium wrap-anywhere text-ink">{selection}</p>
        {#if selected && !explanation && !sandboxModeNote}
          <p class="text-sm/5 text-pretty text-muted">{permissionDescription(selected, fullAuto, provider)}</p>
        {/if}
        {#if sandboxModeNote}<p class="text-sm/5 text-pretty text-muted">{sandboxModeNote}</p>{/if}
        {#if explanation}<p class="text-sm/5 wrap-anywhere text-muted">{explanation}</p>{/if}
      </div>
      {#if fixed && onmanage}
        <Button
          size="sm"
          onclick={() => {
            open = false;
            onmanage?.();
          }}>Open thread permissions</Button
        >
      {:else if value === "FULL_AUTO" && sandboxProfiles && isPermissionModeAvailable(value, fullAuto, provider)}
        <DropdownMenu label="Sandbox profile" placement="top-end" class="w-72 max-w-[calc(100vw-1rem)]">
          {#snippet trigger(props)}<PillButton {...props} class="w-fit">Choose sandbox profile</PillButton>{/snippet}
          {@render sandboxProfiles()}
        </DropdownMenu>
      {/if}
    </div>
  </Popover>
{:else}
  <DropdownMenu bind:open {trigger} label="Permissions" placement="top-end" class="w-72 max-w-[calc(100vw-1rem)]">
    {#if sandboxModeNote}<p class="px-2 py-1.5 text-sm/5 text-muted sm:text-xs/4">{sandboxModeNote}</p>{/if}
    {#if explanation}<p class="px-2 py-1.5 text-sm/5 wrap-anywhere text-muted sm:text-xs/4">{explanation}</p>{/if}
    {#if fixed && onmanage}
      <MenuItem onselect={onmanage}>Open thread permissions</MenuItem>
    {:else if !fixed}
      {#each modes as option (option.value)}
        <MenuCheckItem
          {disabled}
          checked={option.value === value}
          keepOpen={Boolean(sandboxProfiles && option.value === "FULL_AUTO")}
          onselect={() => pick(option.value)}
        >
          <PermissionModeTitle mode={option.value} {fullAuto} {provider} />
          <span class="sr-only">. {permissionDescription(option, fullAuto, provider)}</span>
        </MenuCheckItem>
      {/each}
    {/if}
    {#if value === "FULL_AUTO" && isPermissionModeAvailable(value, fullAuto, provider)}{@render sandboxProfiles?.()}{/if}
    {#if !fixed}
      <MenuItem keepOpen onselect={() => (details = !details)}
        >{details ? "Hide permission details" : "Show permission details"}</MenuItem
      >
      {#if details}
        <dl class="grid gap-2 px-2 py-1.5 text-sm/5 text-muted sm:text-xs/4">
          {#each modes as option (option.value)}
            <div>
              <dt class="font-medium text-ink">{option.label}</dt>
              <dd>{permissionDescription(option, fullAuto, provider)}</dd>
            </div>
          {/each}
        </dl>
      {/if}
    {/if}
  </DropdownMenu>
{/if}
{#if !onconfirmfullaccess}<FullAccessConfirm
    {provider}
    bind:pending={confirming}
    description={fullAccessDescription}
  />{/if}
