<script lang="ts">
  import { tick } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { formatBotQuestionAnswers, formatBotQuestionSelection, type QuestionView } from "@canopy/domain/bot-chat";
  import Button from "#lib/shared/ui/Button.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import RequestHeader from "#lib/shared/ui/RequestHeader.svelte";
  import { useRemembered } from "#lib/shared/ui/memory.ts";
  import ChatCard from "./ChatCard.svelte";
  import QuestionAnswer from "./QuestionAnswer.svelte";
  import QuestionOptions, { optionLetters } from "./QuestionOptions.svelte";

  let {
    question,
    answeredInChat = false,
    onanswer,
    answering,
    class: className,
  }: {
    question: QuestionView;
    answeredInChat?: boolean;
    onanswer?: ((optionId: string) => void) | undefined;
    answering?: string | undefined;
    class?: ClassValue;
  } = $props();

  type Draft = { selected: number[]; text: string };

  const id = $props.id();
  const memory = useRemembered<{ step: number; drafts: (Draft | undefined)[] }>("question-drafts");
  const saved = memory?.get();
  let step = $state(saved?.step ?? 0);
  let drafts = $state<(Draft | undefined)[]>(saved?.drafts ?? []);
  let heading: HTMLHeadingElement;
  const questions = $derived(answeredInChat ? undefined : question.questions);
  const current = $derived(questions?.[step]);

  const options = $derived(
    current?.options.map((label, index) => ({ id: `option:${index}`, label })) ?? question.options,
  );

  const answer = $derived(question.answer);
  const resolved = $derived(Boolean(answer) || question.expired === true);
  const open = $derived(!resolved && !answering && Boolean(onanswer));
  const editingSet = $derived(current && !resolved && Boolean(onanswer));

  const answerText = $derived(
    answer && !answer.skipped && !answer.optionId && !question.expired ? answer.text : undefined,
  );

  const summary = $derived(Boolean(current && answerText));
  const draft = $derived(drafts[step]);
  const text = $derived(draft?.text ?? "");
  const multiple = $derived(current?.multiple === true);

  const selected = $derived(
    current
      ? editingSet
        ? (draft?.selected ?? [])
        : []
      : [options.findIndex((option) => option.id === (answer?.optionId || answering))],
  );

  const last = $derived(step + 1 === questions?.length);

  const answers = $derived(
    questions?.map((q, i) => {
      const value = drafts[i];

      if (!value) return undefined;

      if (q.multiple) return formatBotQuestionSelection(q.options, value.selected, value.text);

      const first = value.selected[0];

      return first === undefined ? value.text.trim() : q.options[first];
    }),
  );

  const skippingSends = $derived(last && answers?.slice(0, step).some(Boolean));
  const formatted = $derived(questions && answers ? formatBotQuestionAnswers(questions, answers) : "");
  const tooLong = $derived(formatted.length > 32_000);

  $effect(() => memory?.set(resolved ? { step: 0, drafts: [] } : { step, drafts: $state.snapshot(drafts) }));

  function select(index: number) {
    if (!open) return;

    if (!current) {
      onanswer?.(options[index]!.id);

      return;
    }

    if (!multiple) {
      drafts[step] = { selected: [index], text: "" };

      return;
    }

    const next = selected.includes(index) ? selected.filter((item) => item !== index) : [...selected, index];
    drafts[step] = { selected: next, text };
  }

  function onkeydown(event: KeyboardEvent) {
    if (
      !open ||
      event.repeat ||
      event.isComposing ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.key.length !== 1
    )
      return;

    if (
      event.target instanceof Element &&
      event.target.closest('input:not([type="checkbox"]), textarea, [contenteditable=true]')
    )
      return;
    const index = optionLetters.indexOf(event.key.toUpperCase());

    if (!options[index]) return;
    event.preventDefault();
    select(index);

    if (current && event.currentTarget instanceof HTMLElement)
      event.currentTarget.querySelector<HTMLElement>(`[aria-keyshortcuts="${optionLetters[index]}"]`)?.focus();
  }

  async function go(to: number) {
    step = to;
    await tick();
    heading?.focus();
  }

  function advance(skip = false) {
    if (!open) return;

    if (!current) {
      if (text.trim()) onanswer?.(`text:${text.trim()}`);

      return;
    }

    if (!skip && (!answers?.[step] || tooLong)) return;

    if (skip) drafts[step] = undefined;

    if (!last) void go(step + 1);
    else if (!tooLong) onanswer?.(answers?.some(Boolean) ? `text:${formatted}` : "discard");
  }
</script>

