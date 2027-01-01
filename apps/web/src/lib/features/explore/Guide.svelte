<script module lang="ts">
  import { createContext } from "svelte";
  import type { ExploreTask } from "./catalog.ts";
  import type { GuideHint as Hint } from "./guide-steps.ts";

  export const [useGuide, provideGuide] = createContext<{
    readonly task: ExploreTask | undefined;
    readonly start: Hint | undefined;
    select(task: ExploreTask | undefined): void;
  }>();
</script>

<script lang="ts">
  import { navigating, page } from "$app/state";
  import { newThreadDraftTarget } from "@canopy/domain/composer-drafts";
  import type { Snippet } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { webDrafts } from "#lib/features/drafts/local.svelte.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { startingPath, threadCreations } from "#lib/features/threads/thread-creation.svelte.ts";
  import type { ThreadState } from "#lib/features/threads/thread-state.svelte.ts";
  import GuideHint from "./GuideHint.svelte";
  import { guideRoute } from "./guide-route.ts";
  import { connectionHint, destinationHint, moduleHint, scheduleHint, startHint } from "./guide-steps.ts";
  import { watchControls, type GuideSurface } from "./guide-targets.ts";
  import { draftHint, matchesGuideDraft, resultHint } from "./guide.ts";

  let { children, class: className }: { children: Snippet; class?: ClassValue } = $props();
  const gateway = useGatewayCapabilities();
  const settings = useSettings();
  const tipsEnabled = $derived(settings.tipsEnabled);
  let task = $state.raw<ExploreTask>();
  let surface = $state.raw<GuideSurface>();
  let entered = $state(false);
  let endOnClose = $state(false);
  let botId = $state("");
  let requestId = $state("");
  let view = $state.raw<ThreadState>();

  function select(next?: ExploreTask) {
    task = next && tipsEnabled ? next : undefined;
    requestId = "";
    view = undefined;
    surface = undefined;
    entered = false;
    endOnClose = false;
    botId = "";
  }

  provideGuide({
    get task() {
      return task;
    },
    get start() {
      return place === "example" && !surface?.modal ? hint : undefined;
    },
    select,
  });

  $effect(() => {
    void gateway?.clientPreferencesScope;

    return () => select();
  });

  $effect(() => {
    if (!task) return;

    if (!tipsEnabled) return select();

    return watchControls((next) => (surface = next));
  });

  // Preserve the draft identity while editing. Keeping an existing draft goes to bare New thread.
  const place = $derived.by(() => {
    if (!task || page.error) return;
    const url = page.shallow?.url ?? page.url;
    const { pathname, searchParams } = url;
    const route = guideRoute(task, url, entered, page.route.id);

    if (route || task.destination || page.shallow) return route;

    if (pathname === "/threads/new") {
      // The gateway can accept and clear this draft before the progress route has loaded.
      if (requestId && navigating.to?.url.pathname === startingPath(requestId)) return "starting";

      void webDrafts.generation;
      void webDrafts.version;
      const draft = webDrafts.local.get(newThreadDraftTarget)?.draft?.content;

      if (!draft?.clientRequestId) return;

      if (
        requestId
          ? draft.clientRequestId === requestId
          : searchParams.get("setup") === "1" && matchesGuideDraft(task, draft.text)
      )
        return "draft";
    }

    if (!requestId) return;

    if (page.route.id === "/threads/starting/[requestId]" && page.params.requestId === requestId) return "starting";

    const id = page.params.threadId;

    if (id && page.route.id === "/threads/[threadId]" && threadCreations.forThread(id)?.requestId === requestId)
      return "thread";
  });

  $effect(() => {
    if (!task) return;

    if (!place) return select();

    if (place === "example") {
      requestId = "";
      entered = false;
      endOnClose = false;
      botId = "";
    } else if (place === "destination") {
      if (task.id !== "slack-bot" || surface?.controls.has("slack-connected")) entered = true;
    } else if (place === "bot" || place === "messengers") {
      const current = page.params.botId;

      if (botId && current !== botId) return select();

      if (current) botId = current;
    } else if (place === "draft")
      requestId = webDrafts.local.get(newThreadDraftTarget)?.draft?.content?.clientRequestId ?? "";
  });

  $effect(() => {
    if (place !== "thread") return;
    const id = page.params.threadId;

    if (!id) return;
    let active = true;

    // The page already owns this live view. Keep the timeline code out of the initial shell.
    void import("#lib/features/threads/thread-views.ts").then(
      ({ threadViews }) => {
        if (active) view = threadViews.peek(id)?.view;
      },
      () => {
        if (active) select();
      },
    );

    return () => {
      active = false;
      view = undefined;
    };
  });

  $effect(() => {
    if (!view) return;
    const first = view.ownTurns[0];

    if (
      view.ownTurns.length > 1 ||
      first?.withdrawn ||
      first?.rewindId ||
      view.thread?.status === "archived" ||
      view.thread?.status === "failed" ||
      (first && ["interrupted", "cancelled", "failed"].includes(first.status))
    )
      select();
  });

  // Both save and cancel leave the editor. Pairing has its own confirmation before returning to Settings.
  $effect(() => {
    if (!surface) return;
    const controls = surface.controls;

    if (place === "bot" && controls.has("bot-started")) return select();

    if (place !== "destination") return;

    if (task?.id === "phone") {
      if (controls.has("phone-paired")) endOnClose = true;
      else if (endOnClose && (controls.has("phone-pair") || controls.has("phone-enable"))) select();
    } else if (page.url.pathname === "/automations") {
      if (controls.has("workflow-tabs") || controls.has("schedule-once") || controls.has("schedule-repeat"))
        endOnClose = true;
      else if (endOnClose && controls.has("automations-list")) select();
    }
  });

  const hint = $derived.by((): Hint | undefined => {
    if (!task || !surface || !tipsEnabled) return;

    const { controls, modal } = surface;

    switch (place) {
      case "example":
        if (!modal) return startHint(task, controls);

        if (controls.has("draft-keep"))
          return {
            step: 1,
            text: "Choose Keep draft to keep your unsent work. Replace draft discards it.",
            target: controls.get("draft-keep"),
          };

        return;
      case "modules":
        return moduleHint(task, controls);
      case "connection":
        return connectionHint(task, controls);
      case "destination":
      case "messengers":
      case "bot": {
        if (!task.destination) return;
        const next = destinationHint(task, controls);

        if (next || modal) return next;

        if (place === "messengers")
          return { step: 3, text: "Choose a bot on this computer to review its message routes." };

        if (place === "bot") return { step: 3, text: "Write your first message here. Review it before you send it." };

        return;
      }

      case "review":
        if (!modal)
          return {
            step: 3,
            text: controls.has("pr-summary")
              ? "Choose Summary to check the test results and reviews."
              : "Check the test results and reviews. Open Code to inspect the changes.",
            target: controls.get("pr-summary") ?? controls.get("pr-checks"),
          };

        return;
      case "draft": {
        if (modal || task.destination) return;
        const material = controls.get("draft-files") ?? controls.get("draft-material");
        const send = controls.get("draft-send");

        return {
          step: 2,
          text: draftHint(task, Boolean(send && !material)),
          target: material ?? send,
        };
      }

      case "starting":
        if (!modal) return { step: 3, text: "Check the preparation steps here. If setup fails, return to the draft." };

        return;
      case "thread":
        if (modal) {
          const schedule = scheduleHint(controls);

          if (schedule) return { ...schedule, step: 3 };

          return;
        }

        return resultHint(view, controls);
    }
  });

  const target = $derived(hint?.target);

  $effect(() => {
    const current = target;

    if (!current) return;
    current.setAttribute("data-guide-current", "");

    return () => current.removeAttribute("data-guide-current");
  });
</script>

<div class={className}>{@render children()}</div>
{#if hint && (place !== "example" || surface?.modal)}
  {#key surface?.modal}
    <GuideHint
      {hint}
      modal={surface?.modal}
      numberedDialog={task?.id === "skill" && !!surface?.modal && surface.controls.has("library-steps")}
      onend={() => select()}
    />
  {/key}
{/if}
