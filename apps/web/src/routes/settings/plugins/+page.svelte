<script lang="ts">
  import { pluginInstallations, type PluginInstallation } from "#lib/features/plugins/installation/state.svelte.ts";
  import { PluginImportError } from "#lib/features/plugins/installation/package.ts";
  import PluginPackageRow from "#lib/features/plugins/installation/PluginPackageRow.svelte";
  import PluginRepositoryForm from "#lib/features/plugins/installation/PluginRepositoryForm.svelte";
  import PluginReviewDialog from "#lib/features/plugins/installation/PluginReviewDialog.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import EmptyState from "#lib/shared/ui/EmptyState.svelte";
  import SettingsGroup from "#lib/shared/ui/SettingsGroup.svelte";
  import SettingsRow from "#lib/shared/ui/SettingsRow.svelte";
  import { useSettingsRoute } from "#lib/features/settings/settings-route.ts";

  interface Selection {
    digest: string;
    revision: number;
    context: number;
  }

  type Request = { kind: "file" | "repository" } | { kind: "update"; item: PluginInstallation };

  let picker: HTMLInputElement;
  let url = $state("");
  let request = $state.raw<Request>();
  let busy = $state(false);
  let message = $state("");
  let repositoryError = $state("");
  let updateFeedback = $state<{ digest: string; error?: string }>();
  let reviewOpen = $state(false);
  let removeOpen = $state(false);
  let reviewing = $state<Selection & { repository: PluginInstallation["repository"] }>();
  let removing = $state<Selection>();
  let pending = $state<string>();
  const all = $derived(pluginInstallations.all);
  const review = $derived(findSelection(reviewing));
  const removed = $derived(findSelection(removing));
  const stale = $derived(!pluginInstallations.ready || reviewing?.revision !== pluginInstallations.revision);
  const disabled = $derived(!pluginInstallations.ready || busy || Boolean(request));
  const route = useSettingsRoute();
  let reviewQuery = "";
  let lastContext: number | undefined;

  const replacing = $derived(
    Boolean(review && all.some((item) => item.enabled && item.id === review.id && item.digest !== review.digest)),
  );

  $effect(() => {
    const context = pluginInstallations.contextVersion;

    if (context === lastContext) return;
    lastContext = context;
    request = undefined;
    pending = undefined;
    busy = false;
    message = "";
    repositoryError = "";
    updateFeedback = undefined;
    url = "";
    reviewing = undefined;
    removing = undefined;
    reviewOpen = false;
    removeOpen = false;
  });

  $effect(() => {
    if (!pending || !request) return;
    const candidate = all.find((item) => item.digest === pending);

    if (!candidate && pluginInstallations.ready) return;

    if (candidate?.package && pluginInstallations.ready) {
      if (request.kind === "repository") url = "";
      selectReview(candidate);
    } else if (candidate && pluginInstallations.ready) {
      showRequestError(
        request,
        request.kind === "update"
          ? "Could not read the update. Check for updates again."
          : "Could not read the imported package. Import it again.",
      );
    }

    pending = undefined;
    request = undefined;
  });

  $effect(() => {
    const digest = route.url.searchParams.get("review");

    if (!digest) {
      reviewQuery = "";

      return;
    }

    if (!pluginInstallations.ready || busy || request || reviewOpen || removeOpen || digest === reviewQuery) return;
    reviewQuery = digest;

    const candidate = all.find((item) => item.digest === digest && item.package);

    if (candidate) selectReview(candidate);
    else message = "Could not find this plugin package. Open the proposal again.";

    void route.consumeQuery("review");
  });

  function findSelection(selection: Selection | undefined) {
    if (selection?.context === pluginInstallations.contextVersion) {
      return all.find((item) => item.digest === selection.digest);
    }

    return undefined;
  }

  function snapshot(digest: string): Selection {
    return { digest, context: pluginInstallations.contextVersion, revision: pluginInstallations.revision };
  }

  function selectReview(item: PluginInstallation) {
    message = "";
    reviewing = { ...snapshot(item.digest), repository: item.repository };
    reviewOpen = true;
  }

  function selectRemoval(digest: string) {
    message = "";
    removing = snapshot(digest);
    removeOpen = true;
  }

  function importFile(event: Event & { currentTarget: HTMLInputElement }) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";

    if (file) void prepareReview({ kind: "file" }, () => pluginInstallations.importFile(file));
  }

  function importRepository(url: string) {
    void prepareReview({ kind: "repository" }, () => pluginInstallations.importRepository(url));
  }

  function checkUpdate(item: PluginInstallation) {
    void prepareReview({ kind: "update", item }, () => pluginInstallations.checkRepositoryUpdate(item));
  }

  function showRequestError(current: Request, error: string) {
    if (current.kind === "repository") repositoryError = error;
    else if (current.kind === "update") updateFeedback = { digest: current.item.digest, error };
    else message = error;
  }

  async function prepareReview(current: Request, load: () => Promise<string | undefined>) {
    if (disabled) return;
    const context = pluginInstallations.contextVersion;
    request = current;
    message = "";

    if (current.kind === "repository") repositoryError = "";
    else if (current.kind === "update") updateFeedback = undefined;

    try {
      const digest = await load();

      if (context !== pluginInstallations.contextVersion || !pluginInstallations.ready) return;

      if (digest) pending = digest;
      else if (current.kind === "update") updateFeedback = { digest: current.item.digest };
    } catch (error) {
      if (context === pluginInstallations.contextVersion && pluginInstallations.ready) {
        const fallback = {
          file: "Could not read the selected file. Choose the plugin ZIP again.",
          repository: "Could not fetch the plugin. Check the repository URL, then try again.",
          update: "Could not check for updates. Check your connection, then try again.",
        }[current.kind];

        showRequestError(current, error instanceof PluginImportError ? error.message : fallback);
      }
    } finally {
      if (context === pluginInstallations.contextVersion && !pending) request = undefined;
    }
  }

  async function change(action: () => Promise<void>, ondone?: () => void) {
    if (disabled) return;
    const context = pluginInstallations.contextVersion;
    busy = true;
    message = "";

    try {
      await action();

      if (context === pluginInstallations.contextVersion) ondone?.();
    } catch (error) {
      if (context === pluginInstallations.contextVersion) {
        message =
          error instanceof PluginImportError
            ? error.message
            : "Could not save plugin settings. Check local storage, then try again.";
      }
    } finally {
      if (context === pluginInstallations.contextVersion) busy = false;
    }
  }

  function activate() {
    if (!reviewing || !review?.package || stale) return;
    const { package: plugin } = review;
    const { revision } = reviewing;
    void change(
      () => pluginInstallations.activate(plugin, revision),
      () => (reviewOpen = false),
    );
  }

  function remove() {
    const digest = removed?.digest;

    if (!digest) return;
    void change(
      () => pluginInstallations.remove(digest),
      () => (removeOpen = false),
    );
  }
