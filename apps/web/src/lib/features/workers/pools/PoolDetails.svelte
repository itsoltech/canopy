<script lang="ts">
  import { automaticCloud, cloudImageLabel, infrastructureName } from "@canopy/domain/pool-editor";
  import type { ClassValue } from "svelte/elements";
  import type { ui } from "@canopy/contracts";
  import DockerHostSummary from "./DockerHostSummary.svelte";
  import { automaticBoat, hourlyRate } from "./pools.ts";

  let {
    pool,
    dockerHost,
    class: className,
  }: {
    pool: ui.WorkerPool;
    dockerHost: string;
    class?: ClassValue;
  } = $props();

  const infrastructure = $derived(pool.infrastructure || pool.driver);
  const driver = $derived(infrastructure === "external" ? "External" : infrastructureName(infrastructure));

  const image = $derived(automaticCloud(pool) ? cloudImageLabel : automaticBoat(pool) ? "Automatic setup" : pool.image);

  const provider = $derived(
    pool.provider === "codex" ? "Codex" : pool.provider === "claude" ? "Claude" : pool.provider,
  );

  const specs = $derived(
    [
      driver,
      pool.size,
      pool.cpus && `${pool.cpus.toLocaleString()} ${pool.cpus === 1 ? "CPU" : "CPUs"}`,
      pool.memoryMb && `${pool.memoryMb.toLocaleString()} MiB`,
      pool.ttlMinutes && `${pool.ttlMinutes.toLocaleString()} min limit`,
      hourlyRate(pool),
    ]
      .filter(Boolean)
      .join(" · "),
  );
</script>

<div class={["min-w-0 text-sm/5 wrap-anywhere text-muted", className]}>
  <DockerHostSummary label={dockerHost} />
  <p>{specs}</p>
  <p class="select-text">{[image, provider, pool.profileId].filter(Boolean).join(" · ")}</p>
  {#if pool.runSetup && !automaticBoat(pool)}<p>The worker runs the image’s setup script on the project copy.</p>{/if}
</div>
