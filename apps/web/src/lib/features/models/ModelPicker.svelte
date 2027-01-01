<script lang="ts">
  import { compactEffortName, compactModelName } from "@canopy/domain/model-name";
  import AccentDot from "./AccentDot.svelte";
  import EffortLabel from "./EffortLabel.svelte";
  import { Provider, type ui } from "@canopy/contracts";
  import type { ClassValue } from "svelte/elements";
  import Combobox from "#lib/shared/ui/Combobox.svelte";
  import { keybindings } from "#lib/features/commands/keybindings.svelte.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import PillButton from "#lib/shared/ui/PillButton.svelte";
  import Popover, { type PopoverTriggerProps } from "#lib/shared/ui/Popover.svelte";
  import type { Snippet } from "svelte";
  import { instanceKeyOf, modelOption, providerName, searchText, type ModelOption } from "./catalog.ts";
  import { useFavoriteModels } from "./favorites.ts";
  import type { ModelRefreshTarget } from "./model-catalog.svelte.ts";
  import { instanceTitle, pickerInstances } from "./picker-instances.ts";
  import ModelPickerFooter from "./ModelPickerFooter.svelte";
  import ModelPickerPages from "./ModelPickerPages.svelte";
  import ModelPickerRail from "./ModelPickerRail.svelte";
  import ModelRow from "./ModelRow.svelte";
  import ProviderIcon from "./ProviderIcon.svelte";

  /**
   * Model picker: the composer's model pill (provider mark, model, effort) opens a popover (a
   * bottom sheet on phones) with a rail (Favorites, then one tab per provider instance; the selected model's
   * instance is in view on open), a search over every model grouped by instance, and the list — concrete name,
   * a star, ⌘1…⌘9 for the first nine favorites and a check on the current one. Where a provider has several
   * instances, favorite rows and the pill name the instance ("Claude Opus 5.5 · Proxy"). The footer says when an
   * instance's list is incomplete and refreshes the worker's list. Typing a model id the list does not know
   * offers it as a custom model of the instance in view. Keys in the search field: arrows + Enter choose,
   * Alt+Up/Down switch tabs, Mod+1…9 pick a favorite, Mod+Shift+F stars the highlighted model.
   * `choices` are rows above every list that are not a model ("Off", "Use my default"); `trigger` replaces the pill
   * while `settings` gives the composer's advisor a separate page within the same popover.
   */
  let {
    options,
    value,
    effort,
    catalog,
    open = $bindable(false),
    allowCustom = true,
    preferFavorites = false,
    adaptive = false,
    unified = false,
    summary,
    summaryLabel,
    notice,
    refreshing = false,
    onrefresh,
    onselect,
    label = "Choose a model",
    choices = [],
    choice,
    onchoice,
    trigger: customTrigger,
    extra,
    settings,
    feedback,
    closeOnSelect = true,
    closeOnChoice = true,
    selectionDisabled = false,
    class: className,
  }: {
    options: readonly ModelOption[];
    /** Key of the current option. */
    value: string | undefined;
    /** Effort label shown in the pill after the model ("High"). */
    effort?: string | undefined;
    /** The worker's catalog: what it knows about a model id typed by hand. */
    catalog?: ui.WorkerModels | undefined;
    open?: boolean;
    /** Offer "Use “…”" for a model id typed in the search. */
    allowCustom?: boolean;
    preferFavorites?: boolean;
    adaptive?: boolean;
    /** Composer layout with an instance bar above the results and turn controls below. */
    unified?: boolean;
    summary?: Snippet | undefined;
    summaryLabel?: string | undefined;
    /** Note in the footer (e.g. why the last refresh failed). */
    notice?: string | undefined;
    refreshing?: boolean;
    /** Read the visible instance again, or the worker's catalog when several instances are in view. */
    onrefresh?: ((target?: ModelRefreshTarget) => void) | undefined;
    onselect: (option: ModelOption) => void;
    /** Accessible name of the panel. */
    label?: string;
    choices?: readonly { readonly key: string; readonly label: string; readonly detail?: string }[];
    /** Key of the chosen entry of `choices` (no model is selected then). */
    choice?: string | undefined;
    onchoice?: ((key: string) => void) | undefined;
    trigger?: Snippet<[PopoverTriggerProps]> | undefined;
    extra?: Snippet | undefined;
    settings?: Snippet | undefined;
    feedback?: Snippet | undefined;
    /** False keeps the panel open after a model is chosen (settings in `extra` follow the choice). */
    closeOnSelect?: boolean;
    /** False keeps the panel open after a non-model choice, such as turning off the advisor. */
    closeOnChoice?: boolean;
    /** Keep the panel readable while model and choice selection are unavailable. */
    selectionDisabled?: boolean;
    class?: ClassValue;
  } = $props();

  const CHOICE = "choice:";

  const choiceRows = $derived(
    choices.map((c) => ({
      ...modelOption("CLAUDE", "", "", "", undefined, "default"),
      key: CHOICE + c.key,
      name: c.label,
      description: c.detail ?? "",
    })),
  );

  const favorites = useFavoriteModels();
  const FAVORITE_HOTKEY = $derived(keybindings.get("model:favorite")[0] ?? "");

  let query = $state("");
  let showSettings = $state(false);

  const panelHeight = $derived(
    unified
      ? "h-[min(29rem,var(--float-available-height,29rem))] overflow-y-auto in-data-sheet:h-[min(34rem,72dvh)]"
      : "h-[min(24rem,var(--float-available-height,24rem))] overflow-clip in-data-sheet:h-[70dvh]",
  );

  /** "favorites" or the key of an instance (`instanceKeyOf`). */
  let section = $state<string>();
  let expandedLegacy = $state<ReadonlyMap<string, boolean>>(new Map());
  const selected = $derived(options.find((o) => o.key === value));
  const pillName = $derived(selected ? (adaptive ? compactModelName(selected.name) : selected.name) : "Choose a model");

  const modelLabel = $derived(
    selected
      ? `Model: ${selected.name} · ${selected.profileName} · ${selected.model}${effort ? `, ${effort} effort` : ""}${summaryLabel ? `, ${summaryLabel}` : ""}`
      : pillName,
  );

  const instances = $derived(pickerInstances(options));
  const favoriteOptions = $derived(favorites.among(options));
  const instanceOf = (o: ModelOption) => instances.find((i) => i.key === instanceKeyOf(o));

  // The pill names the instance only where the provider has several ("Claude Opus 5.5 · Proxy").
  const selectedInstance = $derived(selected && instanceOf(selected)?.shared ? selected : undefined);

  const current = $derived(
    section ??
      (preferFavorites && favoriteOptions.length > 0
        ? "favorites"
        : selected
          ? instanceKeyOf(selected)
          : favoriteOptions.length > 0
            ? "favorites"
            : (instances[0]?.key ?? "favorites")),
  );

  const searching = $derived(query.trim().length > 0);

  const refreshInstance = $derived(
    searching || current === "favorites" ? undefined : instances.find((i) => i.key === current),
  );

  const refreshLabel = $derived(
    refreshInstance ? "Refresh models" : unified ? "Refresh all models" : "Refresh worker models",
  );

  function refreshModels() {
    onrefresh?.(
      refreshInstance
        ? { provider: Provider[refreshInstance.provider], profileId: refreshInstance.profileId || "native" }
        : undefined,
    );
  }

  // A typed model id becomes an option of the instance in view (else the selected model's, else the first).
  const custom = $derived.by(() => {
    const model = query.trim();

    if (!allowCustom || !model || /\s/.test(model)) return undefined;

    const base =
      instances.find((i) => i.key === current) ?? (selected ? instanceOf(selected) : undefined) ?? instances[0];

    if (!base || options.some((o) => instanceKeyOf(o) === base.key && o.model === model)) return undefined;

    return {
      ...modelOption(base.provider, base.profileId, base.name, model, catalog),
      agentId: base.agentId,
      accent: base.accent,
      origin: "custom" as const,
    };
  });

  const offered = $derived(
    searching
      ? [...options, ...(custom ? [custom] : [])]
      : current === "favorites"
        ? favoriteOptions
        : options.filter((o) => instanceKeyOf(o) === current),
  );

  const sourceOf = instanceKeyOf;

  const legacyGroups = $derived.by(() => {
    if (searching || current === "favorites") return new Map<string, string>();

    return new Map(
      [...new Set(offered.map(sourceOf))].flatMap((source) => {
        const count = offered.filter((o) => sourceOf(o) === source && o.legacy).length;

        return count ? [[source, `Legacy models · ${count.toLocaleString()} ${count === 1 ? "model" : "models"}`]] : [];
      }),
    );
  });

  const modelRows = $derived(
    legacyGroups.size === 0
      ? offered
      : [...new Set(offered.map(sourceOf))].flatMap((source) => {
          const own = offered.filter((o) => sourceOf(o) === source);

          return [...own.filter((o) => !o.legacy), ...own.filter((o) => o.legacy)];
        }),
  );

  // Choices lead every tab (the search matches their own words only).
  const listed = $derived([...choiceRows, ...modelRows]);
  const rowText = (o: ModelOption) => (o.key.startsWith(CHOICE) ? `${o.name} ${o.description}` : searchText(o));

  // An instance tab lists one instance; a search over several instances groups the results by instance.
  const grouped = $derived(searching && new Set(modelRows.filter((o) => o.origin !== "custom").map(sourceOf)).size > 1);

  const groupOf = (o: ModelOption) => {
    if (o.origin === "custom" || o.key.startsWith(CHOICE)) return undefined;
    const legacy = o.legacy ? legacyGroups.get(sourceOf(o)) : undefined;

    if (legacy) return legacy;

    if (!grouped) return undefined;
    const instance = instanceOf(o);

    return instance ? instanceTitle(instance) : `${providerName(o.provider)} · ${o.profileName}`;
  };

  // Legacy groups open and close per instance (two instances can have the same heading).
  const groupExpanded = (group: string) => {
    const legacy = listed.filter((o) => o.legacy && legacyGroups.has(sourceOf(o)) && groupOf(o) === group);

    if (!legacy.length) return undefined;

    return expandedLegacy.get(`${current}|${group}`) ?? legacy.some((o) => o.key === value);
  };

  // Favorites mix instances: their rows name the instance where its provider has several.
  const rowInstance = (o: ModelOption) => {
    const instance = o.provider === "ACP" || (current === "favorites" && !searching) ? instanceOf(o) : undefined;

    return instance?.shared ? instance : undefined;
  };

  const tabs = $derived(["favorites", ...instances.map((i) => i.key)]);

  function pickTab(target: string) {
    section = target;
    query = "";
  }

  // Incomplete lists of the profiles in view (the catalog says why).
  const details = $derived([
    ...new Map(
      listed
        .filter((o) => o.listDetail)
        .map((o) => [sourceOf(o), `${providerName(o.provider)} · ${o.profileName}: ${o.listDetail}`]),
    ).values(),
  ]);

  const shortcutOf = (key: string) => {
    const index = favoriteOptions.findIndex((o) => o.key === key);

    return index >= 0 && index < 9 ? keybindings.get(`model:pick-${index + 1}`)[0] : undefined;
  };

  function choose(option: ModelOption) {
    if (selectionDisabled) return;
    const choice = option.key.startsWith(CHOICE);

    if (choice) onchoice?.(option.key.slice(CHOICE.length));
    else onselect(option);

    if (choice ? closeOnChoice : closeOnSelect) open = false;
  }

  function onkeydown(event: KeyboardEvent, active: ModelOption | undefined) {
    const step = keybindings.matches(event, "model:next-tab")
      ? 1
      : keybindings.matches(event, "model:previous-tab")
        ? -1
        : 0;

    if (step) {
      event.preventDefault();
      const index = searching ? (step > 0 ? -1 : 0) : tabs.indexOf(current);
      pickTab(tabs[(index + step + tabs.length) % tabs.length]!);

      return;
    }

    for (let n = 1; n <= 9; n++) {
      if (keybindings.matches(event, `model:pick-${n}`)) {
        event.preventDefault();
        const favorite = favoriteOptions[n - 1];

        if (favorite) choose(favorite);

        return;
      }
    }

    if (keybindings.matches(event, "model:favorite") && active?.model && active.origin !== "custom") {
      event.preventDefault();
      favorites.toggle(active);
    }
  }
