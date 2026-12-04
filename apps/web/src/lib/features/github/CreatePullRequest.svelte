<script lang="ts">
  import { tick, untrack } from "svelte";
  import { create, type MessageInitShape } from "@bufbuild/protobuf";
  import { github } from "@canopy/contracts";
  import { GITHUB_HOME, splitId } from "@canopy/domain/computers";
  import { createRequest } from "@canopy/domain/github-lifecycle";
  import { sendMutation, mutationUnconfirmed } from "@canopy/domain/github-mutations";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import MarkdownEditor from "#lib/shared/ui/MarkdownEditor.svelte";
  import Checkbox from "#lib/shared/ui/Checkbox.svelte";
  import { resizeHeightToContent, rise } from "#lib/shared/ui/motion.ts";
  import AgentDraftState from "./AgentDraftState.svelte";
  import CreatePullRequestRoute from "./CreatePullRequestRoute.svelte";
  import RepositoryAccessActions from "./RepositoryAccessActions.svelte";
  import { createDrafts } from "./create-drafts.ts";
  import { mutationRefused, mutationDetail } from "./mutation-errors.ts";
  import * as api from "./api.ts";

  let {
    threadId,
    open = $bindable(false),
    oncreated,
  }: { threadId: string; open?: boolean; oncreated: () => void } = $props();

  const id = $props.id();
  let context = $state<github.PullRequestCreateContext>();
  let selection = $state<github.GitHubRepositoryAccountResponse>();

  const initial = untrack(() => createDrafts.read(threadId));

  let title = $state(initial.title),
    body = $state(initial.body),
    draft = $state(initial.draft),
    consent = $state(initial.consent);

  let busy = $state(false),
    drafting = $state(false),
    // The fields stay once shown (written by hand, drafted or restored), even when emptied again.
    manual = $state(!!(initial.title || initial.body)),
    // Each draft remounts the fields, so the new text fades in.
    drafted = $state(0),
    error = $state(""),
    online = $state(true);

  let prepared = $state<github.PullRequestMutationRequest>();
  let receipt = $state<github.PullRequestMutationReceipt | undefined>(initial.receipt);

  $effect(() => createDrafts.save(threadId, { title, body, draft, consent, receipt }));

  const homeId = $derived(splitId(threadId).node ? `${GITHUB_HOME}~${splitId(threadId).node}` : "");
  const uncertain = $derived(!!receipt && (mutationUnconfirmed(receipt) || receipt.state === "accepted"));

  const blocked = $derived(
    busy || !online || uncertain || !context?.published || !context.accountId || !context.headRef || !context.baseRef,
  );

  // With nothing to draft from (an unpublished branch, no new commits), the fields show at once.
  const draftable = $derived(
    !!context?.published && !!context.accountId && !!context.baseRef && context.compare?.totalCommits !== 0,
  );

  const invite = $derived(!manual && !title.trim() && !body.trim() && !uncertain && (!context || draftable));

  // Invitation, placeholders and fields share one box: it eases to each one's height while the next fades in.
  const phase = $derived(drafting ? "drafting" : invite ? "invite" : `fields:${drafted}`);

  const request = (fields: MessageInitShape<typeof github.PullRequestCreateContextRequestSchema> = {}) =>
    create(github.PullRequestCreateContextRequestSchema, {
      threadId,
      repositoryName: context?.repositoryName,
      baseRef: context?.baseRef,
      ...fields,
    });

  $effect(() => {
    if (open && !context) untrack(() => void load());
  });

  $effect(() => {
    const change = () => (online = navigator.onLine);
    change();
    window.addEventListener("online", change);
    window.addEventListener("offline", change);

    return () => {
      window.removeEventListener("online", change);
      window.removeEventListener("offline", change);
    };
  });

  $effect(() => {
    if (
      prepared &&
      (prepared.title !== title ||
        prepared.body !== body ||
        prepared.draft !== draft ||
        prepared.maintainerCanModify !== consent)
    )
      prepared = undefined;
  });

  async function load(fields: MessageInitShape<typeof github.PullRequestCreateContextRequestSchema> = {}) {
    if (busy) return;
    busy = true;
    error = "";
    prepared = undefined;

    try {
      context = await api.createContext(request(fields));
      selection = await api.repositoryAccount(homeId, context.repositoryName);
    } catch (cause) {
      error = mutationDetail(cause) || "Could not check this branch. Check GitHub access, then retry.";
    } finally {
      busy = false;
    }
  }

  async function more() {
    if (!context?.nextCursor) return;
    const next = await api.createContext(request({ cursor: context.nextCursor }));

    if (context)
      context = { ...context, branches: [...context.branches, ...next.branches], nextCursor: next.nextCursor };
  }

  async function account(value: string) {
    if (!selection || !context) return;

    try {
      await api.chooseAccount(homeId, context.repositoryName, value, selection.revision);
      await load();
    } catch (cause) {
      error = mutationDetail(cause);
    }
  }

  async function agentDraft() {
    if (!context || blocked) return;
    const before = drafted;
    busy = true;
    drafting = true;
    error = "";

    try {
      const proposal = await api.agentDraft(request({ headSha: context.headSha }));
      title = proposal.title;
      body = proposal.body;
      manual = true;
      drafted++;
    } catch {
      error = "Draft was not returned. Check the thread before drafting again.";
    } finally {
      busy = false;
      drafting = false;
    }

    // The button that started the draft is gone: continue where the text now is, once it is editable.
    if (drafted !== before) await focusTitle();
  }

  async function writeManually() {
    manual = true;
    await focusTitle();
  }

  async function focusTitle() {
    await tick();
    document.getElementById(`${id}-title`)?.focus();
  }

  async function submit() {
    if (!context || blocked || !title.trim()) return;
    busy = true;
    error = "";

    try {
      if (!prepared) {
        const r = createRequest(context, crypto.randomUUID(), title, body, draft, consent);
        const p = await api.mutations.preparePullRequestMutation(r);
        prepared = { ...r, confirmationId: p.confirmationId };
      } else {
        createDrafts.save(threadId, {
          title,
          body,
          draft,
          consent,
          receipt: create(github.PullRequestMutationReceiptSchema, {
            clientRequestId: prepared.clientRequestId,
            action: "create_pr",
            state: "in_flight",
          }),
        });
        receipt = await sendMutation(api.mutations, prepared, mutationRefused, mutationDetail);

        if (receipt.state === "succeeded") {
          open = false;
          oncreated();
        } else if (receipt.state === "failed") prepared = undefined;
      }
    } catch (cause) {
      error = mutationDetail(cause);
      prepared = undefined;
    } finally {
      busy = false;
    }
  }

  async function reconcile() {
    if (!receipt) return;
    busy = true;

    try {
      receipt = await api.mutations.getPullRequestMutation({
        $typeName: "canopy.ui.v1.PullRequestMutationRequestRef",
        pullRequestId: "",
        threadId,
        clientRequestId: receipt.clientRequestId,
        clientBinding: "",
      });

      if (receipt.state === "succeeded") {
        open = false;
        oncreated();
      }
    } catch (cause) {
      error = mutationDetail(cause);
    } finally {
      busy = false;
    }
  }

  async function linkExisting() {
    const ref = receipt?.existingPullRequest;

    if (!ref || busy || !online) return;
    busy = true;

    try {
      const links = await api.pullRequests(threadId);
      await api.link(threadId, `https://github.com/${ref.repositoryName}/pull/${ref.number}`, links.revision);
      createDrafts.save(threadId, { title, body, draft, consent });
      receipt = undefined;
      open = false;
      oncreated();
    } catch (cause) {
      error = mutationDetail(cause);
    } finally {
      busy = false;
    }
  }
