<script lang="ts">
  import ScheduledTasks from "#lib/features/schedules/ScheduledTasks.svelte";
  import type { PageProps } from "./$types";

  let { data }: PageProps = $props();
</script>

<ScheduledTasks schedules={data.schedules} />
