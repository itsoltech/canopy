<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import type { IconName } from "#lib/shared/ui/icons.ts";

  /** A tracked list with no rows. Offer one next step, such as connecting an account. */
  let {
    icon,
    title,
    description,
    href,
    label,
    class: className,
  }: {
    icon?: IconName;
    title: string;
    description: string;
    href: string;
    label: string;
    class?: ClassValue;
  } = $props();
</script>

<EmptyState {icon} {title} {description} class={className}>
  {#snippet action()}<ButtonLink data-guide="list-connect-action" {href} variant="primary">{label}</ButtonLink
    >{/snippet}
</EmptyState>
