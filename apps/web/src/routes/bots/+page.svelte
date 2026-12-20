<script lang="ts">
  import { usePageTitle } from "#lib/page-title.svelte.ts";
  import Crumb from "#lib/features/navigation/Crumb.svelte";
  import TopBar from "#lib/features/navigation/TopBar.svelte";
  import { onMount, untrack } from "svelte";
  import { goto } from "$app/navigation";
  import { navigating, page } from "$app/state";
  import { create } from "@bufbuild/protobuf";
  import { bots, ui } from "@canopy/contracts";
  import { nodeRef, splitId } from "@canopy/domain/computers";
  import { requestJson } from "#lib/shared/http.ts";
  import { decode, encode } from "#lib/shared/wire.ts";
  import { instanceKeyOf } from "#lib/features/providers/instances.ts";
  import { useModelCatalog } from "#lib/features/models/model-catalog.svelte.ts";
  import { useOverview } from "#lib/features/overview/overview-state.svelte.ts";
  import { botCreationInstances } from "#lib/features/bots/live.ts";
  import { lastOpenedBot } from "#lib/features/bots/last-opened.ts";
  import { restoreViewPage } from "#lib/features/navigation/drawer-hold.ts";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import RoomEditor from "#lib/features/bot-rooms/RoomEditor.svelte";
  import { roomHref } from "#lib/features/bot-rooms/api.ts";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import CreateBotWizard, { type CreateBotDraft } from "#lib/features/bots/wizard/CreateBotWizard.svelte";
  import type { GenerateDraftMascot } from "#lib/features/bots/wizard/draft.ts";
  import { generateBotMascot } from "#lib/features/bots/wizard/generate-mascot.ts";
  import Button from "#lib/shared/ui/Button.svelte";
  import CenteredContent from "#lib/shared/ui/CenteredContent.svelte";
  import Spinner from "#lib/shared/ui/Spinner.svelte";

  const LOAD_ERROR = "Could not load bots and provider instances. Try again.";
  const LINKED_RESTORE_WAIT_MS = 10_000;
  let instances = $state.raw<ui.ProviderInstance[]>([]);
  let existing = $state.raw<bots.ListBotsResponse>();
  let open = $state(false);
  let restore = $state<"pending" | "opening" | "finished">("pending");
  let loaded = $state(false);
  let error = $state("");
  let loading = $state(true);
  let loadingBots = $state(true);
  let request = 0;
  const overview = useOverview();
  const catalogs = useModelCatalog();
  const capabilities = useGatewayCapabilities();

  const canCreateRoom = $derived(
    capabilities?.verified &&
      capabilities.independentBotGroups &&
      capabilities.methods?.includes("CreateBotRoom") === true,
  );

  const creatingRoom = $derived(canCreateRoom && page.url.searchParams.get("create") === "room");

  const availableInstances = $derived([
    ...new Map(
      [
        ...instances,
        ...overview.workers.flatMap((worker) =>
          worker.providerInstances
            .filter((p) => !instances.some((i) => instanceKeyOf(i) === instanceKeyOf(p)))
            .map((p) =>
              create(ui.ProviderInstanceSchema, {
                harness: p.harness,
                id: p.id,
                label: p.label,
                kind: p.kind,
                accentColor: p.accentColor,
              }),
            ),
        ),
      ].map((i) => [instanceKeyOf(i), i]),
    ).values(),
  ]);

  const options = $derived(botCreationInstances(availableInstances, [...catalogs.workers.values()], overview.workers));

  const status = $derived(
    error ? "error" : loading ? "loading" : loaded && options.every((i) => !i.models.length) ? "setup" : undefined,
  );

  const requestId = crypto.randomUUID();

  const availabilityVersion = $derived(
    `${overview.resyncs}:${overview.workers
      .map((worker) => `${worker.id}:${worker.configVersion}:${worker.appliedVersion}`)
      .join(",")}`,
  );

  const creatingFromLink = $derived(page.url.searchParams.get("create") === "1");

  const skipRestore = $derived(
    page.route.id !== "/bots" || !!(page.url.search || page.url.hash || page.shallow || page.state.skipBotRestore),
  );

  const restoreId = $derived.by(() => {
    const scope = capabilities?.clientPreferencesScope;

    return restore === "pending" && !skipRestore && scope ? lastOpenedBot(scope) : undefined;
  });

  const refreshingLinkedBot = $derived.by(() => {
    const node = restoreId && splitId(restoreId).node;

    return !!node && existing?.refreshingComputers.some((home) => nodeRef(home.nodeId) === node);
  });

  $effect(() => {
    if (!refreshingLinkedBot) return;
    // A disconnected or slow home may never send a list update. Keep the landing usable in that case.
    const timeout = setTimeout(() => (restore = "finished"), LINKED_RESTORE_WAIT_MS);

    return () => clearTimeout(timeout);
  });

  $effect(() => {
    if (creatingFromLink) untrack(openWizard);
  });

  $effect(() => {
    if (skipRestore) restore = "finished";

    if (!restoreId || loadingBots || refreshingLinkedBot || navigating.to) return;

    const bot = existing?.bots.find((candidate) => candidate.id === restoreId && !candidate.archived);

    if (!existing || !bot || existing.unavailableComputers.some((home) => home.nodeId === bot.nodeId)) {
      restore = "finished";

      return;
    }

    restore = "opening";
    untrack(() => void reopen(bot.id));
  });

  async function reopen(botId: string) {
    try {
      await restoreViewPage(`/bots/${botId}`);
    } catch {
      // If the replacement fails, the landing page is still usable.
    } finally {
      restore = "finished";
    }
  }

  async function loadBots(current: number) {
    try {
      const list = decode(bots.ListBotsResponseSchema, await requestJson("GET", "/api/bots"));

      if (current === request) existing = list;
    } catch (cause) {
      if (current === request) existing = undefined;
      throw cause;
    } finally {
      if (current === request) loadingBots = false;
    }
  }

  async function refresh() {
    const current = ++request;
    loading = true;
    loadingBots = true;
    error = "";

    try {
      // Model catalogs stay current through the overview stream (AppShell); only the wizard's lists are read.
      const [providers, list] = await Promise.allSettled([requestJson("GET", "/api/providers"), loadBots(current)]);

      if (current !== request) return;

      if (providers.status === "rejected" || list.status === "rejected") {
        error = LOAD_ERROR;

        return;
      }

      instances = decode(ui.ListProviderInstancesResponseSchema, providers.value).instances;
      loaded = true;
    } catch {
      if (current === request) error = LOAD_ERROR;
    } finally {
      if (current === request) loading = false;
    }
  }

  function openWizard() {
    restore = "finished";
    open = true;
    void refresh();
  }

  function setWizardOpen(value: boolean) {
    open = value;

    if (!value && creatingFromLink)
      void goto("/bots", { replace: true, reset: false, state: { skipBotRestore: true } });
  }

  onMount(() => {
    return overview.subscribe((update) => {
      const { change } = update;

      if (
        change.case === "providerInstancesChanged" ||
        (restoreId && change.case === "linkedReadCompleted" && change.value === "ListBots")
      )
        void refresh();
    });
  });

  $effect(() => {
    // ConfigApplied and configuration bumps invalidate availability, including older gateways.
    void availabilityVersion;
    void capabilities?.clientPreferencesScope;
    untrack(() => void refresh());
  });

  const generateMascot: GenerateDraftMascot = (result, input, signal) => {
    const instance = availableInstances.find((i) => instanceKeyOf(i) === result.providerInstanceId);

    if (!instance) throw new Error("Provider instance is no longer available");

    return generateBotMascot(
      {
        ...input,
        provider: instance.harness,
        providerInstance: instance.id,
        workerId: result.workerId,
        model: result.model,
        effort: result.effort ?? "",
      },
      signal,
    );
  };

  async function oncreate(result: CreateBotDraft) {
    const instance = availableInstances.find((i) => instanceKeyOf(i) === result.providerInstanceId);

    if (!instance) throw new Error("Provider instance is no longer available");

    const response = decode(
      bots.GetBotResponseSchema,
      await requestJson(
        "POST",
        "/api/bots",
        encode(
          bots.CreateBotRequestSchema,
          create(bots.CreateBotRequestSchema, {
            clientRequestId: requestId,
            configuration: {
              name: result.name,
              shape: result.shape,
              color: result.color,
              provider: instance.harness,
              providerInstance: instance.id,
              workerId: result.workerId,
              model: result.model,
              effort: result.effort ?? "",
              serviceTier: result.serviceTier ?? "",
              approvalPolicy: "safe",
            },
          }),
        ),
      ),
    );

    window.dispatchEvent(new Event("bots-changed"));
    await goto(`/bots/${response.bot!.id}`);
  }

  usePageTitle(() => ["Bots"]);
