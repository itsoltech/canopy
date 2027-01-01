<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import DisabledControlHint from "#lib/shared/ui/DisabledControlHint.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import { resizeToContent, rise, stepSwap } from "#lib/shared/ui/motion.ts";
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";

  let {
    sendLabel,
    sendToAgent,
    sendBlocker,
    deliveryBlocker,
    sending,
    stopping,
    stopDisabled,
    onstop,
    oncontinue,
    progressHref,
    save,
    queue,
    split,
    primaryShortcut,
    alternateShortcut,
    class: className,
  }: {
    sendLabel: string;
    sendToAgent: boolean;
    sendBlocker: string | undefined;
    deliveryBlocker: string | undefined;
    sending: boolean;
    stopping: boolean;
    stopDisabled: boolean;
    onstop: (() => void) | undefined;
    oncontinue: (() => void) | undefined;
    progressHref: string | undefined;
    save: boolean;
    queue: boolean;
    split: { primary: "queue" | "steer"; onsteer: () => void; onqueue: () => void } | undefined;
    primaryShortcut: string | undefined;
    alternateShortcut: string | undefined;
    class?: ClassValue;
  } = $props();

  const action = $derived.by(() => {
    if (split?.primary === "steer")
      return {
        label: "Steer",
        name: "Steer into the running turn",
        hint: "Send now, into the turn the agent is working on",
        icon: "arrow-up",
      } as const;

    if (!split && onstop)
      return { name: "Stop the turn", hint: "Stop the turn", icon: "stop", onclick: onstop } as const;

    if (!split && save) return { label: "Save", name: "Save", icon: "check" } as const;

    if (split || queue)
      return {
        label: "Queue",
        name: "Queue for the next turn",
        hint: split ? "Wait and run as the next turn" : "Queue for the next turn",
        icon: "queue-list",
      } as const;

    if (oncontinue) return { label: "Continue", name: "Continue", icon: "arrow-up", onclick: oncontinue } as const;

    if (sendToAgent)
      return {
        label: "Send to agent",
        name: "Send to agent",
        hint: "Send to agent",
        icon: "arrow-up",
        guide: "draft-send",
      } as const;

    return { name: sendLabel, hint: sendLabel, icon: sendLabel === "Submit" ? "check" : "arrow-up" } as const;
  });

  const stop = $derived(action.icon === "stop");
  const progress = $derived(!split && !stop ? progressHref : undefined);
  const reason = $derived(stop ? undefined : action.label === "Continue" ? deliveryBlocker : sendBlocker);
  const busy = $derived(stop ? stopping : sending);
  const disabled = $derived(busy || (stop ? stopDisabled : Boolean(reason)));
  let menuOpen = $state(false);
  const steerFirst = $derived(split?.primary === "steer");

  $effect(() => {
    if (!split || disabled) menuOpen = false;
  });
</script>

