<script lang="ts">
  import { afterNavigate, goto } from "$app/navigation";
  import { tick } from "svelte";
  import SavedTemplates from "#lib/features/threads/components/SavedTemplates.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import SearchField from "#lib/shared/ui/SearchField.svelte";
  import SegmentedChoice from "#lib/shared/ui/SegmentedChoice.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { findTask, taskGroups, taskHref, tasks, searchTasks, type ExploreTask } from "./catalog.ts";
  import { asksAboutCapabilities } from "./intent.ts";
  import { asksForMessageCheck } from "./message-check.ts";
  import PlanCheckLink from "./PlanCheckLink.svelte";
  import { useExploreSetup } from "./setup.svelte.ts";
  import { useTaskHistory } from "./task-history.svelte.ts";
  import TaskFavorite from "./TaskFavorite.svelte";

  let {
    project,
    query = $bindable(),
    onask,
  }: { project: string | undefined; query: string; onask: () => void } = $props();

  const history = useTaskHistory();
  const saved = $derived(history());
  const setup = useExploreSetup(() => saved.filter !== "all");
  const ready = $derived(saved.filter === "all" ? undefined : setup.readyDrafts(project));
  const help = $derived(project ? `/explore?help=1&project=${encodeURIComponent(project)}` : "/explore?help=1");
  const searching = $derived(Boolean(query.trim()));
  const planning = $derived(searching && asksForMessageCheck(query));
  const matches = $derived(searching ? searchTasks(query) : tasks);

  const suggestions = $derived.by(() => {
    const ids = [
      "slack-summary",
      "inbox",
      "review-pr",
      "weekly-summary",
      "browser",
      "desktop",
      "other-computer",
      "codebase",
    ];

    const available = ids.filter((id) => (id === "review-pr" ? setup.canReview(project) : ready?.has(id)));

    return available.filter((id) => !saved.favorites.includes(id) && !saved.recent.includes(id)).slice(0, 4);
  });

  function byId(ids: string[]) {
    return ids.flatMap((id) => findTask(id) ?? []);
  }

  const groups = $derived.by(() => {
    if (saved.filter === "ready")
      return [{ name: "Thread drafts", items: matches.filter((task) => ready?.has(task.id)) }];

    if (saved.filter === "you") {
      const favorites = saved.favorites;
      const recent = saved.recent.filter((id) => !favorites.includes(id));

      if (searching) {
        const ids = new Set([...favorites, ...recent, ...suggestions]);

        return [{ name: "Results", items: matches.filter((task) => ids.has(task.id)) }];
      }

      return [
        { name: "Favorites", items: byId(favorites) },
        { name: "Recently tried", items: byId(recent) },
        { name: "Based on your setup", items: byId(suggestions) },
      ];
    }

    return searching
      ? [{ name: "Results", items: matches }]
      : taskGroups.map((name) => ({ name, items: tasks.filter((task) => task.group === name) }));
  });

  const sections = $derived(groups.filter((group) => group.items.length));
  const first = $derived(sections[0]?.items[0]);

  const checking = $derived(
    (saved.filter === "ready" && setup.checkingDrafts) ||
      (saved.filter === "you" && (setup.checkingDrafts || setup.checking)),
  );

  function href(task: ExploreTask) {
    const target = ready?.get(task.id)?.project;

    return taskHref(task.id, project ?? (target?.kind === "project" ? target.id : undefined));
  }

  const id = $props.id();

  function focusFilter() {
    document.getElementById(`${id}-filters`)?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
  }

  function showAll() {
    saved.filter = "all";

    if (searching) document.getElementById(id)?.focus();
    else void tick().then(focusFilter);
  }

  function openFirst(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.isComposing || !searching) return;
    event.preventDefault();

    if (planning) document.getElementById(`${id}-plan`)?.click();
    else if (first) void goto(href(first));
    else if (!matches.length) {
      onask();
      void goto(help);
    } else if (!checking) showAll();
  }

  // Restore the actual link after Back, including a connector example whose access is still loading.
  let returning = $state("");

  afterNavigate(({ from, to, shallow }) => {
    if (!shallow && !to?.url.hash && from?.url.pathname === "/explore")
      returning = from.url.searchParams.get("task") ?? "";
  });

  $effect(() => {
    if (!returning) return;
    const match = sections.some((group) => group.items.some((task) => task.id === returning));

    if (!match && checking) return;

    if (match && document.activeElement === document.body) document.getElementById(`${id}-${returning}`)?.focus();

    returning = "";
  });

  async function restoreFocus(task?: ExploreTask) {
    if (saved.filter !== "you") return;
    await tick();

    if (document.activeElement !== document.body) return;
    const star = task && document.getElementById(`${id}-favorite-${task.id}`);

    if (star) star.focus();
    else focusFilter();
  }
