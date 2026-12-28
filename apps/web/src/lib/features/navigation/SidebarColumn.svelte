<script lang="ts">
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import type { TransitionConfig } from "svelte/transition";
  import { SIDEBAR_WIDTH } from "@canopy/domain";
  import ResizeHandle from "#lib/shared/ui/ResizeHandle.svelte";
  import { duration } from "#lib/shared/ui/motion.ts";
  import { motionPreferences } from "#lib/shared/ui/motion-preferences.svelte.ts";
  import { SIDEBAR_ID, type SidebarLayout } from "./sidebar-layout.svelte.ts";

  /**
   * The desktop sidebar's column with its resize handle on the edge. The column's width is `--sidebar-extent`
   * (layout.css), which eases to 0 when collapsed (motion.css `t-sidebar`); the thread's chat column eases the
   * same value on the same timing, so both move in one frame. The panel keeps the full width on the column's
   * edge and fades; the column clips it, so it slides out under the rail and its content never re-wraps. A
   * collapsed column is inert. Hidden below lg (the drawer takes over).
   *
   * A view without a sidebar unmounts the column; it stays with the last view's content, ignoring the pointer, while
   * it eases shut. A view that brings the sidebar back opens it from 0 (motion.css `@starting-style`).
   */
  let {
    sidebar,
    children,
    class: className,
  }: { sidebar: SidebarLayout; children: Snippet; class?: ClassValue } = $props();

  // Kept for the exit only: going back to a view with the sidebar resumes this element, so it sets no state of its own.
  function close(_node: Element): TransitionConfig {
    return { duration: motionPreferences.reduced ? 0 : duration("medium") };
  }
</script>

<aside
  id={SIDEBAR_ID}
  aria-label="Sidebar"
  class={["t-sidebar relative w-(--sidebar-extent) shrink-0 overflow-clip max-lg:hidden", className]}
  style:--sidebar-width={sidebar.cssWidth}
  inert={sidebar.collapsed && !sidebar.dragging}
  out:close
>
  <div
    class="t-sidebar-panel absolute inset-y-0 right-0 border-r border-divider bg-panel"
    style:width={sidebar.cssWidth}
  >
    {@render children()}
  </div>
</aside>
<!-- Outside the column: it stays on the edge (and keeps its drag) while the column snaps shut. -->
<div
  class={[
    "t-sidebar-handle relative z-10 w-0 shrink-0 max-lg:hidden",
    sidebar.collapsed && !sidebar.dragging && "invisible",
  ]}
>
  <ResizeHandle
    label="Resize sidebar"
    controls={SIDEBAR_ID}
    value={sidebar.width}
    min={SIDEBAR_WIDTH.min}
    max={sidebar.maxWidth}
    reset={sidebar.defaultWidth}
    collapsible
    bind:dragging={sidebar.dragging}
    onresize={(size, collapsed) => sidebar.resize(size, collapsed)}
    onchange={(change) => sidebar.change(change)}
  />
</div>
