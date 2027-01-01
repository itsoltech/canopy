<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import HeaderNavigation from "#lib/features/navigation/HeaderNavigation.svelte";
  import TouchTarget from "#lib/shared/ui/TouchTarget.svelte";
  import { tooltip } from "#lib/shared/ui/tooltip.ts";

  let {
    title,
    subtitle,
    compact = false,
    avatar,
    actions,
    status,
    children,
    onopen,
    actionLabel,
    disabled = false,
    describedby,
    titlebar = true,
    class: className,
  }: {
    title: string;
    subtitle?: string | undefined;
    compact?: boolean;
    avatar: Snippet;
    children?: Snippet;
    status?: Snippet;
    actions?: Snippet | undefined;
    onopen?: ((button: HTMLButtonElement) => void) | undefined;
    actionLabel?: string | undefined;
    disabled?: boolean;
    describedby?: string | undefined;
    titlebar?: boolean;
    class?: ClassValue;
  } = $props();
</script>

{#snippet identity()}
  <span class="profile-avatar pointer-events-none relative z-1 flex w-full shrink-0 justify-center empty:hidden"
    >{@render avatar()}</span
  >
  <span
    class="profile-label pointer-events-auto max-w-full shrink-0 truncate rounded-full bg-canvas/85 px-3 py-0.5 ring-1 ring-divider"
    >{title}</span
  >
{/snippet}

<header
  class={[
    "bot-profile-header @container relative isolate shrink-0 pt-[calc(env(safe-area-inset-top,0px)+--spacing(2))] pb-2",
    titlebar && "[anchor-name:--toast-header]",
    className,
  ]}
  class:compact
  data-window-drag={(titlebar && !compact) || undefined}
>
  {#each [1, 2, 4, 8, 16] as radius, index (radius)}
    <span aria-hidden="true" class="blur-layer" style:--radius={`${radius}px`} style:--start={`${index * 20}%`}></span>
  {/each}
  <!-- Electron applies inherited drag regions in DOM order. Keep the backdrop before the controls. -->
  <span aria-hidden="true" class="gradient-layer"></span>
  <div
    class="app-topbar pointer-events-none absolute inset-x-0 top-[env(safe-area-inset-top,0px)] flex h-(--app-bar-height) items-center justify-between gap-(--app-bar-gap) px-2 sm:px-(--app-bar-padding)"
    data-window-titlebar={titlebar || undefined}
  >
    <div class="pointer-events-auto relative z-10 flex items-center"><HeaderNavigation />{@render status?.()}</div>
    <div class="pointer-events-auto relative z-10 flex items-center gap-1">{@render actions?.()}</div>
  </div>
  <div
    class="profile-identity pointer-events-none relative mx-auto w-fit max-w-[min(24rem,calc(100%-2rem))] min-w-0 text-center"
  >
    <h1 class="text-base/5 font-semibold text-ink sm:text-sm/5" aria-describedby={describedby}>
      {#if onopen}
        <button
          type="button"
          class={[
            "profile-button inline-flex max-w-full min-w-0 flex-col items-center justify-start gap-1 focus-ring",
            compact ? "pointer-events-auto relative rounded-full" : "rounded-xl",
          ]}
          aria-label={actionLabel}
          {disabled}
          onclick={(event) => onopen?.(event.currentTarget)}
          {@attach tooltip(compact ? [title, subtitle].filter(Boolean).join(" · ") : undefined, {
            placement: "bottom",
          })}
        >
          {@render identity()}
          {#if compact}<TouchTarget />{/if}
        </button>
      {:else}
        <span class="inline-flex max-w-full flex-col items-center gap-1">{@render identity()}</span>
      {/if}
    </h1>
    <div class={["profile-subtitle mx-auto w-fit max-w-full", !compact && "pointer-events-auto"]} inert={compact}>
      {@render children?.()}
    </div>
  </div>
</header>

<style>
  .bot-profile-header {
    --bar-height: max(var(--app-bar-height), var(--window-titlebar-height, 0px));
  }

  /* The centered identity can overlap the title strip in narrow panes. Only its controls own a region. */
  :global(html[data-canopy-platform]) .profile-identity {
    -webkit-app-region: none;
  }

  /* The title shares the actual navigation and action tracks, including native window insets. */
  .compact {
    display: grid;
    grid-template-columns: 1fr minmax(0, max-content) 1fr;
    grid-template-rows: 0 auto auto;
    column-gap: var(--app-bar-gap);
    pointer-events: none;
  }

  .compact .app-topbar {
    display: grid;
    grid-template-columns: subgrid;
    grid-area: 1 / 1 / 2 / -1;
    position: relative;
    top: -0.5rem;
    align-self: start;
    justify-items: start;
  }

  .compact .app-topbar > :last-child {
    grid-column: 3;
    justify-self: end;
  }

  .compact .profile-identity {
    display: contents;
  }

  .compact h1 {
    grid-row: 2;
    grid-column: var(--identity-column, 2);
    display: flex;
    justify-content: center;
    min-width: 0;
    padding-top: var(--identity-offset, 0px);
  }

  /* Keep the expanded height (2.5rem avatar, 0.25rem gap, name with 0.25rem padding)
     in flow, but limit the button and focus ring to the compact pill. */
  .compact .profile-button {
    height: 2rem;
    max-width: min(24rem, 100%);
    margin-bottom: calc(1lh + 1rem);
    translate: 0 calc((var(--bar-height) - 2rem) / 2 - 0.5rem + var(--narrow-offset, 0px));
    -webkit-app-region: no-drag;
  }

  .compact .profile-avatar {
    translate: calc(-50% + 1.125rem) -0.25rem;
    scale: 0.7;
  }

  .compact .profile-label {
    padding: 0.375rem 0.75rem 0.375rem 2.25rem;
    translate: 0 -2.75rem;
  }

  .compact .profile-subtitle {
    grid-column: 1 / -1;
    max-width: min(24rem, 100% - 2rem);
    opacity: 0;
  }

  .profile-identity {
    padding-top: var(--identity-offset, 0px);
  }

  /* With both side panels open the remaining chat can be narrower than a phone. */
  @container (width < 16rem) {
    .compact > * {
      --narrow-offset: 2.5rem;
      --identity-column: 1 / -1;
    }
  }

  /* At a narrow desktop pane, let native window controls and chat actions share a separate row. */
  @container (width < 30rem) {
    :global(html:is([data-canopy-platform="win32"], [data-canopy-platform="linux"]):not([data-window-fullscreen]))
      .bot-profile-header
      > *:not(:global([data-window-side-panel="shown"] *)),
    :global(html[data-canopy-platform="darwin"] [data-sidebar="hidden"]) .bot-profile-header > * {
      --identity-offset: var(--bar-height);
      --narrow-offset: 0px;
      --identity-column: 1 / -1;
    }
  }

  .blur-layer,
  .gradient-layer {
    position: absolute;
    inset: 0 0 auto;
    height: calc(100% + 1.25rem);
    z-index: -1;
    pointer-events: none;
  }

  .compact .blur-layer,
  .compact .gradient-layer {
    height: calc(
      env(safe-area-inset-top, 0px) + var(--identity-offset, 0px) + var(--narrow-offset, 0px) + var(--bar-height) +
        0.75rem
    );
  }

  @media (prefers-reduced-motion: no-preference) {
    :global(html[data-motion="full"]) {
      .profile-button,
      .profile-avatar {
        transition:
          translate var(--duration-fast) var(--ease-smooth-out),
          scale var(--duration-fast) var(--ease-smooth-out);
      }
      .profile-label {
        transition:
          translate var(--duration-fast) var(--ease-smooth-out),
          padding-left var(--duration-fast) var(--ease-smooth-out);
      }
      .profile-subtitle {
        transition: opacity var(--duration-quick) var(--ease-smooth-out);
      }
      .blur-layer,
      .gradient-layer {
        transition: height var(--duration-fast) var(--ease-smooth-out);
      }
    }
  }

  .blur-layer {
    backdrop-filter: blur(var(--radius));
    mask-image: linear-gradient(
      to top,
      transparent var(--start),
      black calc(var(--start) + 20%) calc(var(--start) + 40%),
      transparent calc(var(--start) + 60%)
    );
  }

  .gradient-layer {
    background: linear-gradient(to bottom, color-mix(in srgb, var(--color-canvas) 64%, transparent) 72%, transparent);
  }
</style>
