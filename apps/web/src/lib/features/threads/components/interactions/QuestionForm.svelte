<script lang="ts">
  import type { ClassValue } from "svelte/elements";
  import { tick, untrack, type Snippet } from "svelte";
  import BrowserRequest from "#lib/features/preview/BrowserRequest.svelte";
  import CiteLayer from "#lib/features/quotes/CiteLayer.svelte";
  import { selectedQuote } from "#lib/features/quotes/selection.ts";
  import { provideCitationSource, useCitationSource } from "#lib/features/quotes/citation-source.ts";
  import { registerUnsentWork } from "#lib/features/workers/unsent-work.ts";
  import { highlightCitation } from "#lib/shared/ui/highlight-citation.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import ComposerBox from "../ComposerBox.svelte";
  import QuestionOption from "./QuestionOption.svelte";
  import type { QuestionSession } from "./question-session.svelte.ts";
  import ComposerPanelHeader from "../ComposerPanelHeader.svelte";
  import DecisionContent from "./DecisionContent.svelte";
  import RequestHeader from "#lib/shared/ui/RequestHeader.svelte";
  import { timestampDate } from "@bufbuild/protobuf/wkt";

  let {
    session,
    more = 0,
    compact = false,
    tray,
    onreturned,
    disabled = false,
    note,
    class: className,
  }: {
    session: QuestionSession;
    more?: number;
    compact?: boolean;
    tray?: Snippet<[Snippet, boolean]>;
    onreturned?: () => void;
    disabled?: boolean;
    note?: string | undefined;
    class?: ClassValue;
  } = $props();

  const expanded = $derived(!session.collapsed && !compact && !session.messaging);
  const question = $derived(session.question);
  const draft = $derived(session.draft);
  const editor = $derived(expanded && !session.browserHandoff && !session.expired && !question.secret);
  const multipleSteps = $derived(session.questions.length > 1);
  const choiceHint = $derived(question.kind === "multiple_choice" ? "Choose any" : "Choose one");
  const answerLabel = $derived(question.options.length ? "Or write your own answer" : "Your answer");
  const submitLabel = $derived(session.step + 1 < session.questions.length ? "Submit and continue" : "Submit answer");
  let form = $state<HTMLFormElement>();
  let editorSize = $state.raw<readonly ResizeObserverSize[]>([]);
  const id = $props.id();
  let panel = $state<HTMLElement>();
  let prompt = $state<HTMLFieldSetElement>();
  let viewport = $state<HTMLDivElement>();

  $effect(() =>
    registerUnsentWork(
      () =>
        session.busy ||
        session.drafts.some((d) => Boolean(d.text || d.labels.length || d.files?.attached.length || d.quotes.length)),
    ),
  );

  function selectPrompt(selection: Selection | null) {
    if (!selection?.rangeCount || !prompt?.contains(selection.getRangeAt(0).commonAncestorContainer)) return;

    return selectedQuote(selection, {
      source: {
        itemId: draft.quoteKey,
        threadId: session.interaction.threadId,
        kind: "text_selection",
        language: "",
        author: question.header || "Question",
      },
    });
  }

  const reveal = useCitationSource();

  provideCitationSource(async (quote) => {
    if (quote.sourceItemId !== draft.quoteKey || !prompt) return reveal(quote);
    prompt.querySelector("legend")?.focus();
    highlightCitation(prompt);

    return true;
  });

  function answerKey(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();

    if (!disabled && !session.busy && !session.expired) void session.submit();
  }

  $effect.pre(() => {
    void draft;
    untrack(() => {
      if (panel?.contains(document.activeElement) || form?.contains(document.activeElement)) {
        void tick().then(() => prompt?.querySelector("legend")?.focus());
      }
    });
  });

  function keyboard(event: KeyboardEvent) {
    if (
      session.browserHandoff ||
      session.collapsed ||
      session.messaging ||
      session.busy ||
      session.expired ||
      disabled ||
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      !(event.target instanceof Element) ||
      !prompt ||
      (event.target !== viewport && !prompt.contains(event.target))
    )
      return;
    const inputs = [...prompt.querySelectorAll<HTMLInputElement>('input[type="radio"], input[type="checkbox"]')];
    const index = inputs.findIndex((input) => input === event.target);
    const number = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1;

    if (number >= 0 && question.options[number]) {
      event.preventDefault();
      session.select(question.options[number]!.label);
      inputs[number]?.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      inputs[(index + (event.key === "ArrowDown" ? 1 : inputs.length - 1)) % inputs.length]?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      void session.submit();
    }
  }