<ChatCard labelledby="{id}-prompt" class={["p-1", className]} {onkeydown}>
  {#if question.routineTitle}<p class="px-3 pt-2 text-sm/5 wrap-anywhere text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
      From {question.routineKind === "trigger" ? "event trigger" : "routine"} “{question.routineTitle}”{#if question.parked && !resolved}{" "}·
        Your answer starts a new run{/if}
    </p>{/if}
  {#if question.sourceContext}<p
      class="px-3 pt-2 text-sm/5 wrap-anywhere whitespace-pre-line text-zinc-600 dark:text-zinc-300"
    >
      {question.sourceContext}
    </p>{/if}
  <div class="flex items-start gap-2 px-3 pt-2.5 pb-2 text-base/6 sm:text-sm/6">
    <RequestHeader expiresAt={question.expiresAt} pending={!resolved}>
      <h3
        bind:this={heading}
        id="{id}-prompt"
        tabindex="-1"
        aria-describedby={current && !summary ? `${id}-progress` : undefined}
        class={[
          "text-pretty wrap-anywhere whitespace-pre-line select-text",
          answeredInChat || (answerText && !summary) ? "text-zinc-700 dark:text-zinc-300" : "font-medium text-ink",
        ]}
      >
        {summary ? "Your answers" : (current?.question ?? question.prompt)}
      </h3>
    </RequestHeader>
    {#if editingSet}<IconButton
        icon="x-mark"
        size="sm"
        label="Dismiss questions without sending answers"
        disabled={!open}
        onclick={() => onanswer?.("discard")}
      />{/if}
  </div>
  {#if options.length && !summary && !answeredInChat}
    {#if multiple && editingSet}
      <p class="px-3 pb-1 text-sm/5 text-zinc-600 sm:text-xs/5 dark:text-zinc-400">Select all that apply.</p>
    {/if}
    <QuestionOptions
      {multiple}
      {options}
      {selected}
      {answering}
      disabled={!open}
      expired={question.expired === true}
      onselect={select}
    />
  {/if}
  {#if answerText && !answeredInChat}<QuestionAnswer text={answerText} {summary} class="mx-3 mb-2" />{/if}
  {#if editingSet || (question.freeText && open)}
    <form
      class="flex items-end gap-2 px-2 pt-1 pb-1"
      onsubmit={(e) => {
        e.preventDefault();
        advance();
      }}
    >
      <label class="sr-only" for="{id}-answer">{multiple ? "Your own answer" : "Your answer"}</label>
      <div class="min-w-0 flex-1">
        <Input
          id="{id}-answer"
          name="answer"
          value={text}
          oninput={(event) => {
            drafts[step] = { selected: multiple ? selected : [], text: event.currentTarget.value };
          }}
          maxlength={32000}
          autocomplete="off"
          disabled={!open}
          placeholder={multiple
            ? "Add your own answer"
            : options.length
              ? "Or answer in your own words"
              : "Your answer"}
        />
      </div>
      {#if !current}<Button type="submit" size="sm" variant="primary" disabled={!text.trim()}>Send</Button>{/if}
    </form>
  {/if}
  {#if editingSet && tooLong}<p role="alert" class="px-3 py-1 text-sm/5 text-red-700 dark:text-red-400">
      Your answers exceed 32,000 characters. Shorten an answer or skip a question.
    </p>{/if}
  <div
    class={answeredInChat || answerText
      ? "sr-only"
      : "flex flex-wrap items-center justify-between gap-2 px-3 pt-1 pb-2"}
  >
    {#if questions && current && !summary}
      <p id="{id}-progress" class="text-sm/5 text-zinc-500 tabular-nums sm:text-xs/5 dark:text-zinc-400">
        Question {step + 1} of {questions.length}
      </p>
      <div class="ms-auto flex flex-wrap items-center justify-end gap-1">
        {#if step > 0}<Button variant="ghost" size="sm" disabled={Boolean(answering)} onclick={() => void go(step - 1)}
            >Back</Button
          >{/if}
        {#if editingSet}
          <Button size="sm" variant="ghost" disabled={!open} onclick={() => advance(true)}
            >{skippingSends ? "Skip and send" : "Skip"}</Button
          >
          <Button size="sm" variant="primary" disabled={!open || !answers?.[step] || tooLong} onclick={() => advance()}
            >{last ? "Send" : "Next"}</Button
          >
        {:else if !last}
          <Button size="sm" variant="secondary" onclick={() => void go(step + 1)}>Next</Button>
        {/if}
      </div>
    {/if}
    {#if !current || resolved || answering || !onanswer}
      <p role="status" class={["text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400", current && "basis-full"]}>
        {#if question.expired}
          Expired. The bot no longer needs an answer.
        {:else if answer?.skipped}
          Skipped
        {:else if answer}
          Answered
        {:else if answering}
          Sending your answer…
        {:else if onanswer}
          {options.length ? "Press a letter to select its option." : "The bot is waiting for your answer."}
        {:else}
          Waiting for an answer.
        {/if}
      </p>
    {/if}
    {#if !current && open}<Button size="sm" variant="ghost" onclick={() => onanswer?.("discard")}>Skip</Button>{/if}
  </div>
</ChatCard>
