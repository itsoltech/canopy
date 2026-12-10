<script lang="ts">
  import { tick } from "svelte";
  import type { PluginInstallation } from "./state.svelte.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ChoiceCard from "#lib/shared/ui/ChoiceCard.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Fieldset from "#lib/shared/ui/Fieldset.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import { pageIn } from "#lib/shared/ui/motion.ts";
  import PluginReviewSummary from "./PluginReviewSummary.svelte";
  import PluginZipPicker from "./PluginZipPicker.svelte";

  type Source = "file" | "repository";

  /**
   * Add a plugin in three steps: choose a source, give the ZIP or the repository URL, then review and activate.
   * The page loads the package; once `review` is set the dialog shows the review step.
   */
  let {
    open = $bindable(false),
    error = $bindable(""),
    review,
    repository,
    loading,
    disabled,
    switching,
    stale,
    safeMode,
    busy,
    message,
    onfile,
    onrepository,
    onactivate,
    onback,
    onexited,
  }: {
    open?: boolean;
    error?: string;
    review: PluginInstallation | undefined;
    repository: PluginInstallation["repository"];
    loading: Source | undefined;
    disabled: boolean;
    switching: boolean;
    stale: boolean;
    safeMode: boolean;
    busy: boolean;
    message: string;
    onfile: (file: File) => void;
    onrepository: (url: string) => void;
    onactivate: () => void;
    onback: () => void;
    onexited: () => void;
  } = $props();

  const sources: { value: Source; title: string; description?: string }[] = [
    { value: "file", title: "ZIP file" },
    {
      value: "repository",
      title: "Git repository",
      description: "The default branch of a public GitHub or GitLab.com repository.",
    },
  ];

  const formId = $props.id();
  let source = $state<Source>();
  let step = $state<0 | 1>(0);
  let direction = $state(1);
  let file = $state<File>();
  let url = $state("");
  let body = $state<HTMLDivElement>();

  const stage = $derived(review ? 2 : step);
  const working = $derived(Boolean(loading) || busy);
  const activatable = $derived(Boolean(review?.package && !review.enabled && !safeMode));
  const ready = $derived(source === "file" ? Boolean(file) : url.trim().length > 0);

  $effect(() => {
    const current = stage;

    if (!open) return;

    void tick().then(() => {
      if (current !== stage) return;

      const field = body?.querySelector<HTMLElement>(
        "input:not([type=file]):not([disabled]), [data-step-focus]:not([disabled])",
      );

      (field ?? body)?.focus({ preventScroll: true });
    });
  });

  function go(next: 0 | 1) {
    direction = next > step ? 1 : -1;
    error = "";
    step = next;
  }

  function back() {
    if (stage === 2) {
      direction = -1;
      onback();
    } else if (stage === 1) go(0);
    else open = false;
  }

  function submit() {
    if (working || disabled) return;

    if (stage === 0) {
      if (source) go(1);
    } else if (stage === 1) {
      error = "";

      if (source === "file" && file) onfile(file);
      else if (source === "repository" && url.trim()) onrepository(url.trim());
    } else if (activatable && !stale) onactivate();
  }

  function reset() {
    source = undefined;
    step = 0;
    direction = 1;
    file = undefined;
    url = "";
    error = "";
    onexited();
  }
</script>

<Dialog
  bind:open
  title="Add plugin"
  description="Step {stage + 1} of 3"
  size="lg"
  stickyHeader
  dismissible={!working}
  onexited={reset}
>
  <form
    id={formId}
    novalidate
    onsubmit={(event) => {
      event.preventDefault();
      submit();
    }}
  >
    <div bind:this={body} tabindex="-1" class="grid min-w-0 outline-none">
      {#key stage}
        <div class="grid min-w-0 content-start gap-4" in:pageIn={{ from: direction }}>
          {#if stage === 0}
            <Fieldset legend="Plugin source">
              <div class="grid gap-2 sm:grid-cols-2">
                {#each sources as option (option.value)}
                  <ChoiceCard
                    name="{formId}-source"
                    checked={source === option.value}
                    title={option.title}
                    description={option.description}
                    {disabled}
                    onchange={() => {
                      source = option.value;
                      error = "";
                    }}
                  />
                {/each}
              </div>
            </Fieldset>
          {:else if stage === 1 && source === "file"}
            <PluginZipPicker bind:file disabled={disabled || working} onpick={() => (error = "")} />
          {:else if stage === 1}
            <Field label="Repository URL">
              <Input
                name="repository"
                type="url"
                inputmode="url"
                placeholder="https://github.com/owner/repository"
                autocapitalize="off"
                autocomplete="off"
                spellcheck={false}
                disabled={disabled || working}
                bind:value={url}
                oninput={() => (error = "")}
              />
            </Field>
          {:else}
            <PluginReviewSummary item={review} {repository} {switching} {stale} {safeMode} {message} />
          {/if}
          {#if error && stage < 2}<Alert tone="error">{error}</Alert>{/if}
        </div>
      {/key}
    </div>
    <span role="status" class="sr-only">
      {loading === "repository" ? "Fetching the plugin from the repository…" : loading ? "Reading the ZIP…" : ""}
    </span>
  </form>

  {#snippet footer()}
    <div class="flex flex-wrap items-center justify-between gap-2">
      <Button disabled={working} onclick={back}>{stage === 0 ? "Cancel" : "Back"}</Button>
      {#if stage === 0}
        <Button type="submit" form={formId} variant="primary" disabled={disabled || !source}>Continue</Button>
      {:else if stage === 1}
        <Button type="submit" form={formId} variant="primary" loading={Boolean(loading)} disabled={disabled || !ready}>
          Review plugin
        </Button>
      {:else if activatable}
        <Button type="submit" form={formId} variant="primary" loading={busy} disabled={stale}>Activate plugin</Button>
      {:else}
        <Button onclick={() => (open = false)}>Close</Button>
      {/if}
    </div>
  {/snippet}
</Dialog>
