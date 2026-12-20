<script lang="ts">
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { tick } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import Button from "#lib/shared/ui/Button.svelte";
  import DropdownMenu from "#lib/shared/ui/DropdownMenu.svelte";
  import Icon from "#lib/shared/ui/Icon.svelte";
  import LongText from "#lib/shared/ui/LongText.svelte";
  import MenuCheckItem from "#lib/shared/ui/MenuCheckItem.svelte";
  import MenuItem from "#lib/shared/ui/MenuItem.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import RequestField from "#lib/shared/ui/RequestField.svelte";
  import RequestText from "#lib/shared/ui/RequestText.svelte";
  import RequestHeader from "#lib/shared/ui/RequestHeader.svelte";
  import { useRemembered } from "#lib/shared/ui/memory.ts";
  import { BOT_APPROVAL_OPTIONS, type ApprovalView, type BotApprovalPolicy } from "@canopy/domain/bot-chat";
  import ChatCard from "./ChatCard.svelte";
  import CreateBotPreview from "./CreateBotPreview.svelte";
  import DesktopApprovalActions from "./DesktopApprovalActions.svelte";

  /**
   * A bot asks before it acts. The card shows what it wants to do and the details as labelled fields; the
   * longest one (the text it would send) is the preview. Approve runs it; Discard declines; Edit lets you
   * rewrite the preview in place and send your version back (nothing runs, the bot proposes it again).
   * "Needs approval ⌄" chooses when this bot asks at all (`policy`), when the caller can save it.
   * A thread permission only answers the current request. Bot policy, rules and edits don't apply.
   * A desktop request can also save a rule for this bot and computer from the chat.
   * Without `onanswer` (a watched chat, or answered) the card is read-only.
   */
  export type ApprovalAnswer =
    | { approve: true; ruleOptionId?: string }
    | { approve: false; edited?: string | undefined };

  export type ApprovalPolicy = BotApprovalPolicy;

  let {
    approval,
    answering,
    onanswer,
    policy,
    onpolicy,
    botName,
    singleRequest = false,
    class: className,
  }: {
    approval: ApprovalView;
    /** The answer being sent. */
    answering?: "approve" | "discard" | "edit" | undefined;
    onanswer?: ((answer: ApprovalAnswer) => void) | undefined;
    policy?: ApprovalPolicy | undefined;
    onpolicy?: ((policy: ApprovalPolicy) => void) | undefined;
    botName?: string | undefined;
    /** Decisions only accepts one-time answers. Keep the options for identifying the request. */
    singleRequest?: boolean;
    class?: ClassValue;
  } = $props();

  const id = $props.id();
  const settings = useSettings();

  // approvalView preserves the gateway's rule objects. Never infer permission from the prompt.
  function isDesktop(rule: ApprovalView["allowedByRule"]) {
    return rule && "kind" in rule && rule.kind === "desktop";
  }

  const desktop = $derived(
    !approval.threadId && approval.ruleOptions?.length === 1 && isDesktop(approval.ruleOptions[0])
      ? approval.ruleOptions[0]
      : undefined,
  );

  const permission = $derived(Boolean(approval.threadId || desktop));

  const preview = $derived(
    approval.fields.reduce<(typeof approval.fields)[number] | undefined>(
      (best, f) => (f.value.length > (best?.value.length ?? 39) ? f : best),
      undefined,
    ),
  );

  const open = $derived(approval.status === "pending" && !answering && Boolean(onanswer));
  const memory = useRemembered<string | undefined>("approval-edit");
  const saved = memory?.get();
  let editing = $state(saved !== undefined);
  let draft = $state(saved ?? "");
  let editor = $state<HTMLTextAreaElement>();

  $effect(() => memory?.set(editing && approval.status === "pending" ? draft : undefined));

  const outcome: Record<ApprovalView["status"], string> = $derived({
    pending: permission ? "Waiting for permission." : "Waiting for approval.",
    approved: permission ? "Allowed" : "Approved",
    discarded: permission ? "Denied" : "Discarded",
    edited: "Sent back with your edits",
    expired: permission ? "This request expired." : "Expired. The bot no longer needs an answer.",
  });

  function edit() {
    draft =
      approval.botProposal?.instructions ??
      preview?.value ??
      approval.fields.map((f) => (f.label ? `${f.label}: ${f.value}` : f.value)).join("\n");
    editing = true;
    void tick().then(() => editor?.focus());
  }
