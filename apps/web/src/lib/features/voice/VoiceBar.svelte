<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
  import type { VoiceSession } from "./voice-session.svelte.ts";

  let {
    session,
    class: className,
  }: {
    session: VoiceSession;
    class?: ClassValue;
  } = $props();

  const live = $derived(session.state === "live");

  const status = $derived(
    session.state === "permission"
      ? "Waiting for microphone access…"
      : !live
        ? "Connecting…"
        : session.muted
          ? "Mic muted"
          : "Mic on",
  );

  function focusEnd(node: HTMLButtonElement) {
    node.focus({ preventScroll: true });
  }
</script>

{#if session.error || session.state !== "idle"}
  <div
    data-feed-edge
    data-keeps-compact
    role="group"
    aria-label="Voice mode"
    class={[
      "flex min-w-0 items-center gap-2 rounded-2xl bg-surface py-1.5 pr-2 pl-3 text-sm/5 shadow-sm ring-1 ring-zinc-950/10 sm:text-(length:--type-compact)/5 dark:shadow-none dark:ring-white/10",
      className,
    ]}
    in:rise={{ instant: motionPreferences.reduced }}
  >
    {#if session.error}
      <p class="min-w-0 flex-1 wrap-anywhere text-rose-700 select-text dark:text-rose-300" role="alert">
        {session.error}
      </p>
      <IconButton icon="x-mark" size="sm" label="Dismiss voice error" onclick={() => session.close(true)} />
    {:else}
      <div class="flex min-w-0 flex-1 items-center gap-2" role="status" aria-atomic="true">
        {#if live}
          <Icon name="microphone" class={session.muted ? undefined : "text-emerald-700 dark:text-emerald-400"} />
        {:else}
          <Spinner />
        {/if}
        <span class="min-w-0 font-medium wrap-anywhere">{status}</span>
      </div>
      {#if session.state !== "permission"}
        <Button size="sm" variant="ghost" class="min-w-20 sm:min-w-18" onclick={() => session.toggleMute()}>
          {session.muted ? "Unmute" : "Mute"}
        </Button>
      {/if}
      <Button
        size="sm"
        variant="danger"
        aria-label={live ? "End voice mode" : "Cancel voice mode"}
        class="min-w-18 sm:min-w-16"
        onclick={() => session.close(true)}
        {@attach focusEnd}>{live ? "End" : "Cancel"}</Button
      >
    {/if}
  </div>
{/if}
