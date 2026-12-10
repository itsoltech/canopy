<script lang="ts">
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import SidebarToggle from "./SidebarToggle.svelte";
  import { useShell } from "./shell.ts";

  const shell = useShell();
</script>

<IconButton icon="bars-3" label="Open menu" class="lg:hidden" onclick={() => shell.openMenu()} />
<SidebarToggle />
