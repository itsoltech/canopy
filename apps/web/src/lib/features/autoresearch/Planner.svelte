<script lang="ts">
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { researchTextLimit, type ResearchConfig } from "@canopy/domain/autoresearch";
  import { targetChange } from "@canopy/ui/autoresearch-plans";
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
  import type { ResearchApi } from "./api.ts";
  import { sameConfig } from "./draft-storage.ts";
  import type { ResearchDraft } from "./drafts.svelte.ts";
  import { proposalChanges } from "./planning.ts";
  import type { RunSetup } from "./setup.svelte.ts";
  import Values from "./Values.svelte";

  let {
    api,
    setup,
    draft,
    editing,
    showSetup,
    class: className,
  }: {
    api: ResearchApi;
    setup: RunSetup;
    draft: ResearchDraft;
    editing: boolean;
    showSetup: () => void;
    class?: ClassValue;
  } = $props();

  const turn = $derived(draft.turn);
  const messages = $derived(draft.messages);
  const error = $derived(draft.error);
  const sending = $derived(draft.sending);
  const input = $derived(draft.input);

  const firstIsQuestion = $derived(
    messages[0]?.from === "You" && messages[0].text === (setup.question.trim() || draft.title),
  );

  const last = $derived(messages.at(-1));
  const recent = $derived(last?.from === "Agent" ? 2 : 1);
  const earlier = $derived(messages.slice(firstIsQuestion ? 1 : 0, -recent));
  const request = $derived(messages.at(-recent));
  const threadId = $derived(turn?.reply.threadId);
  const waiting = $derived(threadId && setup.overview.threads.get(threadId)?.status === "waiting_input");
  const running = $derived(turn?.reply.status === "running");
  const config = $derived(setup.draft.config);
  const messageText = $derived(input || (turn?.reply.status === "failed" && turn.reply.suggestedReply) || "");
  const outgoing = $derived(messageText.trim() || (turn ? "" : setup.question.trim()));
  const proposal = $derived(turn?.reply.status === "ready" && turn.reply.config);
  const stale = $derived(!!proposal && (!config || !turn || !sameConfig(config, turn.draft)));
  const changes = $derived(turn && proposal ? proposalChanges(turn.draft, proposal) : []);

  const change = $derived(turn && proposal && targetChange(turn.draft, proposal));
  const hasChanges = $derived(!!change || changes.length > 0);
  const tooLong = $derived(messageText.length > researchTextLimit);

  const missing = $derived.by(() => {
    if (sending || running) return "";

    if (tooLong) return `Shorten the message to ${researchTextLimit.toLocaleString()} characters.`;

    if (setup.invalidLimits) return "Open Run limits and check the highlighted fields.";

    if (setup.instructionIssue) return "Shorten the instructions in the setup editor.";

    if (setup.questionIssue || setup.draft.issue) return "";

    if (!outgoing) return turn ? "" : "Enter a research question or a message.";

    if (!setup.project) return "Choose a project to plan with an agent.";

    if (!setup.place) return "Choose a worker and workspace.";

    if (!setup.selected) return "Choose an agent and model.";

    if (setup.scenario && !setup.scenarioPath.trim()) return "Enter the path to your scenario file.";

    return "";
  });

  const ready = $derived(!!outgoing && setup.ready && !!config && !running && !sending && !missing);

  function send() {
    if (ready && config) void draft.send(api, config, outgoing);
  }

  function apply(next: ResearchConfig) {
    if (stale || proposal !== next || !turn) return;
    setup.restore(next, setup.branch?.revision);
    draft.applied();
    showSetup();
  }
</script>