</script>

<div class="flex h-full flex-col">
  <TopBar><Crumb>Bots</Crumb></TopBar>
  <CenteredContent class="max-w-md">
    {#if restoreId || restore === "opening"}
      <p class="flex items-center gap-2 text-sm text-zinc-500" role="status"><Spinner />Loading chat…</p>
    {:else}
      <div class="grid gap-4 text-center">
        <h1 class="text-xl font-semibold">Bots</h1>
        <p class="max-w-md text-base/6 text-pretty text-muted sm:text-sm/5">
          {existing?.bots.length === 0
            ? "A bot can draft emails for you without a project."
            : canCreateRoom
              ? "Chat with one bot or start a group conversation."
              : "Chat with a bot that remembers your messages and works with your connected services and agents."}
        </p>
        <div class="flex flex-wrap justify-center gap-2">
          <Button variant="primary" onclick={openWizard}>Create bot</Button>
          {#if canCreateRoom}<ButtonLink href="/bots?create=room" icon="user-group">Create group</ButtonLink>{/if}
        </div>
        <!-- All statuses share one cell and reserve their wrapped height, including when it is empty. -->
        <div class="grid text-sm text-zinc-500">
          <p
            class={["col-start-1 row-start-1", status !== "loading" && "invisible"]}
            role="status"
            aria-hidden={status !== "loading"}
          >
            Loading providers and models…
          </p>
          <p class={["col-start-1 row-start-1", status !== "setup" && "invisible"]} aria-hidden={status !== "setup"}>
            Enable a provider instance on a worker in <a href="/settings/providers" class="underline"
              >Settings → Providers</a
            >.
          </p>
          <p
            class={["col-start-1 row-start-1 text-red-500", status !== "error" && "invisible"]}
            role="alert"
            aria-hidden={status !== "error"}
          >
            {error || LOAD_ERROR}
          </p>
        </div>
      </div>
    {/if}
  </CenteredContent>
</div>
<CreateBotWizard
  bind:open={() => open, setWizardOpen}
  instances={options}
  {loading}
  loadError={error}
  onreload={() => void refresh()}
  existingNames={existing?.bots.map((b) => b.configuration?.name ?? "") ?? []}
  {oncreate}
  ongeneratemascot={capabilities?.supportsMethod("GenerateBotMascot") === false ? undefined : generateMascot}
  allowReferenceImage={capabilities?.botMascotReferenceImage ?? false}
/>

<RoomEditor
  open={creatingRoom}
  ondismiss={() => void goto("/bots", { replace: true, reset: false, state: { skipBotRestore: true } })}
  onsaved={(view) => {
    if (view.room) void goto(roomHref(view.room.id), { replace: true });
  }}
/>
