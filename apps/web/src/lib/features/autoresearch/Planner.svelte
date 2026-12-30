<script lang="ts">
  import { beforeNavigate } from "$app/navigation";
  import { onDestroy, onMount, tick, untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { researchTextLimit, type ResearchConfig } from "@canopy/domain/autoresearch";
  import { permissionLabel } from "#lib/features/threads/labels.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Markdown from "#lib/shared/ui/markdown/Markdown.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { swap } from "#lib/shared/ui/motion.ts";
  import { rejection, type ResearchApi } from "./api.ts";
  import { rememberPlan, proposalChanges, type Message, type Turn, type takePlan } from "./planning.ts";
  import type { RunSetup } from "./setup.svelte.ts";
  import Values from "./Values.svelte";

  let {
    api,
    setup,
    resume,
    editing = $bindable(),
    input = $bindable(),
    class: className,
  }: {
    api: ResearchApi;
    setup: RunSetup;
    resume: ReturnType<typeof takePlan>;
    editing: boolean;
    input: string;
    class?: ClassValue;
  } = $props();

  let turn = $state.raw<Turn | undefined>(untrack(() => resume?.turn));
  let messages = $state.raw<readonly Message[]>(untrack(() => resume?.messages ?? []));
  let error = $state(untrack(() => (turn?.reply.status === "failed" ? turn.reply.message : "")));
  let sending = $state(false);
  let transcript = $state<HTMLDivElement>();
  const controller = new AbortController();
  const threadId = $derived(turn?.reply.threadId);
  const waiting = $derived(threadId && setup.overview.threads.get(threadId)?.status === "waiting_input");
  const running = $derived(turn?.reply.status === "running");
  const config = $derived(setup.draft.config);
  const messageText = $derived(input || (turn?.reply.status === "failed" && turn.reply.suggestedReply) || "");
  const outgoing = $derived(messageText.trim() || (turn ? "" : setup.question.trim()));
  const proposal = $derived(turn?.reply.status === "ready" && turn.reply.config);
  const stale = $derived(!!proposal && JSON.stringify(config) !== JSON.stringify(turn?.draft));
  const changes = $derived(turn && proposal ? proposalChanges(turn.draft, proposal) : []);
  let attempt: { id: string; settings: string } | undefined;

  onDestroy(() => controller.abort());

  onMount(() => void reveal());

  beforeNavigate(({ from, to, willUnload }) => {
    if (!willUnload && turn && config && to?.url.pathname === "/threads/" + threadId) {
      rememberPlan({
        scope: api.list.key,
        clone: from?.url.searchParams.get("clone") ?? null,
        trial: from?.url.searchParams.get("trial") ?? null,
        inputs: from?.url.searchParams.get("inputs") ?? null,
        config,
        revision: setup.branch?.revision ?? "",
        turn,
        messages,
        input,
      });
    }
  });

  async function reveal() {
    await tick();

    if (transcript) transcript.scrollTop = transcript.scrollHeight;
  }

  function receive(next: Turn) {
    if (controller.signal.aborted) return;
    turn = next;

    if (next.reply.status === "running") return;

    if (next.reply.status === "failed") {
      error = next.reply.message || "The agent couldn’t finish. Check the planning thread.";

      return;
    }

    messages = [...messages, { from: "Agent", text: next.reply.message }];
    void reveal();
  }

  // Read only the turn we sent. Retrying a failed read must never enqueue another message.
  $effect(() => {
    const current = turn;

    if (!current || current.reply.status !== "running" || error) return;
    const poll = new AbortController();

    const timer = setTimeout(async () => {
      try {
        const reply = await api.plans.proposal(current.id, current.reply.threadId, poll.signal);

        if (!poll.signal.aborted) receive({ ...current, reply });
      } catch (cause) {
        if (!poll.signal.aborted)
          error =
            (cause instanceof Error && rejection(cause)) || "Could not load the reply. Check the connection and retry.";
      }
    }, 2500);

    return () => {
      clearTimeout(timer);
      poll.abort();
    };
  });

  // Keep the suggestion on its own turn. Even clearing the field counts as an edit.
  function editMessage(value: string) {
    input = value;

    if (turn?.reply.suggestedReply) turn = { ...turn, reply: { ...turn.reply, suggestedReply: undefined } };
  }

  async function send() {
    const message = outgoing;
    const draft = config;

    if (!message || !draft || !setup.ready || sending || running) return;
    sending = true;
    error = "";
    const settings = JSON.stringify([draft, threadId, message]);

    if (attempt?.settings !== settings) attempt = { settings, id: crypto.randomUUID() };
    const { id } = attempt;

    try {
      const reply = await api.plans.plan(id, draft, message, threadId, controller.signal);

      if (controller.signal.aborted) return;
      attempt = undefined;
      input = "";
      messages = [...messages, { from: "You", text: message }];
      receive({ id, draft, reply });
      void reveal();
    } catch (cause) {
      error =
        (cause instanceof Error && rejection(cause)) ||
        "Could not confirm delivery. Check the connection and send the same message again.";
    } finally {
      sending = false;
    }
  }

  function apply(next: ResearchConfig) {
    if (stale || proposal !== next || !turn) return;
    setup.restore(next, setup.branch?.revision);
    turn = { ...turn, reply: { ...turn.reply, config: undefined } };
    editing = true;
  }

  function restart() {
    turn = undefined;
    messages = [];
    attempt = undefined;
    error = "";
  }
</script>

<section class={["grid min-w-0 grid-cols-1 gap-3 border-t border-divider pt-4", className]}>
  <div class="flex flex-wrap items-center justify-between gap-2">
    <h2 class="font-medium">{editing ? "Manual setup" : "Plan with an agent"}</h2>
    <div class="flex min-w-0 flex-wrap items-center gap-3">
      {#if threadId}
        <TextLink class="text-sm/5" href="/threads/{encodeURIComponent(threadId)}">Open planning thread</TextLink>
      {/if}
      {#if editing}
        <Button
          size="sm"
          icon="chat-bubble-left-right"
          onclick={() => {
            editing = false;
            void reveal();
          }}
        >
          {turn ? "Continue planning" : "Plan with agent"}
        </Button>
      {:else}
        <Button size="sm" onclick={() => (editing = true)}>Set up manually</Button>
      {/if}
    </div>
  </div>
  {#if !editing && messages.length}
    <div
      role="log"
      aria-label="Planning messages"
      class="grid max-h-80 min-w-0 grid-cols-1 gap-4 overflow-y-auto overscroll-contain pr-2 wrap-anywhere"
      bind:this={transcript}
    >
      {#each messages as message, index (index)}
        <div class="grid min-w-0 grid-cols-1 gap-1" in:swap>
          <p class="text-sm/5 font-medium text-muted">{message.from}</p>
          {#if message.from === "Agent"}
            <Markdown text={message.text} />
          {:else}
            <p class="whitespace-pre-wrap select-text">{message.text}</p>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
  {#if error}
    <Alert tone="error"
      >{error}
      {#if running}<Button size="sm" onclick={() => (error = "")}>Retry</Button>{/if}
    </Alert>
  {:else if running || sending}
    <p role="status" class="flex items-center gap-2 text-sm/5 text-muted">
      {#if waiting}
        The agent needs input. Open the planning thread to answer.
      {:else}
        <Spinner />{sending ? "Sending your message…" : turn?.reply.message || "Preparing a reply…"}
      {/if}
    </p>
  {:else if editing && proposal && changes.length}
    <p role="status" class="text-sm/5 text-muted">The agent has a proposal. Continue planning to review it.</p>
  {/if}
  {#if !editing}
    {#if proposal && changes.length}
      <div class="grid min-w-0 grid-cols-1 gap-2 border-l-2 border-accent/50 pl-3" in:swap>
        <h3 class="font-medium">Proposed changes</h3>
        <Values items={changes} class="text-sm/5" />
        {#if stale}
          <p class="text-sm/5 text-muted">The setup changed. Ask the agent to revise the proposal.</p>
        {:else}
          {@const next = proposal}
          <div>
            <Button variant="primary" icon="check-circle" disabled={sending} onclick={() => apply(next)}
              >Apply proposal</Button
            >
          </div>
        {/if}
      </div>
    {/if}
    {#if setup.scenario}
      <p class="text-sm/5 text-pretty text-muted">
        The agent can advise you. Edit the scenario file on the worker to change it.
      </p>
    {:else if !turn}
      <p class="text-sm/5 text-pretty text-muted">The agent can ask questions or suggest a setup for you to review.</p>
    {/if}
    {#snippet messageField()}
      <Textarea
        name="message"
        maxlength={researchTextLimit}
        rows={turn ? 3 : 2}
        readonly={sending}
        placeholder="Keep the budget under $5."
        aria-label={turn ? undefined : "Message to the agent"}
        bind:value={() => messageText, editMessage}
      />
    {/snippet}
    {#if turn}
      <Field label="Reply to the agent" error={setup.draft.issue}>
        {@render messageField()}
      </Field>
    {:else}
      <Disclosure open={untrack(() => !!input)} summaryClass="font-medium pointer-coarse:min-h-12" align="center">
        {#snippet summary()}
          Message to the agent
          <span class="font-normal text-muted"> · {input.trim() ? "Included" : "Optional"}</span>
        {/snippet}
        <div class="min-w-0 pt-1.5">{@render messageField()}</div>
      </Disclosure>
      {#if setup.draft.issue}<Alert tone="error">{setup.draft.issue}</Alert>{/if}
    {/if}
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="min-w-0 flex-1 basis-52 text-sm/5 text-muted">
        Planning uses “{permissionLabel("ASK")}”. Model charges can apply before the run starts.
      </p>
      {#if turn && (!running || error)}
        <Button size="sm" disabled={sending} onclick={restart}>Start new plan</Button>
      {/if}
      <Button
        icon="paper-airplane"
        variant={proposal && !stale && changes.length ? "secondary" : "primary"}
        disabled={!outgoing || !setup.ready || !config || running || (setup.scenario && !setup.scenarioPath.trim())}
        loading={sending}
        onclick={send}
      >
        {turn ? "Send reply" : "Plan research"}
      </Button>
    </div>
  {/if}
</section>
