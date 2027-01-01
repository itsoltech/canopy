<script lang="ts">
  import { onMount } from "svelte";
  import type { MascotMatrices } from "../mascot-parts.ts";

  /** Retain the glass raster while the eyes move. The same 40-unit matrices drive
   * the SVG and these layers, including the original lid pivot and the head tilt. */
  let { uid, initial, whites, smile }: { uid: string; initial: MascotMatrices; whites: boolean; smile: boolean } =
    $props();

  let body: HTMLSpanElement;
  let lids: HTMLSpanElement;
  let eyes: HTMLSpanElement;

  function move(node: HTMLElement, [a, b, c, d, x, y]: MascotMatrices["body"]) {
    node.style.transform = `translate(${x * 2.5}%, ${y * 2.5}%) matrix(${a},${b},${c},${d},0,0)`;
  }

  export function draw(pose: MascotMatrices) {
    move(body, pose.body);
    move(lids, pose.lids);
    move(eyes, pose.gaze);
  }

  onMount(() => draw(initial));
</script>

<span class="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
  <svg class="absolute inset-0 size-full" viewBox="0 0 40 40">
    <ellipse cx="20" cy="36.2" rx="11" ry="2.4" fill="url(#{uid}-glow)" />
  </svg>
  <span bind:this={body} class="pose">
    <svg class="absolute inset-0 size-full" viewBox="0 0 40 40">
      <use href="#{uid}-glass" />
      {#if smile}<use href="#{uid}-smile" />{/if}
    </svg>
    <span bind:this={lids} class="pose">
      {#if whites}
        <svg class="absolute inset-0 size-full" viewBox="0 0 40 40"><use href="#{uid}-whites" /></svg>
      {/if}
      <span bind:this={eyes} class="pose">
        <svg class="size-full" viewBox="0 0 40 40"><use href="#{uid}-eyes" /></svg>
      </span>
    </span>
  </span>
</span>

<style>
  .pose {
    position: absolute;
    inset: 0;
    transform-origin: 0 0;
    will-change: transform;
  }
</style>