</script>

{#if approval.allowedByRule}
  {@const automaticDesktop = isDesktop(approval.allowedByRule)}
  <p class={["px-4 py-2 text-sm wrap-anywhere text-zinc-500 sm:text-xs dark:text-zinc-400", className]}>
    {#if automaticDesktop}
      Allowed by rule · <bdi>{approval.allowedByRule.label}</bdi> ·
    {:else}
      {approval.action} ·
    {/if}
    <a
      class="underline underline-offset-2 focus-ring"
      href="/bots/{approval.askedBy}?rule={encodeURIComponent(approval.allowedByRule.id)}"
      >{#if automaticDesktop}Manage rule{:else}Allowed by rule: {approval.allowedByRule.label}{/if}</a
    >
  </p>
{:else}
  <ChatCard labelledby="{id}-title" class={className}>
    <header class="px-4 pt-3 text-sm/5 sm:text-xs/5">
      <RequestHeader expiresAt={approval.expiresAt} pending={approval.status === "pending"}>
        {#if onpolicy && policy && !permission && !approval.botProposal && approval.status === "pending"}
          <DropdownMenu label="When this bot asks">
            {#snippet trigger(props)}
              <button
                type="button"
                {...props}
                class="relative -ml-1.5 flex items-center gap-1 rounded-md py-0.5 pr-1 pl-1.5 text-sm/5 font-medium text-amber-700 focus-ring hover:bg-amber-500/10 sm:text-xs/5 dark:text-amber-400"
              >
                Needs approval<Icon name="chevron-down" tone="inherit" class="size-3.5 fill-current" />
              </button>
            {/snippet}
            {#each BOT_APPROVAL_OPTIONS as option (option.value)}
              <MenuCheckItem
                checked={policy === option.value}
                description={option.description}
                onselect={() => onpolicy(option.value)}
                ><span class={option.value === "full_access" ? "text-rose-700 dark:text-rose-400" : undefined}
                  >{option.label}</span
                ></MenuCheckItem
              >
            {/each}
          </DropdownMenu>
        {:else if approval.status === "pending"}
          <p class="text-sm/5 font-medium text-amber-700 sm:text-xs/5 dark:text-amber-400">
            {approval.threadId ? "Thread permission" : "Needs approval"}
          </p>
        {:else}
          <p class="text-sm/5 font-medium text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
            {approval.threadId ? "Thread permission" : "Approval request"}
          </p>
        {/if}
      </RequestHeader>
    </header>
    {#if approval.routineTitle}<p class="px-4 pt-1 text-sm/5 text-zinc-500 sm:text-xs/5 dark:text-zinc-400">
        From {approval.routineKind === "trigger" ? "event trigger" : "routine"} “{approval.routineTitle}”{#if approval.parked}{" "}·
          Your decision starts a new run{/if}
      </p>{/if}
    <h3
      id="{id}-title"
      class="px-4 pt-1 text-base/6 font-medium text-pretty wrap-anywhere text-zinc-950 sm:text-sm/6 dark:text-white"
    >
      {#if desktop}
        {approval.status === "pending" ? "Allow desktop access?" : "Desktop access"}
      {:else}
        {approval.action}
      {/if}
    </h3>
    {#if approval.botProposal}
      <CreateBotPreview proposal={approval.botProposal} class="px-4 pt-3" />
    {:else if approval.fields.length > 0}
      <dl class={["grid min-w-0 gap-2 px-4 pt-2 text-base/6 sm:text-sm/6", desktop && "@container"]}>
        {#each approval.fields as field, index (index)}
          {@const path = /path|ref|directory|branch/i.test(field.label)}
          {@const long = field.value.includes("\n") || field.value.length > 50}
          <RequestField
            label={field.label || "Detail"}
            stacked={!!desktop || long}
            class={desktop && "@min-[24rem]:grid-cols-[6rem_minmax(0,1fr)]"}
          >
            {#if path}<code class="font-mono wrap-anywhere">{field.value}</code>
            {:else if desktop && field.label !== "Task"}<bdi class="whitespace-pre-wrap">{field.value}</bdi>
            {:else if long && permission}<LongText text={field.value} />
            {:else if long}<RequestText text={field.value} />
            {:else}{field.value}{/if}
          </RequestField>
        {/each}
      </dl>
    {/if}
    {#if approval.threadId && settings.moduleEnabled("threads")}<a
        class="mx-4 mt-2 inline-block text-sm text-zinc-500 underline focus-ring sm:text-xs dark:text-zinc-400"
        href="/threads/{approval.threadId}">Open thread</a
      >{/if}

    {#if desktop && approval.status === "pending" && onanswer}
      <DesktopApprovalActions
        {botName}
        rule={singleRequest ? undefined : desktop}
        busy={!!answering}
        {onanswer}
        class="px-4 py-3"
      />
    {:else if !permission && editing && open}
      <form
        class="grid gap-2 px-4 pt-3"
        onsubmit={(event) => {
          event.preventDefault();
          if (draft.trim()) onanswer?.({ approve: false, edited: draft.trim() });
        }}
      >
        <label for="{id}-edit" class="sr-only">Your version</label>
        <Textarea id="{id}-edit" name="edited" bind:element={editor} bind:value={draft} rows={4} maxlength={32000} />
        <div class="flex justify-end gap-2 pb-3">
          <Button size="sm" variant="ghost" onclick={() => (editing = false)}>Cancel</Button>
          <Button size="sm" type="submit" variant="primary" disabled={!draft.trim()}>Send edits</Button>
        </div>
      </form>
    {:else}
      {#if approval.status === "pending" && onanswer}
        <div class="flex min-h-16 flex-wrap items-center justify-end gap-2 px-4 pt-3 pb-3 sm:min-h-13">
          <Button
            size="sm"
            variant="ghost"
            disabled={!open}
            loading={answering === "discard"}
            onclick={() => onanswer({ approve: false })}>{approval.threadId ? "Deny" : "Discard"}</Button
          >
          {#if !approval.threadId}<Button size="sm" disabled={!open} loading={answering === "edit"} onclick={edit}
              >Edit</Button
            >{/if}
          {#if !singleRequest && !approval.threadId && approval.ruleOptions?.length}
            <DropdownMenu label="Always allow an action">
              {#snippet trigger(props)}<Button {...props} size="sm" disabled={!open}>Always allow…</Button>{/snippet}
              {#each approval.ruleOptions as rule (rule.id)}
                <MenuItem onselect={() => onanswer({ approve: true, ruleOptionId: rule.id })}
                  ><span class="wrap-anywhere whitespace-normal">Always allow {rule.label}</span></MenuItem
                >
              {/each}
            </DropdownMenu>
          {/if}
          <Button
            size="sm"
            variant="primary"
            disabled={!open}
            loading={answering === "approve"}
            onclick={() => onanswer({ approve: true })}>{approval.threadId ? "Allow once" : "Approve"}</Button
          >
        </div>
      {:else}
        <p
          role="status"
          class="flex min-h-16 items-center gap-1.5 px-4 pt-3 pb-3 text-sm/5 text-zinc-500 sm:min-h-13 sm:text-xs/5 dark:text-zinc-400"
        >
          {#if approval.status === "approved"}<Icon
              name="check"
              class="size-4 text-emerald-600 dark:text-emerald-400"
            />{/if}
          {outcome[approval.status]}
          {#if desktop && approval.status === "approved"}
            <a class="underline underline-offset-2 focus-ring" href="/bots/{approval.askedBy}?rule">Manage rules</a>
          {/if}
        </p>
      {/if}
    {/if}
  </ChatCard>
{/if}
