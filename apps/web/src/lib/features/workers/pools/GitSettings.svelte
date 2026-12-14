<script lang="ts">
  import type { ui } from "@canopy/contracts";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import CopyButton from "#lib/shared/ui/CopyButton.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import { gitError, poolGit } from "./git.ts";
  import PoolError from "./PoolError.svelte";

  let {
    project,
    settings,
    onchange,
    onexited,
    class: className,
  }: {
    project: ui.Project;
    settings: ui.PoolGitSettings;
    onchange: (next: ui.PoolGitSettings) => void;
    onexited: () => void;
    class?: ClassValue;
  } = $props();

  type Change = "rotate" | "delete";

  type Action = Change | "generate" | "probe" | "save";

  const changes: Change[] = ["rotate", "delete"];
  const labels = { rotate: "Replace key", delete: "Delete key" };

  let open = $state(true);
  let change = $state<Change>("rotate");
  let confirming = $state(false);
  let busy = $state<Action>();
  let error = $state<ReturnType<typeof gitError>>();
  let url = $state(untrack(() => settings.url));
  let branch = $state(untrack(() => settings.branch));
  let fingerprint = $state(untrack(() => settings.fingerprint));
  let verified = $state(false);

  const trusted = $derived(
    !!settings.fingerprint && settings.url === url.trim() && settings.fingerprint === fingerprint.trim(),
  );

  const canSave = $derived(url.trim() && branch.trim() && fingerprint.trim() && (trusted || verified));

  function confirmChange(action: Change) {
    error = undefined;
    change = action;
    confirming = true;
  }

  async function submit(action: Action) {
    if (busy || (action === "save" && !canSave)) return;
    busy = action;
    error = undefined;
    const { revision } = settings;

    try {
      if (action === "probe") {
        verified = false;
        fingerprint = "";
        const result = await poolGit(project.id, { action, url: url.trim() });
        fingerprint = result.fingerprint;

        return;
      }

      const next = await poolGit(
        project.id,
        action === "save"
          ? { action, revision, url: url.trim(), branch: branch.trim(), fingerprint: fingerprint.trim() }
          : { action, revision },
      );

      onchange(next);
      confirming = false;

      if (action === "delete" || action === "save") {
        open = false;

        return;
      }

      url = next.url;
      branch = next.branch;
      fingerprint = next.fingerprint;
      verified = false;
    } catch (cause) {
      const title =
        action === "probe"
          ? "Could not get the fingerprint. Check the SSH URL."
          : action === "save"
            ? "Could not verify access. Check the key, branch and fingerprint."
            : "Could not update the key. Reopen the SSH settings and try again.";

      error = gitError(cause, title);
    } finally {
      busy = undefined;
    }
  }
</script>

<Dialog
  bind:open
  title="Project SSH settings"
  description={project.name}
  {onexited}
  dismissible={!busy}
  class={className}
  stickyHeader
>
  <fieldset disabled={!!busy} class="grid min-w-0 gap-4 text-base/6 sm:text-sm/6">
    {#if settings.publicKey}
      <div class="grid min-w-0 gap-1.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="font-medium">Public deploy key</p>
          <div class="flex flex-wrap gap-1">
            {#each changes as action (action)}
              <Button size="sm" variant="ghost" onclick={() => confirmChange(action)}>{labels[action]}</Button>
            {/each}
          </div>
        </div>
        <div class="flex items-start gap-2 rounded-lg bg-zinc-950/4 px-3 py-2 dark:bg-white/5">
          <code class="min-w-0 flex-1 text-sm/5 break-all select-text">{settings.publicKey}</code>
          <CopyButton text={settings.publicKey} label="Copy public key" />
        </div>
        <p class="text-sm/5 text-muted">
          Add this key with read-only access in your repository.
          <br />GitHub · Settings → Deploy keys
          <br />GitLab · Settings → Repository → Deploy keys
        </p>
      </div>
      <Field label="Repository SSH URL">
        <Input
          name="url"
          bind:value={url}
          placeholder="git@host:org/repo.git"
          autocomplete="off"
          spellcheck={false}
          oninput={() => {
            fingerprint = "";
            verified = false;
            error = undefined;
          }}
        />
      </Field>
      <Field label="Branch">
        <Input
          name="branch"
          bind:value={branch}
          placeholder="main"
          autocomplete="off"
          spellcheck={false}
          oninput={() => (error = undefined)}
        />
      </Field>
      <div class="grid min-w-0 gap-2">
        <Field label="Host fingerprint">
          <Textarea
            class="field-sizing-content max-h-24 font-mono"
            rows={2}
            resize={false}
            name="fingerprint"
            bind:value={fingerprint}
            placeholder="SHA256:…"
            spellcheck={false}
            autocomplete="off"
            oninput={() => {
              verified = false;
              error = undefined;
            }}
          />
        </Field>
        <div>
          <Button size="sm" loading={busy === "probe"} disabled={!url.trim()} onclick={() => void submit("probe")}
            >Get fingerprint</Button
          >
        </div>
        {#if !trusted}
          <p class="text-sm/5 text-muted">
            Compare this fingerprint with the one in your Git host’s documentation or ask your administrator.
          </p>
          {#if fingerprint.trim()}
            <Checkbox name="verified" bind:checked={verified} label="I verified this host fingerprint independently" />
          {/if}
        {/if}
      </div>
    {:else}
      <div class="grid gap-1">
        <p class="font-medium">Create a deploy key for this project</p>
        <p class="text-muted">
          The private Ed25519 key stays on the gateway. Add the public key to the repository with read-only access.
        </p>
      </div>
    {/if}
    {#if error && !confirming}<PoolError {...error} />{/if}
  </fieldset>
  {#snippet footer()}
    <DialogActions>
      <Button data-autofocus disabled={!!busy} onclick={() => (open = false)}>Close</Button>
      {#if settings.publicKey}
        <Button
          variant="primary"
          loading={busy === "save"}
          disabled={!canSave || !!busy}
          onclick={() => void submit("save")}>Check and save</Button
        >
      {:else}
        <Button variant="primary" loading={busy === "generate"} onclick={() => void submit("generate")}
          >Generate key</Button
        >
      {/if}
    </DialogActions>
  {/snippet}
</Dialog>

<Dialog bind:open={confirming} title={labels[change] + "?"} description={project.name} dismissible={!busy}>
  <p class="text-base/6 sm:text-sm/6">
    Canopy permanently deletes this project’s key and saved SSH settings. Remove the old public key from the
    repository’s deploy keys.
    {#if change === "rotate"}Add the new key before cloning again.{/if}
  </p>
  {#if error}<PoolError class="mt-3" {...error} />{/if}
  {#snippet footer()}
    <DialogActions>
      <Button
        data-autofocus
        disabled={!!busy}
        onclick={() => {
          confirming = false;
          error = undefined;
        }}>Cancel</Button
      >
      <Button variant="danger" loading={!!busy} onclick={() => void submit(change)}>{labels[change]}</Button>
    </DialogActions>
  {/snippet}
</Dialog>