{#if progress}
  <a
    href={progress}
    class={[
      "relative grid size-9 shrink-0 place-items-center rounded-full bg-action text-on-accent focus-ring hover:bg-action-hover sm:size-8 desktop:cursor-default",
      className,
    ]}
    aria-label="Check progress"
    {@attach tooltip("Check progress")}
  >
    <Icon name="arrow-path" tone="inherit" />
    <TouchTarget />
  </a>
{:else}
  <DisabledControlHint {reason}>
    <div
      class={[
        "flex shrink-0 items-center rounded-full [--button-height:--spacing(9)] sm:[--button-height:var(--control-chrome)]",
        stop
          ? "bg-zinc-950 text-white dark:bg-white dark:text-zinc-950"
          : split && reason
            ? "bg-zinc-950/10 text-zinc-500 dark:bg-white/10 dark:text-zinc-400"
            : disabled && !action.label
              ? "bg-zinc-950/10 text-zinc-400 dark:bg-white/10 dark:text-zinc-500"
              : "bg-action text-on-accent",
        disabled && (stop ? "opacity-50" : !split && action.label && "opacity-60"),
        className,
      ]}
    >
      <button
        type={action.onclick ? "button" : "submit"}
        class={[
          "action-button t-resize relative flex h-(--button-height) shrink-0 overflow-clip text-sm/5 font-medium focus-ring [overflow-clip-margin:--spacing(1)] sm:text-[0.8125rem]/5",
          split ? "rounded-l-full" : "rounded-full",
          !stop && "not-disabled:hover:bg-action-hover not-disabled:active:bg-action-hover",
          split && "disabled:opacity-60",
        ]}
        data-labeled={Boolean(action.label)}
        data-guide={action.guide}
        aria-label={action.name}
        {@attach action.hint ? tooltip(action.hint, { hotkey: stop ? undefined : primaryShortcut }) : undefined}
        {disabled}
        onclick={action.onclick}
        {@attach resizeToContent}
      >
        <span class="action-face flex h-full w-max shrink-0 items-center" aria-hidden="true">
          <span class="action-icon grid shrink-0 place-items-center *:col-start-1 *:row-start-1">
            {#key busy ? "spinner" : action.icon}
              <span
                class="grid place-items-center"
                in:rise={{ instant: motionPreferences.reduced }}
                out:rise={{ instant: motionPreferences.reduced }}
              >
                {#if busy}
                  <Spinner class={!action.label ? "size-3.5" : undefined} />
                {:else}
                  <Icon name={action.icon} tone="inherit" class={stop ? "size-3.5" : undefined} />
                {/if}
              </span>
            {/key}
          </span>
          <span class="relative flex items-center whitespace-nowrap" class:split-label={Boolean(split)}>
            {#key action.label}
              <span class={["label", split && "@max-[24rem]/composer:hidden"]} in:stepSwap out:stepSwap
                >{action.label ?? ""}</span
              >
            {/key}
          </span>
        </span>
        <TouchTarget />
      </button>
      <div class="delivery-menu grid shrink-0" class:delivery-menu-open={Boolean(split)} inert={!split}>
        <div class="flex min-w-0 items-center overflow-clip [overflow-clip-margin:--spacing(1)]">
          <span class="h-4 w-px shrink-0 bg-current opacity-30" aria-hidden="true"></span>
          <DropdownMenu bind:open={menuOpen} label="How to send" placement="top-end" class="w-72">
            {#snippet trigger(props)}
              <button
                type="button"
                class="relative flex h-(--button-height) shrink-0 items-center rounded-r-full pr-2.5 pl-1.5 focus-ring not-disabled:hover:bg-action-hover disabled:opacity-60 aria-expanded:bg-action-hover"
                aria-label="More ways to send"
                disabled={disabled || !split}
                {...props}
                {@attach tooltip("More ways to send")}
              >
                <Icon name="chevron-down" tone="inherit" class="size-3.5" />
                <TouchTarget />
              </button>
            {/snippet}
            <MenuItem
              icon="arrow-turn-down-right"
              shortcut={steerFirst ? primaryShortcut : alternateShortcut}
              onselect={split?.onsteer}>Steer into this turn</MenuItem
            >
            <MenuItem
              icon="queue-list"
              shortcut={steerFirst ? alternateShortcut : primaryShortcut}
              onselect={split?.onqueue}>Queue for the next turn</MenuItem
            >
          </DropdownMenu>
        </div>
      </div>
    </div>
  </DisabledControlHint>
{/if}

<style>
  .action-button {
    transition-timing-function: var(--ease-in-out);
  }

  .action-button[data-labeled="true"] {
    transition-timing-function: var(--ease-smooth-out);
  }

  .action-face {
    --radius: calc(var(--button-height) / 2);
    min-width: var(--button-height);
  }

  .action-icon {
    width: var(--icon-standard);
    margin-inline-start: calc(var(--radius) - var(--icon-standard) / 2);
  }

  .label {
    padding-inline-start: calc(1.5 * var(--spacing));
    /* A semicircle removes an average width of r × (1 − π/4) from the text end. */
    padding-inline-end: calc(2.5 * var(--spacing) + var(--radius) * (1 - pi / 4));
    text-box: trim-both cap alphabetic;
  }

  .label:empty {
    display: none;
  }

  .split-label {
    padding-inline-end: calc(2.5 * var(--spacing));
  }

  .split-label > .label {
    padding-inline-end: 0;
    text-box: initial;
  }

  /* The outgoing text overlaps the incoming text without contributing to the measured width. */
  .label[inert] {
    position: absolute;
    inset-inline-start: 0;
  }

  .delivery-menu {
    grid-template-columns: 0fr;
    opacity: 0;
  }

  .delivery-menu-open {
    grid-template-columns: 1fr;
    opacity: 1;
  }

  :global(html[data-motion="full"]) .delivery-menu {
    transition:
      grid-template-columns var(--duration-fast) var(--ease-in-out),
      opacity var(--duration-quick) var(--ease-in-out);
  }
</style>
