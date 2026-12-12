<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import DisabledControlHint from "#lib/shared/ui/DisabledControlHint.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import type { VoiceSession } from "./voice-session.svelte.ts";

  let {
    session,
    onstart,
    takeStart,
    disabled,
    busy = false,
    reason,
    class: className,
  }: {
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

  function startWhenReady(trigger: HTMLButtonElement) {
    if (!session || !takeStart || unavailable) return;

    if (takeStart()) untrack(() => session?.start(trigger));
  }
</script>

<DisabledControlHint
  label="Voice mode unavailable"
  reason={active ? undefined : busy ? "Wait for the current task to finish before starting voice mode." : reason}
>
  <IconButton
    icon="microphone"
    label="Start voice mode"
    disabled={unavailable}
    {@attach startWhenReady}
    class={[active && "invisible", className]}
    onclick={(event) => (session ? session.start(event.currentTarget) : onstart?.(event.currentTarget))}
  />
</DisabledControlHint>
