<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import CommandBlock from "../CommandBlock.svelte";

  let { automaticBoat = false, class: className }: { automaticBoat?: boolean; class?: ClassValue } = $props();

  let open = $state(false);
  let driver = $state("docker");
  const docker = $derived(driver === "docker");

  // A static example only. Never copy installation details or credentials into the template.
  const example = $derived(
    JSON.stringify(
      [
        {
          id: `${driver}-build`,
          name: docker ? "Docker build" : "Boat build",
          driver,
          ...(docker
            ? { image: "canopy-pool:build-1", cpus: 2, memoryMb: 4096 }
            : { image: "canopy-build-1", size: "default" }),
          gatewayUrl: "https://gateway.example.com:7443",
          provider: "codex",
          profileId: "build",
          projectIds: ["de4b75af-3aa1-42b9-b924-3c7943ba0104"],
          ttlMinutes: 60,
        },
      ],
      null,
      2,
    ),
  );
</script>

<Button size="sm" class={className} onclick={() => (open = true)}>View setup guide</Button>
<Dialog
  bind:open
  title="Set up a pool with JSON"
  description="The gateway operator manages JSON templates."
  size="lg"
  stickyHeader
>
  <div class="grid min-w-0 gap-4 text-base/6 wrap-anywhere sm:text-sm/6">
    <SegmentedChoice
      label="Pool driver"
      bind:value={driver}
      options={[
        { value: "docker", label: "Docker" },
        { value: "boat", label: "Boat" },
      ]}
    />
    {#if !docker && automaticBoat}
      <p>Boat templates use saved snapshots. For automatic setup, choose “Add worker pool” in Settings → Workers.</p>
    {/if}
    <div>
      <h3 class="font-medium">Prepare the worker</h3>
      <p class="text-muted">
        {#if docker}
          Build the image locally on the gateway’s Docker engine.
        {:else}
          Save a clean Boat snapshot with the Canopy worker service disabled. Save the Boat API key in a private file on
          the gateway. Set <code class="select-text">CANOPY_BOAT_API_KEY_FILE</code> to its absolute path.
        {/if}
        Include Git, <code class="select-text">canopy-worker</code> and the agent CLI. Allow the worker to write to
        <code class="select-text">/workspace</code>. Keep credentials and project files out of the image and JSON.
      </p>
    </div>
    <div class="grid min-w-0 gap-2">
      <div>
        <h3 class="font-medium">Create the JSON file</h3>
        <p class="text-muted">
          Set up a shared API endpoint in Settings → Providers. Replace the example image, profile ID, HTTPS gateway
          address and project ID. An empty project list allows all projects. For a self-signed certificate, add its
          verified SHA-256 <code class="select-text">fingerprint</code>.
        </p>
      </div>
      <CommandBlock text={example} label="Pool template" copyLabel="Copy pool template" wrap />
    </div>
    <div>
      <h3 class="font-medium">Connect the gateway</h3>
      <p class="text-muted">
        Give only the gateway user access to the file. On Linux, use mode <code class="select-text">0600</code>. Set
        <code class="select-text">CANOPY_WORKER_POOLS</code> to its absolute path on the gateway. Restart the gateway, then
        open Edit policy to enable the pool.
      </p>
    </div>
  </div>
</Dialog>
