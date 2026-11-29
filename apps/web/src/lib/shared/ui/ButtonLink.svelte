<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue, HTMLAnchorAttributes } from "svelte/elements";
  import { buttonClasses, defaultButtonSize, type ButtonSize, type ButtonVariant } from "./button.ts";
  import { useDensity } from "./density.ts";
  import Icon from "./Icon.svelte";
  import type { IconName } from "./icons.ts";
  import TouchTarget from "./TouchTarget.svelte";

  /** A link that looks like a button (navigation, not an action). */
  type Props = Omit<HTMLAnchorAttributes, "class" | "children"> & {
    href: string;
    variant?: ButtonVariant;
    /** Default: `md`, `sm` in an overlay (docs/ui-scale.md). */
    size?: ButtonSize;
    icon?: IconName;
    class?: ClassValue;
    children: Snippet;
  };

  let { variant = "secondary", size: explicitSize, icon, class: className, children, ...rest }: Props = $props();

  const density = useDensity();
  const size = $derived(explicitSize ?? defaultButtonSize(density));
</script>

<a
  class={[buttonClasses(variant, size, Boolean(icon)), variant !== "text" && "desktop:cursor-default", className]}
  {...rest}
>
  {#if icon}<Icon name={icon} tone={variant === "primary" || variant === "danger" ? "inherit" : "muted"} />{/if}
  {@render children()}
  {#if size === "xs"}<TouchTarget />{/if}
</a>