</script>

<Dialog bind:open title="Create pull request" size="lg" fullscreen dismissible={!busy}>
  <div class="grid min-w-0 gap-5">
    <div class="grid min-w-0 gap-2">
      <CreatePullRequestRoute
        {context}
        accounts={selection?.candidates}
        locked={busy || uncertain}
        refreshable={!busy && !uncertain && online}
        onrepository={(repositoryName) => void load({ repositoryName, baseRef: "" })}
        onbase={(baseRef) => void load({ baseRef })}
        onaccount={(value) => void account(value)}
        onrefresh={() => void load()}
        onmore={() => void more()}
      />
      {#if context?.detail}<Alert tone="warning">{context.detail}</Alert>{/if}
      {#if context && !context.accountId}<RepositoryAccessActions {homeId} onconnected={() => void load()} />{/if}
    </div>
    <div class="t-resize-height" {@attach resizeHeightToContent}>
      <div>
        {#key phase}
          <div class="grid min-w-0 gap-5" in:rise>
            {#if drafting || invite}
              <AgentDraftState
                {drafting}
                commits={context?.compare?.totalCommits}
                disabled={blocked}
                ondraft={() => void agentDraft()}
                onmanual={() => void writeManually()}
              />
            {:else}
              <div class="grid min-w-0 gap-2">
                <div class="flex items-center justify-between gap-2">
                  <label for="{id}-title" class="text-sm font-medium">Title</label>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="sparkles"
                    disabled={blocked || context?.compare?.totalCommits === 0}
                    onclick={() => void agentDraft()}>Draft with agent</Button
                  >
                </div>
                <Input id="{id}-title" name="pr-title" bind:value={title} disabled={busy || uncertain} />
              </div>
              <MarkdownEditor
                name="pr-body"
                label="Description"
                placeholder="Describe the changes in Markdown…"
                bind:value={body}
                disabled={busy || uncertain}
              />
            {/if}
          </div>
        {/key}
      </div>
    </div>
    {#if context && context.headRepositoryName !== context.repositoryName}<Checkbox
        name="maintainer-modify"
        label="Allow maintainers to modify this branch"
        bind:checked={consent}
        disabled={busy || uncertain}
      />{/if}
    {#if prepared || error || receipt?.detail || uncertain || receipt?.existingPullRequest}
      <div class="grid min-w-0 gap-2">
        {#if prepared}<Alert>
            Creates as {context?.viewerLogin} from commit
            <span class="font-mono">{prepared.headSha.slice(0, 7)}</span>. Confirm within 60 seconds.
          </Alert>{/if}
        {#if error || receipt?.detail}<Alert tone="error">{error || receipt?.detail}</Alert>{/if}
        {#if uncertain || receipt?.existingPullRequest}<div class="flex flex-wrap gap-2">
            {#if uncertain}<Button size="sm" disabled={busy || !online} onclick={() => void reconcile()}
                >Check created pull request</Button
              >{/if}
            {#if receipt?.existingPullRequest}<Button
                size="sm"
                disabled={busy || !online}
                onclick={() => void linkExisting()}
                >Link existing pull request #{receipt.existingPullRequest.number}</Button
              >{/if}
          </div>{/if}
      </div>
    {/if}
  </div>
  {#snippet footer()}
    <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
      <Checkbox name="pr-draft" label="Create as draft" bind:checked={draft} disabled={busy || uncertain} />
      <DialogActions class="max-sm:w-full">
        <Button variant="ghost" onclick={() => (open = false)} disabled={busy}>Cancel</Button><Button
          variant="primary"
          loading={busy && !drafting}
          disabled={blocked || !title.trim()}
          onclick={() => void submit()}>{prepared ? "Create pull request" : "Review pull request"}</Button
        >
      </DialogActions>
    </div>
  {/snippet}
</Dialog>