</script>

<div class="space-y-5">
  {#if pluginInstallations.safeMode}
    <Alert title="Safe mode">
      Canopy uses its built-in interface in this tab. Disable all plugins to keep them off after a reload.
    </Alert>
  {/if}
  {#if pluginInstallations.error || (message && !reviewOpen && !removeOpen)}
    <Alert tone="error">{pluginInstallations.error || message}</Alert>
  {/if}

  <SettingsGroup
    title="Add plugins"
    description="Canopy imports from the default branch of a public GitHub or GitLab.com repository."
  >
    {#snippet actions()}
      <Button icon="arrow-down-tray" loading={request?.kind === "file"} {disabled} onclick={() => picker.click()}>
        Import ZIP
      </Button>
      <input
        type="file"
        name="archive"
        aria-label="Plugin ZIP"
        accept=".zip,application/zip"
        bind:this={picker}
        onchange={importFile}
        hidden
      />
    {/snippet}
    <PluginRepositoryForm
      bind:url
      {disabled}
      fetching={request?.kind === "repository"}
      error={repositoryError}
      onimport={importRepository}
    />
  </SettingsGroup>

  <SettingsGroup
    title="Installed packages"
    description="Plugins are stored in this Canopy profile for this gateway connection."
  >
    {#if all.length}
      {#each all as item (item.digest)}
        {@const feedback = updateFeedback?.digest === item.digest ? updateFeedback : undefined}
        <PluginPackageRow
          {item}
          {disabled}
          safeMode={pluginInstallations.safeMode}
          checking={request?.kind === "update" && request.item.digest === item.digest}
          updateStatus={feedback && !feedback.error ? "Up to date" : undefined}
          updateError={feedback?.error}
          oncheck={() => checkUpdate(item)}
          onreview={() => selectReview(item)}
          ondisable={() => void change(() => pluginInstallations.disable(item.digest))}
          onremove={() => selectRemoval(item.digest)}
        />
      {/each}
    {:else if pluginInstallations.ready}
      <EmptyState title="No plugins yet" />
    {:else if !pluginInstallations.error}
      <p role="status" class="px-4 py-3.5 text-sm/6 text-muted">Loading plugins…</p>
    {/if}
  </SettingsGroup>

  {#if all.length}
    <SettingsGroup>
      <SettingsRow title="Restore the built-in interface" description="Revokes activation for every installed package.">
        {#snippet control()}
          <Button
            disabled={disabled || !all.some((item) => item.enabled)}
            onclick={() => void change(() => pluginInstallations.disableAll())}>Disable all plugins</Button
          >
        {/snippet}
      </SettingsRow>
    </SettingsGroup>
  {/if}
</div>

<PluginReviewDialog
  item={review}
  repository={reviewing?.repository}
  bind:open={reviewOpen}
  switching={replacing}
  safeMode={pluginInstallations.safeMode}
  {busy}
  {stale}
  message={pluginInstallations.error || message}
  onactivate={activate}
  onexited={() => {
    reviewing = undefined;
    message = "";
  }}
/>

<Dialog bind:open={removeOpen} title="Remove plugin?" dismissible={!busy} onexited={() => (removing = undefined)}>
  {#if removed}
    <p class="text-base/6 wrap-anywhere sm:text-sm/6">
      This disables <bdi>{removed.package?.manifest.name ?? removed.id}</bdi> and removes its package from this profile.
    </p>
    {#if pluginInstallations.error || message}
      <Alert tone="error" class="mt-4">{pluginInstallations.error || message}</Alert>
    {/if}
  {:else}
    <p role="status" class="text-muted">This package is no longer available.</p>
  {/if}
  {#snippet footer()}
    <DialogActions>
      <Button variant="secondary" data-autofocus disabled={busy} onclick={() => (removeOpen = false)}>Cancel</Button>
      <Button variant="danger" loading={busy} disabled={!removed || !pluginInstallations.ready} onclick={remove}>
        Remove plugin
      </Button>
    </DialogActions>
  {/snippet}
</Dialog>
