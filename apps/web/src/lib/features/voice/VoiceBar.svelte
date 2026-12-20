<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
  import { animateVoice, type Speaker } from "./voice-wave.ts";
  import type { VoiceSession } from "./voice-session.svelte.ts";

  let {
    session,
    standalone = false,
    class: className,
  }: {
    session: VoiceSession;
    standalone?: boolean;
    class?: ClassValue;
  } = $props();

  let canvas = $state<HTMLCanvasElement>();
  let aura = $state<HTMLDivElement>();
  let speaker = $state<Speaker>("quiet");
  let elapsed = $state(0);
  const live = $derived(session.state === "live");
  const ending = $derived(session.state === "ending");
  const connected = $derived(live || ending);
  const seconds = $derived(String(elapsed % 60).padStart(2, "0"));
  const minutes = $derived(String(Math.floor(elapsed / 60)).padStart(2, "0"));

  const status = $derived.by(() => {
    if (ending) return "Ending…";

    if (session.state === "permission") return "Waiting for microphone access…";

    if (!live) return session.bot ? "Connecting… Your mic stays muted until the call starts." : "Connecting…";

    if (speaker === "reply") return "Codex";

    if (speaker === "both") return "Both";

    if (session.muted) return "Mic muted";

    return speaker === "mic" ? "You" : "Listening";
  });

  $effect(() => {
    if (!live) return;
    const start = session.connectedAt;
    const update = () => (elapsed = Math.floor((performance.now() - start) / 1000));
    update();
    const timer = setInterval(update, 1000);

    return () => clearInterval(timer);
  });

  $effect(() => {
    if (!live || !canvas || !aura || !session.meter) return;
    const stop = animateVoice(canvas, aura, session.meter, motionPreferences.reduced, (source) => (speaker = source));

    return () => {
      stop();
      speaker = "quiet";
    };
  });

  function focusEnd(node: HTMLButtonElement) {
    if (!connected) node.focus({ preventScroll: true });
  }
</script>