</script>

<div class="mb-5 flex flex-wrap items-center justify-between gap-3">
  <h1 class="text-2xl font-semibold tracking-tight text-balance">What would you like to do?</h1>
  <ButtonLink href={help} icon="question-mark-circle">Ask about Canopy</ButtonLink>
</div>
<SearchField
  {id}
  label="Search examples"
  placeholder="Try “weekly report”"
  maxlength={500}
  bind:value={query}
  onkeydown={openFirst}
/>
<div id="{id}-filters" class="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-3">
  <SegmentedChoice
    label="Filter examples"
    bind:value={saved.filter}
    options={[
      { value: "all", label: "All examples" },
      { value: "ready", label: "Ready to use" },
      { value: "you", label: "For you" },
    ]}
    class="flex-wrap [&>button]:grow @max-[22rem]:[&>button]:px-1.5 pointer-coarse:[&>button]:min-h-10"
  />
  {#if saved.filter === "you" && saved.recent.length && !searching}
    <Button
      size="sm"
      variant="text"
      onclick={() => {
        saved.clearRecent();
        void restoreFocus();
      }}>Clear example history</Button
    >
  {/if}
</div>

{#if planning}
  <div class="mt-6 text-base/6 sm:text-sm/6">
    <PlanCheckLink id="{id}-plan" request={query} {project} />
  </div>
{/if}

{#if first}
  <div class={["mt-6 grid min-w-0 gap-x-12 gap-y-7", saved.filter === "all" && !searching && "@2xl:grid-cols-2"]}>
    {#each sections as group (group.name)}
      {@const wide = group.name === "Automations" || (saved.filter !== "all" && !searching)}
      <section class={["min-w-0", group.name === "Automations" && "@2xl:col-span-2"]}>
        <h2 class="mb-2 text-base/6 font-semibold">{group.name}</h2>
        <ul class={["-mx-2", wide && "@2xl:grid @2xl:grid-cols-2 @2xl:gap-x-8"]}>
          {#each group.items as task (task.id)}
            {@const target = ready?.get(task.id)}
            <li class="group flex min-w-0 items-center gap-3">
              <a
                id="{id}-{task.id}"
                href={href(task)}
                class="flex min-h-10 min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-2 text-base/6 wrap-anywhere focus-ring hover:bg-zinc-950/5 sm:text-sm/5 dark:hover:bg-white/5 pointer-coarse:min-h-12"
              >
                <Icon name={task.icon} class="shrink-0 fill-zinc-500 dark:fill-zinc-400" />
                <span class="min-w-0">
                  {task.title}
                  {#if target?.project.kind === "project"}
                    <span class="block truncate text-muted" title={target.project.name}>{target.project.name}</span>
                  {:else if target && task.id === "other-computer"}
                    <span class="block truncate text-muted" title={target.worker.name}>{target.worker.name}</span>
                  {/if}
                </span>
              </a>
              <TaskFavorite
                {task}
                history={saved}
                id="{id}-favorite-{task.id}"
                class={[
                  "duration-(--duration-quick) motion-safe:transition-opacity",
                  !saved.favorites.includes(task.id) &&
                    "pointer-fine:opacity-0 pointer-fine:group-focus-within:opacity-100 pointer-fine:group-hover:opacity-100",
                ]}
                onchange={() => void restoreFocus(task)}
              />
            </li>
          {/each}
        </ul>
      </section>
    {/each}
  </div>
{:else if !planning}
  <div class="mt-6 grid min-w-0 justify-items-start gap-2 text-base/6 wrap-anywhere sm:text-sm/6">
    {#if !matches.length}
      {#if !asksAboutCapabilities(query)}<h2 class="text-base font-semibold" role="status">
          No matching examples
        </h2>{/if}
      <TextLink href={help} onclick={onask}>Ask about “{query}”</TextLink>
    {:else if checking}
      <p role="status">Checking setup…</p>
    {:else}
      <h2 class="text-base font-semibold" role="status">
        {searching ? "No matches in this view" : saved.filter === "ready" ? "No drafts ready" : "No suggestions yet"}
      </h2>
      {#if !searching}
        <p class="text-muted">
          {saved.filter === "ready"
            ? "Open an example to check what you need."
            : "Try an example or add it to favorites."}
        </p>
      {/if}
      <Button onclick={showAll}>{searching ? "Show all results" : "Show all examples"}</Button>
    {/if}
  </div>
{/if}

{#if !query.trim()}
  <div class="[&>section]:mt-7"><SavedTemplates /></div>
{/if}