{#if !editing || running || sending || error || (proposal && hasChanges)}
  <section class={["grid min-w-0 grid-cols-1 gap-3", className]}>
    {#if !editing && threadId}
      <div
        role="log"
        aria-label="Planning messages"
        class="grid min-w-0 grid-cols-1 gap-2 border-t border-divider pt-3"
      >
        {#if earlier.length}
          <Disclosure summaryClass="text-sm/5 text-muted pointer-coarse:min-h-12" align="center">
            {#snippet summary()}Earlier messages{/snippet}
            <div class="grid min-w-0 grid-cols-1 gap-3 py-2">
              {#each earlier as message, index (index)}
                <div class="grid min-w-0 grid-cols-1 gap-1">
                  <p class="text-sm/5 font-medium text-muted">{message.from}</p>
                  {#if message.from === "Agent"}
                    <Markdown text={message.text} />
                  {:else}
                    <p class="whitespace-pre-wrap select-text">{message.text}</p>
                  {/if}
                </div>
              {/each}
            </div>
          </Disclosure>
        {/if}
        {#if request && !(firstIsQuestion && request === messages[0])}
          <div class="grid min-w-0 grid-cols-1 gap-1">
            <p class="text-sm/5 font-medium text-muted">You</p>
            <p class="whitespace-pre-wrap select-text">{request.text}</p>
          </div>
        {/if}
        <div class="flex flex-wrap items-baseline justify-between gap-2">
          <h2 class="font-medium">{setup.selected?.name || "Agent"}</h2>
          <TextLink class="text-sm/5" href="/threads/{encodeURIComponent(threadId)}">Open planning thread</TextLink>
        </div>
        {#if last?.from === "Agent"}
          <Markdown text={last.text} />
        {/if}
      </div>
    {/if}
    {#if error}
      <Alert tone="error"
        >{error}
        {#if running}<Button size="sm" onclick={() => (draft.error = "")}>Retry</Button>{/if}
      </Alert>
    {:else if running || sending}
      <p role="status" class="flex items-center gap-2 text-sm/5 text-muted">
        {#if waiting}
          The agent needs input. Open the planning thread to answer.
        {:else}
          <Spinner />
          <span
            >{sending ? "Sending your message…" : turn?.reply.message || "Preparing a reply…"}
            You can return to this draft later in Autoresearch.</span
          >
        {/if}
      </p>
    {:else if editing && proposal && hasChanges}
      <p role="status" class="text-sm/5 text-muted">Open Agent plan to review the proposal.</p>
    {/if}
    {#if !editing}
      {#if proposal && hasChanges}
        <div class="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-divider bg-panel p-4" in:swap>
          <h3 class="text-base/6 font-semibold">Proposed changes</h3>
          {#if change}<Alert tone="warning">{change}</Alert>{/if}
          {#if changes.length}<Values items={changes} class="text-sm/5" />{/if}
          {#if stale}
            <p class="text-sm/5 text-muted">
              This proposal uses earlier settings. Undo your edits or ask for a new proposal.
            </p>
          {:else}
            {@const next = proposal}
            <div class="flex flex-wrap items-center justify-between gap-3">
              <p class="min-w-0 flex-1 basis-44 text-sm/5 text-muted">You can edit the proposal before starting.</p>
              <Button variant="primary" icon="check-circle" disabled={sending} onclick={() => apply(next)}
                >Apply proposal</Button
              >
            </div>
          {/if}
        </div>
      {/if}
      {#if proposal && !hasChanges}
        <p role="status" class="text-sm/5 text-muted">The agent suggested no changes. Open Edit setup to continue.</p>
      {/if}
      {#if setup.scenario}
        <p class="text-sm/5 text-pretty text-muted">
          The agent can advise you. Edit the scenario file on the worker to change it.
        </p>
      {/if}
      {#snippet messageField()}
        <Textarea
          name="message"
          aria-invalid={tooLong || undefined}
          class="field-sizing-content max-h-64 min-h-20"
          rows={turn ? 3 : 2}
          readonly={sending}
          placeholder={turn
            ? "Ask for changes or answer the agent’s questions."
            : "For example, keep the budget under $5."}
          aria-label={turn ? undefined : "Message to the agent"}
          bind:value={() => messageText, (value) => draft.editMessage(value)}
        />
        {#if messageText.length > researchTextLimit - 400}
          <p class="text-right text-xs/5 text-muted tabular-nums">
            {messageText.length.toLocaleString()} / {researchTextLimit.toLocaleString()}
          </p>
        {/if}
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
      <div class="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-4">
        <div class="grid min-w-0 flex-1 basis-60 grid-cols-1 gap-0.5 text-sm/5">
          {#if missing}
            <p role="status">{missing}</p>
          {/if}
          <p class="text-muted">Planning uses “{permissionLabel("ASK")}”. Its cost falls outside the run budget.</p>
        </div>
        {#if turn && (!running || error)}
          <Button size="sm" disabled={sending} onclick={() => draft.restart()}>Start new plan</Button>
        {/if}
        <Button
          icon="paper-airplane"
          variant={proposal && !stale && hasChanges ? "secondary" : "primary"}
          disabled={!ready}
          class="@max-md:w-full"
          loading={sending}
          onclick={send}
        >
          {turn ? "Send reply" : "Plan research"}
        </Button>
      </div>
    {/if}
  </section>
{/if}
