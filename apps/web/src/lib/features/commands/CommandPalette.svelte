<script lang="ts">
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { goto, onNavigate } from "$app/navigation";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { bindCheckRequest, connectCheckRequests } from "#lib/features/explore/check-request.ts";
  import { asksForMessageCheck, rememberCheckRequest } from "#lib/features/explore/message-check.ts";
  import { tick } from "svelte";
  import { toast } from "#lib/shared/ui/toast.svelte.ts";
  import { provideDensity } from "#lib/shared/ui/density.ts";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import { windowModal } from "#lib/shared/ui/window-modal.ts";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import { matchesHotkey } from "#lib/shared/ui/hotkeys.ts";
  import { keybindings } from "./keybindings.svelte.ts";
  import { shortcutHeld } from "./view-commands.ts";
  import { exitDuration, pageIn } from "#lib/shared/ui/motion.ts";
  import type { PaletteState } from "./commands.svelte.ts";
  import CommandCrumb from "./CommandCrumb.svelte";
  import CommandRow from "./CommandRow.svelte";
  import { paletteSearch } from "./palette-search.svelte.ts";
  import WindowedList from "#lib/shared/ui/WindowedList.svelte";
  import PaletteFooter from "./PaletteFooter.svelte";
  import {
    paletteDialogClass,
    paletteEmptyClass,
    paletteGroupLabelClass,
    paletteHeaderClass,
    paletteInputClass,
    paletteListClass,
  } from "./palette-style.ts";
  import {
    actionOf,
    enterLevel,
    flatEntries,
    leaveLevel,
    levelCommands,
    moveActive,
    movementOf,
    type PaletteEntry,
    type PaletteLevel,
  } from "./palette.ts";
  import type { ClassValue } from "svelte/elements";
  import type { Command, CommandRegistry } from "./registry.ts";

  /**
   * Command palette: Mod+K or `palette.show()` opens a panel over the dimmed page with a
   * search over the registry's commands, grouped (Actions, Recent threads, Projects, Settings). A
   * submenu (›) opens in place with a crumb; Backspace on an empty query, ← or the back button leave it.
   * WAI-ARIA combobox + listbox: focus stays in the input, ↑↓ Home End PageUp PageDown move the active
   * option, Enter chooses it, Escape closes. A modal `<dialog>` traps focus; closing returns it to the
   * opener. Opens and closes like the kit's dialogs (motion.css `t-modal`); centred near the top from
   * `sm`, a full-width sheet at the top on phones (the keyboard covers the bottom).
   *
   * It also binds the hotkeys the commands advertise, globally: those with a modifier work while typing
   * too, bare keys only outside text fields; none while another modal dialog is open.
   * An overlay (docs/ui-scale.md): compact text and rows like menus and pickers.
   */
  let {
    registry,
    palette,
    class: className,
  }: { registry: CommandRegistry; palette: PaletteState; class?: ClassValue } = $props();

  provideDensity("overlay");

  const settings = useSettings();
  const gateway = useGatewayCapabilities();

  // This component stays mounted across New thread, Ask and Connectors.
  $effect(() => {
    const disconnect = connectCheckRequests(gateway?.clientPreferencesScope);

    return () => {
      disconnect();
      query = "";
      stack = [];
    };
  });

  onNavigate(({ type, to }) => bindCheckRequest(type === "link" ? to?.url : undefined));

  const id = $props.id();
  let dialog = $state<HTMLDialogElement>();
  let input = $state<HTMLInputElement>();
  let query = $state("");
  let stack = $state.raw<PaletteLevel[]>([]);

  /** Direction of the last level change (submenu slide). */
  let direction = $state(1);
  let activeKey = $state<string>();

  /** How the active row last changed: keys scroll it into view, the pointer does not. */
  let movedBy: "key" | "pointer" = "key";
  let closing = $state(false);
  let closed: ReturnType<typeof setTimeout> | undefined;
  let opener: HTMLElement | undefined;

  const level = $derived(stack.at(-1));

  const commands = $derived(palette.open || closing ? levelCommands(registry.list(), stack) : undefined);

  const search = paletteSearch(
    () => commands,
    () => query,
    () => Boolean(level),
    () => palette.open,
  );

  const sections = $derived(search.sections);

  const entries = $derived(flatEntries(sections));
  const windowed = $derived(Boolean(level) && entries.length > 80);

  const activeIndex = $derived.by(() => {
    const index = entries.findIndex((e) => e.key === activeKey);

    return index >= 0 ? index : entries.length > 0 ? 0 : -1;
  });

  const optionId = (index: number) => `${id}-option-${index}`;

  const searchLabel = $derived(
    settings.moduleEnabled("threads") ? "Search tasks, commands, projects and threads" : "Search tasks and commands",
  );

  const placeholder = $derived(level?.command.placeholder ?? (level ? "Search…" : `${searchLabel}…`));

  $effect(() => {
    if (!dialog) return;

    if (palette.open && !dialog.open) {
      clearTimeout(closed);
      closing = false;
      opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
      query = "";
      stack = [];
      activeKey = undefined;
      dialog.showModal();
      input?.focus();
    }

    if (!palette.open && dialog.open) {
      dialog.close();
      exit();
    }
  });

  $effect(() => () => clearTimeout(closed));

  // The active row stays in view while the keys move it (the first one scrolls the list to the top,
  // so its group heading shows).
  $effect(() => {
    const index = activeIndex;

    if (index < 0 || movedBy !== "key") return;

    if (index === 0) {
      // Scrolling can leave the first option active but out of view when the query changes.
      void query;
      document.getElementById(`${id}-list`)?.scrollTo({ top: 0 });
    } else document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  });

  function exit() {
    if (!dialog) return;
    closing = true;
    clearTimeout(closed);
    closed = setTimeout(() => {
      closing = false;
      query = "";
      stack = [];
    }, exitDuration(dialog));

    // Back to the opener unless the command moved focus elsewhere (another dialog).
    if (opener?.isConnected && (document.activeElement === document.body || dialog.contains(document.activeElement)))
      opener.focus({ preventScroll: true });
  }

  function close() {
    palette.open = false;
  }

  function setLevel(next: PaletteLevel[], nextQuery: string, from: number) {
    direction = from;
    stack = next;
    query = nextQuery;
    activeKey = undefined;
    movedBy = "key";
  }

  function back(): boolean {
    if (!level) return false;
    const up = leaveLevel(stack);
    setLevel(up.stack, up.query, -1);

    return true;
  }

  /** Runs a command after the palette closed (focus is back on the opener, a dialog it opens takes it). */
  async function run(command: Command) {
    try {
      if (palette.open) {
        close();
        await tick();
      }

      if (command.run) await command.run();
      else if (command.href) await goto(command.href);
    } catch {
      toast("Could not run this command. Try again.", { tone: "error" });
    }
  }

  function choose(entry: PaletteEntry, event?: MouseEvent) {
    if (search.pending) {
      event?.preventDefault();

      return;
    }

    const command = entry.command;
    const action = actionOf(command);

    if (action === "enter") {
      event?.preventDefault();
      setLevel(enterLevel(stack, command, query), "", 1);
      input?.focus();

      return;
    }

    if (action === "none") {
      event?.preventDefault();

      return;
    }

    if (command.href && !command.run) {
      // A link: a click follows it itself (a modifier opens a new tab); the keyboard clicks it.
      if (!event) document.getElementById(optionId(entries.indexOf(entry)))?.click();
      else {
        if (
          command.id === "explore:message-check" &&
          asksForMessageCheck(query.trim()) &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey
        )
          rememberCheckRequest(query.trim());
        close();
      }

      return;
    }

    event?.preventDefault();
    void run(command);
  }

  function move(key: Parameters<typeof moveActive>[1]) {
    const next = moveActive(activeIndex, key, entries.length);
    movedBy = "key";
    activeKey = entries[next]?.key;
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.isComposing) return;
    const plain = !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;

    const movement = movementOf(event);

    if (movement) {
      event.preventDefault();
      search.finish();
      move(movement);

      return;
    }

    if (event.key === "Enter" && plain) {
      event.preventDefault();
      search.finish();
      const entry = entries[activeIndex];

      if (entry) choose(entry);

      return;
    }

    if ((event.key === "Backspace" || event.key === "ArrowLeft") && plain && query === "" && back()) {
      event.preventDefault();

      return;
    }

    if (event.key === "ArrowRight" && plain && input?.selectionStart === query.length) {
      search.finish();
      const entry = entries[activeIndex];

      if (entry && actionOf(entry.command) === "enter") {
        event.preventDefault();
        choose(entry);
      }
    }
  }

  const isEditable = (target: EventTarget | null) =>
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.matches("input:not([type=checkbox],[type=radio],[type=button],[type=submit]), textarea, select"));

  function onWindowKeydown(event: KeyboardEvent) {
    if (event.defaultPrevented || event.isComposing || event.repeat || keybindings.recording) return;

    if (keybindings.matches(event, "command-palette")) {
      event.preventDefault();
      palette.toggle();

      return;
    }

    // Bare keys (including Shift alone) belong to the editor. Skip even looking up commands.
    if (!event.ctrlKey && !event.metaKey && !event.altKey && isEditable(event.target)) return;

    if (palette.open || document.querySelector("dialog:modal")) return;
    const command = registry.bindings(event).find((c) => c.hotkeys?.some((k) => matchesHotkey(event, k)));

    if (!command || command.disabled || shortcutHeld(command)) return;
    event.preventDefault();

    if (command.children) {
      palette.show();
      void tick().then(() => setLevel(enterLevel([], command, ""), "", 1));

      return;
    }

    void run(command);
  }
