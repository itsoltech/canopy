<script lang="ts">
  import { contributeCommands } from "#lib/features/commands/commands.svelte.ts";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Button from "#lib/shared/ui/Button.svelte";

  let { closeMenu }: { closeMenu: () => void } = $props();
  let open = $state(false);
  let busy = $state(false);

  export function show() {
    closeMenu();
    open = true;
  }

  contributeCommands(() => [
    {
      id: "open-decisions",
      title: "Open decisions",
      keywords: "waiting pending blocked approvals questions requests permissions",
      group: "actions",
      icon: "queue-list",
      run: show,
    },
  ]);
</script>

<Dialog bind:open title="Decisions" size="output" fullscreen bare class="[scrollbar-gutter:auto]!" dismissible={!busy}>
  {#await import("./DecisionQueue.svelte")}
    <p role="status" class="p-6">Loading decisions…</p>
  {:then module}
    <module.default bind:busy onclose={() => (open = false)} />
  {:catch}
    <div class="grid justify-items-start gap-4 p-6">
      <p role="alert">Couldn’t load decisions. Reload the page to try again.</p>
      <Button onclick={() => (open = false)}>Close</Button>
    </div>
  {/await}
</Dialog>
