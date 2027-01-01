<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Field from "#lib/shared/ui/Field.svelte";
  import Select from "#lib/shared/ui/Select.svelte";

  let {
    workers,
    workerId,
    onselect,
    class: className,
  }: {
    workers: ui.PoolDockerWorker[];
    workerId: string | undefined;
    onselect: (id: string) => void;
    class?: ClassValue;
  } = $props();

  const selected = $derived(workers.find((worker) => worker.id === workerId));

  const options = $derived(
    workers.map(({ id, name, online }) => ({
      value: id,
      label: name || id,
      description: name && name !== id ? id : undefined,
      status: online ? "Online" : "Offline",
      online,
    })),
  );

  const hint = $derived.by(() => {
    if (!workers.length) return "Connect a permanent worker with Docker or choose another Docker host.";

    if (workerId && !selected) return "This worker is unavailable. Choose another worker.";

    if (selected && !selected.online) return "You can save this pool while the worker is offline.";

    return "";
  });
</script>

<Field label="Worker" description={hint} class={["min-w-0", className]}>
  <Select
    name="workerId"
    aria-label="Worker"
    {options}
    placeholder={workers.length ? "Choose a worker" : "No workers available"}
    disabled={!workers.length}
    value={workerId}
    onchange={onselect}
  />
</Field>