</script>

<svelte:window onkeydown={onWindowKeydown} />

{#snippet option(entry: PaletteEntry)}
  {@const index = entries.indexOf(entry)}
  <CommandRow
    id={optionId(index)}
    {entry}
    position={windowed ? index + 1 : undefined}
    total={windowed ? entries.length : undefined}
    active={index === activeIndex}
    onchoose={(event) => choose(entry, event)}
    onpoint={() => {
      if (search.pending) return;
      movedBy = "pointer";
      activeKey = entry.key;
    }}
  />
{/snippet}

<dialog
  use:windowModal
  bind:this={dialog}
  aria-label="Command palette"
  onclose={() => {
    if (!palette.open) return;
    palette.open = false;
    exit();
  }}
  onclick={(event) => {
    if (event.target === dialog) close(); // click on the backdrop
  }}
  inert={closing || undefined}
  class={["density-overlay", paletteDialogClass, className]}
>
  {#if palette.open || closing}
    <div class={paletteHeaderClass}>
      {#if level}
        <IconButton icon="arrow-left" label="Back" size="sm" onclick={() => (back(), input?.focus())} />
        <CommandCrumb titles={stack.map((l) => l.command.title)} />
      {:else}
        <Icon name="magnifying-glass" class="fill-zinc-400 dark:fill-zinc-500" />
      {/if}
      <input
        bind:this={input}
        bind:value={query}
        name="command"
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="{id}-list"
        aria-autocomplete="list"
        aria-activedescendant={activeIndex >= 0 ? optionId(activeIndex) : undefined}
        aria-label={level ? `Search ${level.command.title}` : searchLabel}
        {placeholder}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="go"
        oninput={() => {
          activeKey = undefined;
          movedBy = "key";
        }}
        {onkeydown}
        class={paletteInputClass}
      />
      <IconButton icon="x-mark" label="Close" size="sm" class="sm:hidden" onclick={close} />
    </div>

    {#key stack.length}
      <div
        id="{id}-list"
        role="listbox"
        aria-busy={search.pending}
        onauxclick={(event) => {
          if (search.pending) event.preventDefault();
        }}
        aria-label={level?.command.title ?? "Commands"}
        class={paletteListClass}
        in:pageIn={{ from: direction }}
      >
        {#each sections as section, s (section.group ?? s)}
          <div role="group" aria-labelledby={section.label ? `${id}-group-${s}` : undefined}>
            {#if section.label}
              <div id="{id}-group-{s}" role="presentation" class={paletteGroupLabelClass}>
                {section.label}
              </div>
            {/if}
            {#if windowed}
              <WindowedList
                items={section.entries}
                key={(entry) => entry.key}
                group={(entry) => (entry.command.thread ? "thread" : "command")}
                estimate={(group) => (group === "thread" ? 54 : 32)}
                {activeIndex}
                row={option}
              />
            {:else}
              {#each section.entries as entry (entry.key)}{@render option(entry)}{/each}
            {/if}
          </div>
        {/each}
        {#if entries.length === 0 && !search.pending}
          <p class={paletteEmptyClass}>
            No results{query.trim() ? ` for “${query.trim()}”` : ""}
          </p>
        {/if}
      </div>
    {/key}
    <p class="sr-only" role="status" aria-busy={search.pending}>
      {entries.length === 0 ? "No results" : `${entries.length} ${entries.length === 1 ? "result" : "results"}`}
    </p>

    <PaletteFooter
      hints={[
        { hotkeys: ["ArrowUp", "ArrowDown"], label: "Navigate" },
        { hotkeys: ["Enter"], label: "Select" },
        ...(level ? [{ hotkeys: ["Backspace"], label: "Back" }] : []),
        { hotkeys: ["Escape"], label: "Close" },
      ]}
    />
  {/if}
</dialog>