</script>

<Popover
  bind:open
  {label}
  placement="top-start"
  sheet
  onclose={() => {
    showSettings = false;
    query = "";
    section = undefined;
    expandedLegacy = new Map();
  }}
  class={unified ? "w-[min(25rem,calc(100vw-1rem))]" : "w-[min(24rem,calc(100vw-1rem))]"}
>
  {#snippet trigger(props)}
    {#if customTrigger}{@render customTrigger(props)}{:else}<PillButton
        {...props}
        class={["pl-1.5", className]}
        chevronClass={adaptive ? "@max-[16rem]/model-effort:hidden" : undefined}
        aria-label={modelLabel}
        title={selected ? modelLabel : undefined}
      >
        {#if selected}<span
            class={["relative shrink-0", adaptive && "@min-[7rem]/model-effort:@max-[16rem]/model-effort:hidden"]}
            ><ProviderIcon
              provider={selected.provider}
              agentId={selected.agentId}
              class="size-3.5"
            />{#if selectedInstance}<AccentDot
                accent={selectedInstance.accent}
                class="absolute -right-0.5 -bottom-0.5 size-1.5 ring-1 ring-surface"
              />{/if}</span
          >{/if}
        <span
          class={[
            "truncate text-zinc-800 dark:text-zinc-200",
            adaptive && selected && "@max-[7rem]/model-effort:hidden",
          ]}
          >{pillName}{#if selectedInstance}<span class="text-zinc-500 dark:text-zinc-400"
              >&nbsp;· {selectedInstance.profileName}</span
            >{/if}</span
        >
        {#if effort}<span
            class={["shrink-0 text-zinc-500 dark:text-zinc-400", unified && "@max-[8rem]/model-effort:hidden"]}
            ><EffortLabel
              label={effort}
              compact={unified ? compactEffortName(effort) : undefined}
              rank={Math.max(0, selected?.efforts.findIndex((e) => e.label === effort) ?? 0)}
              total={selected?.efforts.length ?? 5}
            /></span
          >{/if}
        {@render summary?.()}
      </PillButton>{/if}
  {/snippet}

  {#if settings}
    <ModelPickerPages {browse} {settings} {feedback} bind:showSettings class={panelHeight} />
  {:else}
    <div class={["flex", panelHeight]}>{@render browse()}</div>
  {/if}
</Popover>

{#snippet browse(configure?: Snippet)}
  {#if !unified}<ModelPickerRail {instances} {current} {searching} onpick={pickTab} />{/if}

  <div class="flex min-h-0 min-w-0 flex-1 flex-col">
    <Combobox
      inline
      autofocus
      disabled={selectionDisabled ? () => true : undefined}
      items={listed}
      key={(o) => o.key}
      text={rowText}
      {groupOf}
      {groupExpanded}
      ontogglegroup={(group) => {
        expandedLegacy = new Map(expandedLegacy).set(`${current}|${group}`, !groupExpanded(group));
      }}
      bind:query
      value={choice !== undefined ? CHOICE + choice : value}
      label="Search models"
      placeholder="Search models…"
      onselect={choose}
      {onkeydown}
      class={unified ? "min-h-36 flex-1" : "min-h-0 flex-1"}
      listClass={unified ? "py-1.5" : undefined}
      belowSearch={unified ? instanceBar : undefined}
    >
      {#snippet option(o, state)}
        {#if o.key.startsWith(CHOICE)}
          <span class="flex items-center gap-2">
            <span class="flex min-w-0 flex-1 flex-col"
              ><span class="truncate font-medium">{o.name}</span>{#if o.description}<span
                  class="truncate text-sm/5 text-zinc-500 sm:text-xs/4 dark:text-zinc-400">{o.description}</span
                >{/if}</span
            >
            <Icon name="check" class={["text-brand-600 dark:text-brand-400", !state.selected && "invisible"]} />
          </span>
        {:else}<ModelRow
            option={o}
            active={state.active}
            selected={state.selected}
            starred={favorites.has(o)}
            shortcut={shortcutOf(o.key)}
            instance={rowInstance(o)}
            onstar={() => favorites.toggle(o)}
            showProvider={unified}
          />{/if}
      {/snippet}
      {#snippet empty(q)}
        {#if q}
          No models match “{q}”.
        {:else if current === "favorites"}
          <span class="grid justify-items-center gap-1">
            <Icon name="star" class="fill-zinc-300 dark:fill-zinc-600" />
            Star a model to keep it here.
          </span>
        {:else}
          No models.
        {/if}
      {/snippet}
    </Combobox>
    {#if unified}<ModelPickerFooter {notice} {details} hasFavorites={false} hotkey="" statusOnly />{/if}
    {#if extra}<div class={["shrink-0 border-t border-divider", !unified && "px-2.5 py-2"]}>
        {@render extra()}
      </div>{/if}
    {#if !unified}
      <ModelPickerFooter
        {configure}
        {notice}
        {details}
        hasFavorites={favoriteOptions.length > 0}
        hotkey={FAVORITE_HOTKEY}
        {refreshing}
        {refreshLabel}
        onrefresh={onrefresh && refreshModels}
      />
    {/if}
  </div>
{/snippet}

{#snippet instanceBar()}
  <div class="flex shrink-0 items-center gap-2 border-b border-divider px-2.5 py-1.5">
    <ModelPickerRail horizontal {instances} {current} {searching} onpick={pickTab} />
    {#if onrefresh}
      <Button variant="ghost" icon="arrow-path" size="sm" loading={refreshing} onclick={refreshModels}
        >{refreshLabel}</Button
      >
    {/if}
  </div>
{/snippet}
