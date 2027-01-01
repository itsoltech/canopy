<script lang="ts">
  import { BezierEdge, type EdgeProps } from "@xyflow/svelte";
  import { getEditor } from "./canvas.svelte.ts";

  const editor = getEditor();
  let props: EdgeProps = $props();
  const active = $derived(editor.preview?.get(props.source) === props.sourceHandleId);
</script>

<BezierEdge
  {...props}
  style={editor.preview ? (active ? "stroke: var(--color-action); stroke-width: 3" : "opacity: 0.4") : props.style}
/>
