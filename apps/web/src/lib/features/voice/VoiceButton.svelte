<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import DisabledControlHint from "#lib/shared/ui/DisabledControlHint.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import type { VoiceSession } from "./voice-session.svelte.ts";

  let {
    session,
    disabled,
    busy = false,
    reason,
    class: className,
  }: {
    session: VoiceSession;
    disabled: boolean;
    busy?: boolean;
    reason?: string | undefined;
    class?: ClassValue;
  } = $props();

  const active = $derived(session.state !== "idle");
</script>

<DisabledControlHint
  label="Voice mode unavailable"
  reason={active ? undefined : busy ? "Wait for the current task to finish before starting voice mode." : reason}
>
  <IconButton
    icon="microphone"
    label="Start voice mode"
    disabled={disabled || active || busy || !!reason}
    class={[active && "invisible", className]}
    onclick={(event) => session.start(event.currentTarget)}
  />
</DisabledControlHint>
