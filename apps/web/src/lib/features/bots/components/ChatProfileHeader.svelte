<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import HeaderNavigation from "#lib/features/navigation/HeaderNavigation.svelte";

  let {
    title,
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
  {@render avatar()}
  <span class="pointer-events-auto max-w-full truncate rounded-full bg-canvas/85 px-3 py-0.5 ring-1 ring-divider"
    >{title}</span
  >
{/snippet}

<header
  class={[
    "bot-profile-header @container relative isolate shrink-0 pt-[calc(env(safe-area-inset-top,0px)+--spacing(2))] pb-2",
    titlebar && "[anchor-name:--toast-header]",
    className,
  ]}
  data-window-drag={titlebar || undefined}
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
          class="inline-flex max-w-full flex-col items-center gap-1 rounded-xl focus-ring"
          aria-label={actionLabel}
          {disabled}
          onclick={(event) => onopen?.(event.currentTarget)}
        >
          {@render identity()}
        </button>
      {:else}
        <span class="inline-flex max-w-full flex-col items-center gap-1">{@render identity()}</span>
      {/if}
    </h1>
    <div class="pointer-events-auto mx-auto w-fit max-w-full">{@render children?.()}</div>
  </div>
</header>

<style>
  /* The centered identity can overlap the title strip in narrow panes. Only its controls own a region. */
  :global(html[data-canopy-platform]) .profile-identity {
    -webkit-app-region: none;
  }

  /* At a narrow desktop pane, let native window controls and chat actions share a separate row. */
  @container (width < 30rem) {
    :global(html:is([data-canopy-platform="win32"], [data-canopy-platform="linux"]):not([data-window-fullscreen]))
      .profile-identity:not(:global([data-window-side-panel="shown"] *)),
    :global(html[data-canopy-platform="darwin"] [data-sidebar="hidden"]) .profile-identity {
      padding-top: max(var(--app-bar-height), var(--window-titlebar-height));
    }
  }

  .blur-layer,
  .gradient-layer {
    position: absolute;
    inset: 0 0 -1.25rem;
    z-index: -1;
    pointer-events: none;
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
