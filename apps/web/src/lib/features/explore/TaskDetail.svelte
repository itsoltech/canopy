<script lang="ts">
  import { goto, onNavigate } from "$app/navigation";
  import { page } from "$app/state";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import TaskDraft from "#lib/features/onboarding/TaskDraft.svelte";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import type { ExploreTask } from "./catalog.ts";
  import { exampleInput } from "./example-input.ts";
  import { useGuide } from "./Guide.svelte";
  import GuideStart from "./GuideStart.svelte";
  import { useTaskHistory } from "./task-history.svelte.ts";
  import TaskFavorite from "./TaskFavorite.svelte";

  let { task }: { task: ExploreTask } = $props();
  const settings = useSettings();
  const capabilities = useGatewayCapabilities();
  const history = useTaskHistory();
  const guide = useGuide();
  const input = $derived(exampleInput(task));
  const own = $derived(input && page.url.searchParams.get("input") === "own" ? input : undefined);
  const message = $derived(own ? `${own.instruction}\n\n` : task.message);
  const destination = $derived(task.destination);
  const path = $derived(destination?.href.split(/[?#]/)[0] ?? "");
  const available = $derived(capabilities ? capabilities.confirms(path) : true);

  function chooseInput(value: string) {
    if (!input || task.destination || Boolean(own) === (value === "own")) return;
    const url = new URL(page.url.href);

    if (value === "own") url.searchParams.set("input", "own");
    else url.searchParams.delete("input");

    if (guide.task?.id === task.id)
      guide.select(value === "own" ? { ...task, message: `${input.instruction}\n\n` } : task);
    void goto(url, { replace: true, reset: false, state: page.state });
  }

  const remember = $derived.by(() => {
    const saved = history();
    const id = task.id;
    const draft = !task.destination;

    return () => {
      if (draft && (page.url.pathname !== "/threads/new" || page.url.searchParams.get("setup") !== "1")) return;

      if (!page.error && saved.scope === capabilities?.clientPreferencesScope) saved.tried(id);
    };
  });

  // Settings opens over this page. Count the destination only after its navigation succeeds.
  let opening = false;

  onNavigate(({ to, type }) => {
    if (!opening || !destination) return;
    opening = false;

    if ((type === "link" || type === "goto") && to?.url.href === new URL(destination.href, page.url.origin).href)
      return remember;
  });
</script>

<article class="grid min-w-0 gap-4 text-base/6 wrap-anywhere sm:gap-6 sm:text-sm/6">
  <div class="flex items-start justify-between gap-3">
    <h1 class="min-w-0 text-2xl font-semibold tracking-tight text-balance">{task.title}</h1>
    <TaskFavorite {task} history={history()} />
  </div>
  {#if input}
    <SegmentedChoice
      label="Material for this task"
      options={[
        { value: "sample", label: "Sample" },
        { value: "own", label: input.label },
      ]}
      bind:value={() => (own ? "own" : "sample"), chooseInput}
      class="flex-wrap"
    />
  {/if}
  <div class="grid gap-4" aria-live="polite">
    <p class="ms-5 justify-self-end rounded-2xl bg-zinc-950/5 px-4 py-3 whitespace-pre-line dark:bg-white/5">
      {message.trimEnd()}
    </p>
    {#if !own}<div class="grid gap-1">
        <h2 class="font-medium text-muted">Sample result</h2>
        <p class="whitespace-pre-line">{task.result}</p>
      </div>{/if}
  </div>
  <section class="grid min-w-0 gap-3 border-t border-divider pt-5" aria-labelledby="needs">
    <div class="grid gap-1">
      <h2 id="needs" class="text-lg/7 font-medium">What you need</h2>
      <p class="text-muted">{own ? own.hint : task.needs}</p>
      {#if task.id === "email"}
        <p>The agent doesn’t send the email.</p>
      {/if}
    </div>
    {#if settings.tipsEnabled}<GuideStart {task} {message} />{/if}
    {#if task.destination}
      {#if !settings.loaded || available === undefined}
        <p role="status">Checking setup…</p>
      {:else if task.destination.module && !settings.moduleEnabled(task.destination.module)}
        <p>
          Turn on {task.destination.module === "bots" ? "Bots" : "Threads"} in <TextLink
            data-guide="example-setup"
            href="/settings/general#topic-modules">Settings</TextLink
          > to try this task.
        </p>
      {:else if !available}
        <p role="status">{capabilities?.unavailableMessage(path)}</p>
      {:else}
        <div>
          <ButtonLink
            data-guide="example-open"
            href={task.destination.href}
            variant="primary"
            onclick={(event) => {
              opening = !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
            }}>{task.destination.label}</ButtonLink
          >
        </div>
      {/if}
    {:else}
      <TaskDraft
        onopened={remember}
        {message}
        projectRequired={!!task.project}
        connector={task.connector}
        browser={task.tool === "browser"}
        desktop={task.tool === "desktop"}
      />
    {/if}
    {#if settings.tipsEnabled && task.tip && (!input || own)}<p class="text-muted">{task.tip}</p>{/if}
    {#if !task.destination}<div><TextLink href="/setup/privacy">Learn about privacy</TextLink></div>{/if}
  </section>
</article>
