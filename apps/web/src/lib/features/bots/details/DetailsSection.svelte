<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";

  let {
    title,
    action,
    children,
    class: className,
  }: { title: string; action?: Snippet; children: Snippet; class?: ClassValue } = $props();

  const id = $props.id();
</script>

<section aria-labelledby={id} class={["grid min-w-0 gap-2 border-b border-divider py-4 last:border-b-0", className]}>
  <div class="flex items-center justify-between gap-2">
    <h3 {id} class="font-semibold">{title}</h3>
    {@render action?.()}
  </div>
  {@render children()}
</section>
