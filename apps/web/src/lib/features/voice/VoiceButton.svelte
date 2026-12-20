<script lang="ts">
  import { codexVoice } from "@canopy/domain/codex-voices";
  import type { VoiceMode } from "./realtime-voice.ts";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { deviceChoices, devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import DisabledControlHint from "#lib/shared/ui/DisabledControlHint.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import MenuCheckItem from "#lib/shared/ui/MenuCheckItem.svelte";
  import MenuGroup from "#lib/shared/ui/MenuGroup.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import type { VoiceSession } from "./voice-session.svelte.ts";

  let {
    session,
    mode,
    onstart,
    takeStart,
    disabled,
    busy = false,
    reason,
    class: className,
  }: {
    mode: VoiceMode;
    takeStart?: () => boolean;
    disabled: boolean;
    busy?: boolean;
    reason?: string | undefined;
    class?: ClassValue;
  } & (
    | { session: VoiceSession; onstart?: never }
    | { session?: never; onstart: (trigger: HTMLButtonElement) => void }
  ) = $props();

  const active = $derived(session && session.state !== "idle");
  const unavailable = $derived(disabled || active || busy || !!reason);
  const selected = $derived(devicePreferences.values.codexVoice);

  function voiceName(voice: string) {
    return voice.charAt(0).toUpperCase() + voice.slice(1);
  }

  function start(trigger: HTMLButtonElement) {
    if (session) session.start(trigger, mode === "selectable" ? codexVoice(selected) : undefined);
    else onstart?.(trigger);
  }

  function startWhenReady(trigger: HTMLButtonElement) {
    if (!session || !takeStart || unavailable) return;

    if (takeStart()) untrack(() => start(trigger));
  }
</script>

<div class={["flex shrink-0 items-center pointer-coarse:gap-4.5", active && "invisible", className]}>
  <DisabledControlHint
    label="Voice mode unavailable"
    reason={active ? undefined : busy ? "Wait for the current task to finish before starting voice mode." : reason}
  >
    {#if session?.bot}
      <Button
        size="sm"
        variant="text"
        class="min-w-9"
        aria-label="Call bot"
        disabled={unavailable}
        {@attach tooltip("Start a live call. Canopy doesn’t send a voice note.")}
        onclick={(event) => start(event.currentTarget)}><Icon name="microphone" class="hidden sm:block" />Call</Button
      >
    {:else}
      <IconButton
        icon="microphone"
        label="Start voice mode"
        disabled={unavailable}
        {@attach startWhenReady}
        onclick={(event) => start(event.currentTarget)}
      />
    {/if}
  </DisabledControlHint>
  {#if mode === "selectable"}
    <DropdownMenu label="Codex voice" placement="top-start" sheet>
      {#snippet trigger(props)}
        <IconButton
          {...props}
          icon="chevron-down"
          size="xs"
          class="pointer-coarse:mr-1.5"
          label="Choose voice"
          aria-description={voiceName(selected)}
          disabled={active}
        />
      {/snippet}
      <MenuGroup label="Codex voice">
        {#each deviceChoices.codexVoice as voice (voice)}
          <MenuCheckItem checked={voice === selected} onselect={() => devicePreferences.set("codexVoice", voice)}>
            {voiceName(voice)}
          </MenuCheckItem>
        {/each}
      </MenuGroup>
    </DropdownMenu>
  {/if}
</div>