</script>

<svelte:window onkeydown={keyboard} />

{#if tray}
  {@render tray(details, editor)}
{:else}
  {@render details()}
{/if}

{#if editor}
  {#key draft}
    {#if !disabled && !session.busy}
      <CiteLayer root={viewport} threadId={draft.quoteKey} select={selectPrompt} />
    {/if}
    <form
      bind:this={form}
      bind:borderBoxSize={editorSize}
      class="relative min-w-0"
      onsubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!disabled) void session.submit();
      }}
    >
      <ComposerBox
        answer
        label={answerLabel}
        placeholder={answerLabel}
        bind:value={draft.text}
        bind:mentions={draft.mentions}
        draft={draft.files}
        quoteKey={draft.quoteKey}
        elementCount={draft.quotes.length}
        allowEmpty={draft.labels.length > 0}
        sendLabel={submitLabel}
        sending={session.busy}
        disabled={disabled || session.busy}
        blockedReason={disabled ? note : undefined}
      />
    </form>
  {/key}
{/if}

{#snippet details()}
  <section
    bind:this={panel}
    style:--answer-height={`${editorSize[0]?.blockSize ?? 0}px`}
    class={[
      "flex min-w-0 flex-col",
      editor ? "max-h-[clamp(12rem,calc(var(--window-safe-height)-var(--answer-height)-7rem),60dvh)]" : "max-h-[70dvh]",
      className,
    ]}
    aria-label="Questions from the agent"
  >
    <ComposerPanelHeader
      {expanded}
      controls="{id}-body"
      onclick={(wasExpanded) => {
        session.collapsed = wasExpanded;
        session.messaging = false;
      }}
    >
      <span class="flex h-lh shrink-0 items-center">
        <Icon name="question-mark-circle" size="sm" class="text-amber-600 dark:text-amber-400" />
      </span>
      <RequestHeader
        expiresAt={session.interaction.expiresAt ? timestampDate(session.interaction.expiresAt) : undefined}
        pending={!session.done && !session.expired && session.interaction.status === "pending"}
      >
        <div class="flex min-w-0 items-center gap-2">
          <span class="min-w-0 truncate font-medium text-zinc-950 dark:text-white"
            >{session.browserHandoff ? "Browser control" : question.header || "Question"}</span
          >
          {#if !session.browserHandoff && question.options.length}<span
              class="shrink-0 text-zinc-500 dark:text-zinc-400"
              >{expanded
                ? choiceHint
                : `${question.options.length} ${question.options.length === 1 ? "option" : "options"}`}</span
            >{/if}
          {#if multipleSteps}<span
              class="ml-auto shrink-0 text-zinc-500 tabular-nums dark:text-zinc-400"
              aria-live="polite">{session.step + 1} of {session.questions.length}</span
            >{/if}
          {#if more}<span class="text-zinc-500 dark:text-zinc-400">+{more} pending</span>{/if}
        </div>
      </RequestHeader>
    </ComposerPanelHeader>
    {#if session.expired && expanded}
      <p
        id="{id}-body"
        role="status"
        class="flex min-h-16 items-center p-3 text-base/6 text-zinc-500 sm:text-sm/6 dark:text-zinc-400"
      >
        Expired. The agent no longer needs an answer.
      </p>
    {:else if session.browserHandoff}
      <div id="{id}-body" hidden={!expanded} class="min-h-0 overflow-y-auto overscroll-contain px-4 pt-1 pb-3">
        {#key session.interaction.requestId}
          <BrowserRequest
            threadId={session.interaction.threadId}
            requestId={session.interaction.requestId}
            purpose={question.question}
            {disabled}
            busy={session.busy}
            onreturned={() => {
              session.done = true;
              onreturned?.();
            }}
            ondismiss={() => void session.finish(false, true)}
            onmessage={tray ? () => (session.messaging = true) : undefined}
          />
        {/key}
        {#if session.error}<Alert tone="error" class="mt-2">{session.error}</Alert>{/if}
        {#if disabled && note}<p class="mt-2 text-sm/5 text-muted">{note}</p>{/if}
      </div>
    {:else if expanded}
      <div id="{id}-body" class="flex min-h-0 flex-col">
        <DecisionContent
          bind:viewport
          label="Question details"
          moreLabel={question.options.length ? "More options below" : "More question details below"}
        >
          <div class="grid grid-cols-1 gap-1.5 px-4 pt-1 pb-2">
            {#if session.interaction.routedTo === "parent"}<p
                class="text-[0.8125rem]/5 text-violet-700 sm:text-xs/5 dark:text-violet-400"
              >
                The parent agent can answer. You can step in.
              </p>{/if}
            <fieldset bind:this={prompt} disabled={disabled || session.busy} class="min-w-0">
              <legend
                tabindex="-1"
                class="w-full rounded-sm text-sm/5 font-medium text-pretty wrap-anywhere whitespace-pre-wrap text-zinc-950 focus-ring select-text sm:text-[0.8125rem]/5 dark:text-white"
                >{question.question}</legend
              >
              {#if question.options.length}
                <ol role="list" aria-label={choiceHint} class="grid gap-1 pt-2">
                  {#each question.options as option, index (index)}
                    <li>
                      <QuestionOption
                        {option}
                        {index}
                        multiple={question.kind === "multiple_choice"}
                        name="{id}-{question.id}"
                        checked={draft.labels.includes(option.label)}
                        recommended={question.recommended === option.label}
                        disabled={disabled || session.busy}
                        onselect={() => session.select(option.label)}
                      />
                    </li>
                  {/each}
                </ol>
              {/if}
            </fieldset>
            {#if question.secret}
              <label for="{id}-answer" class="text-sm/5 font-medium text-zinc-950 dark:text-white">{answerLabel}</label>
              <Input
                id="{id}-answer"
                type="password"
                autocomplete="off"
                onkeydown={answerKey}
                bind:value={draft.text}
                disabled={disabled || session.busy}
              />
            {/if}
          </div>
          {#snippet actions()}
            <div class="grid grid-cols-1 gap-1 px-4 py-1.5">
              {#if session.error}<Alert tone="error">{session.error}</Alert>{/if}
              {#if disabled && note}<p class="text-sm/5 text-muted">{note}</p>{/if}
              <div class="flex flex-wrap items-center gap-x-5 gap-y-1">
                <p class="mr-auto text-[0.8125rem]/5 text-muted sm:text-xs/5" role="status">
                  {session.interaction.asynchronous
                    ? "The agent keeps working."
                    : "The agent is waiting for your answer."}
                </p>
                <div class="flex flex-wrap items-center gap-x-4 gap-y-1 sm:gap-x-6">
                  {#if session.step > 0}
                    <Button size="sm" variant="text" disabled={disabled || session.busy} onclick={() => session.back()}
                      >Back</Button
                    >
                  {/if}
                  <Button
                    size="sm"
                    variant="text"
                    disabled={disabled || session.busy}
                    aria-label="Skip question"
                    onclick={() => void session.submit(true)}>{multipleSteps ? "Skip" : "Skip question"}</Button
                  >
                  {#if multipleSteps}
                    <Button
                      size="sm"
                      variant="text"
                      disabled={disabled || session.busy}
                      aria-describedby="{id}-skip-all-hint"
                      onclick={() => void session.finish(true)}>Skip all</Button
                    >
                    <span id="{id}-skip-all-hint" hidden>This also skips questions you already answered.</span>
                  {/if}
                  {#if !session.interaction.asynchronous}
                    <Button
                      size="sm"
                      variant="text"
                      disabled={disabled || session.busy}
                      aria-label="Dismiss request"
                      onclick={() => void session.finish(false, true)}
                      >{multipleSteps ? "Dismiss" : "Dismiss request"}</Button
                    >
                  {:else if tray}
                    <Button
                      size="sm"
                      variant="text"
                      disabled={disabled || session.busy}
                      onclick={() => (session.messaging = true)}>Send a message</Button
                    >
                  {/if}
                  {#if question.secret}
                    <Button
                      size="sm"
                      variant="primary"
                      loading={session.busy}
                      disabled={disabled || !draft.answer}
                      onclick={() => void session.submit()}>{submitLabel}</Button
                    >
                  {/if}
                </div>
              </div>
            </div>
          {/snippet}
        </DecisionContent>
      </div>
    {/if}
  </section>
{/snippet}
