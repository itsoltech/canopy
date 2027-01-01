<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { onMount } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import { gitError, poolGit } from "./git.ts";
  import GitSettings from "./GitSettings.svelte";
  import PoolError from "./PoolError.svelte";

  let {
    project,
    onchange,
    class: className,
  }: {
    project: ui.Project;
    onchange: (settings: ui.PoolGitSettings | undefined) => void;
    class?: ClassValue;
  } = $props();

  let settings = $state.raw<ui.PoolGitSettings>();
  let editing = $state(false);
  let busy = $state<"get" | "check">();
  let error = $state<ReturnType<typeof gitError>>();
  const controller = new AbortController();

  function update(next: ui.PoolGitSettings) {
    error = undefined;
    settings = next;
    onchange(next);
  }

  async function load() {
    busy = "get";
    error = undefined;
    onchange(undefined);
    const { signal } = controller;

    try {
      const current = await poolGit(project.id, { action: "get" }, signal);

      if (signal.aborted) return;
      update(current);

      if (!current.url) return;

      busy = "check";
      const checked = await poolGit(project.id, { action: "check", revision: current.revision }, signal);

      if (!signal.aborted) update(checked);
    } catch (cause) {
      if (!signal.aborted) {
        error = gitError(
          cause,
          busy === "check" ? "Could not read the branch. Check the SSH settings." : "Could not load SSH settings",
        );
      }
    } finally {
      busy = undefined;
    }
  }

  onMount(() => {
    void load();

    return () => controller.abort();
  });
</script>

<div class={["grid min-w-0 gap-2 text-base/6 wrap-anywhere sm:text-sm/6", className]}>
  {#if settings}
    <div class="grid min-w-0 gap-1 rounded-xl bg-zinc-950/4 px-3 py-2.5 dark:bg-white/5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="min-w-0 font-medium select-text">
          {settings.branch ? `Branch · ${settings.branch}` : "Project deploy key"}
        </p>
        <Button size="sm" disabled={!!busy} onclick={() => (editing = true)}>
          {settings.url ? "Edit SSH settings" : "Set up SSH"}
        </Button>
      </div>
      {#if settings.url}
        <p class="text-muted select-text">{settings.url}</p>
        {#if settings.head}
          <p in:swap role="status" class="text-sm/5">Commit <code class="select-text">{settings.head}</code></p>
        {/if}
      {:else}
        <p class="text-muted">Give the gateway read-only access to the repository with a dedicated SSH key.</p>
      {/if}
    </div>
    {#if editing}
      <GitSettings {project} {settings} onchange={update} onexited={() => (editing = false)} />
    {/if}
  {/if}
  {#if busy}
    <p role="status" class="text-muted">{busy === "get" ? "Loading SSH settings…" : "Checking read access…"}</p>
  {:else if error}
    <PoolError {...error} retry={() => void load()} />
  {/if}
  {#if settings}
    <p class="text-muted">
      The gateway makes a shallow clone without local changes or unpushed commits. Canopy doesn’t push changes
      automatically.
    </p>
  {/if}
</div>