{#if session.showBar}
  <div
    data-feed-edge
    data-keeps-compact
    role="group"
    aria-label="Voice mode"
    data-speaker={speaker}
    data-muted={session.muted || undefined}
    class={["voice", standalone && "relative isolate rounded-2xl bg-surface", className]}
  >
    {#if session.error || session.checkTranscript}
      <div class="flex items-center gap-2 py-1.5 pr-2 pl-3 text-sm/5">
        <div class="min-w-0 flex-1 wrap-anywhere select-text">
          {#if session.error}
            <p class="text-rose-700 dark:text-rose-300" role="alert">{session.error}</p>
          {/if}
          {#if session.checkTranscript}
            <p role="status">The transcript may miss your last words. Check the chat before repeating a request.</p>
          {/if}
        </div>
        <IconButton
          icon="x-mark"
          size="sm"
          label={session.error ? "Dismiss voice error" : "Dismiss call notice"}
          onclick={() => session.close(true)}
        />
      </div>
    {:else}
      <div class="aura" aria-hidden="true" bind:this={aura}><div class="halo"></div></div>
      <div class="strip @container/voice">
        <div
          class="flex min-h-14 flex-wrap items-center justify-between gap-x-2 px-2.5 @max-[23rem]/voice:pb-2 @md/voice:gap-4 @md/voice:px-4"
        >
          {#if connected}
            <div class="flex w-20 shrink-0 items-center gap-2 @md/voice:w-24">
              <span class="indicator" aria-hidden="true"></span>
              <div class="text-(length:--type-compact)/4 font-medium">
                <div>{status}</div>
                <div class="text-(length:--type-caption)/4 text-muted tabular-nums" aria-hidden="true">
                  {minutes}:{seconds}
                </div>
              </div>
            </div>
            <div
              class="wave min-w-0 flex-1 @max-[23rem]/voice:order-first @max-[23rem]/voice:basis-full"
              aria-hidden="true"
            >
              <canvas bind:this={canvas} class={["block h-13 w-full @max-[23rem]/voice:h-10", ending && "invisible"]}
              ></canvas>
            </div>
          {:else}
            <Spinner />
            <span class="min-w-0 flex-1 text-sm/5" aria-hidden="true">{status}</span>
          {/if}
          <span class="sr-only" role="status">{live ? (session.muted ? "Mic muted" : "Mic on") : status}</span>
          <div class="flex shrink-0 gap-2 pointer-coarse:gap-3">
            {#if session.state !== "permission"}
              <Button size="sm" variant="secondary" class="w-19" disabled={ending} onclick={() => session.toggleMute()}>
                {session.muted ? "Unmute" : "Mute"}
              </Button>
            {/if}
            <Button
              size="sm"
              variant="danger"
              aria-label={connected ? (session.bot ? "End call" : "End voice mode") : "Cancel voice mode"}
              disabled={ending}
              class={session.bot ? "w-20" : "w-16"}
              onclick={() => (connected ? session.hangUp() : session.close(true))}
              {@attach focusEnd}>{connected ? (session.bot ? "End call" : "End") : "Cancel"}</Button
            >
          </div>
        </div>
        {#if connected && session.bot}
          <div class="grid px-3 pb-2 text-sm/5 text-pretty text-muted">
            <p class={["col-start-1 row-start-1", ending && "invisible"]}>
              You’re on a live call. Pause so Codex can transcribe your words.
            </p>
            {#if ending}
              <p class="col-start-1 row-start-1" role="status">Mic muted. Waiting for the transcript…</p>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  @property --voice-start {
    syntax: "<color>";
    inherits: true;
    initial-value: #00c8b3;
  }

  @property --voice-end {
    syntax: "<color>";
    inherits: true;
    initial-value: #4783ff;
  }

  .voice {
    --voice-start: #00c8b3;
    --voice-end: #4783ff;
    --voice-tint: linear-gradient(110deg, var(--voice-start), var(--voice-end));
  }

  .voice[data-speaker="reply"] {
    --voice-start: #886bff;
    --voice-end: #f062bc;
  }

  .voice[data-speaker="both"] {
    --voice-end: #c85bf8;
  }

  .voice[data-muted][data-speaker="quiet"] {
    --voice-start: #8594a7;
    --voice-end: #8594a7;
  }

  /* The nearest positioned parent is the editor surface, including its text and tools. */
  .aura {
    position: absolute;
    pointer-events: none;
    z-index: -1;
    inset: -1px;
    border-radius: calc(var(--radius-2xl, 1rem) + 1px);
    opacity: 0.55;
    background:
      radial-gradient(ellipse at 10% 0%, color-mix(in srgb, var(--voice-start) 18%, transparent), transparent 68%),
      radial-gradient(ellipse at 90% 0%, color-mix(in srgb, var(--voice-end) 16%, transparent), transparent 65%);
  }

  .halo::before,
  .aura::after {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    padding: 1.5px;
    background: var(--voice-tint);
    mask:
      linear-gradient(black, black) content-box,
      linear-gradient(black, black);
    mask-composite: exclude;
  }

  .halo {
    position: absolute;
    inset: -3px;
    border-radius: inherit;
    filter: blur(10px);
    opacity: 0.8;
  }

  .halo::before {
    padding: 8px;
  }

  .indicator {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: var(--voice-start);
    box-shadow:
      0 0 0 3px color-mix(in srgb, var(--voice-start) 16%, transparent),
      0 0 10px var(--voice-start);
  }

  .strip {
    border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent);
  }

  .wave {
    position: relative;
  }

  .wave canvas {
    filter: drop-shadow(0 0 5px color-mix(in srgb, var(--voice-start) 42%, transparent));
  }

  .wave::before {
    content: "";
    position: absolute;
    inset: 50% 0 auto;
    height: 1px;
    background: var(--voice-tint);
    opacity: 0.5;
    mask-image: linear-gradient(to right, transparent, black 20% 80%, transparent);
  }

  .strip :global(.ui-button) {
    border-radius: 999px;
  }

  :global(html[data-motion="full"]) .voice {
    transition:
      --voice-start var(--duration-fast) var(--ease-smooth-out),
      --voice-end var(--duration-fast) var(--ease-smooth-out);
  }

  :global(html[data-motion="full"]) .aura {
    transition: opacity var(--duration-quick) var(--ease-smooth-out);
  }
</style>
