<script lang="ts">
  import { browser } from "$app/env";
  import { page } from "$app/state";
  import { tick, untrack } from "svelte";
  import { CANOPY_VERSION } from "@canopy/domain/release/version";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import TaskDraft from "#lib/features/onboarding/TaskDraft.svelte";
  import { matchesSettingsSection, webSettingsSections } from "#lib/features/settings/sections.ts";
  import { useSettings } from "#lib/features/settings/settings-state.svelte.ts";
  import { devicePreferences } from "#lib/features/settings/device-preferences.svelte.ts";
  import { navigationHelp, navigationStatus } from "./navigation-help.ts";
  import ButtonLink from "#lib/shared/ui/ButtonLink.svelte";
  import Disclosure from "#lib/shared/ui/Disclosure.svelte";
  import IconButton from "#lib/shared/ui/IconButton.svelte";
  import Textarea from "#lib/shared/ui/Textarea.svelte";
  import TextLink from "#lib/shared/ui/TextLink.svelte";
  import { taskHref } from "./catalog.ts";
  import { commonQuestions, glossary, helpResult } from "./help.ts";
  import { asksAboutCapabilities, intentWords } from "./intent.ts";
  import { useExploreSetup } from "./setup.svelte.ts";
  import MessageCheck from "./MessageCheck.svelte";
  import { requestKey, takeCheckRequest } from "./check-request.ts";
  import {
    asksForMessageCheck,
    checkQuestion,
    readTiming,
    requestedSource,
    requestedTiming,
    sources,
  } from "./message-check.ts";

  let { project, question = $bindable() }: { project: string | undefined; question: string } = $props();

  const setup = useExploreSetup();
  const settings = useSettings();
  const capabilities = useGatewayCapabilities();
  let input = $state<HTMLTextAreaElement>();
  let answerPanel: HTMLElement;
  const query = $derived(question.trim().replace(/\s+/gu, " "));
  const check = $derived(asksForMessageCheck(query));

  let initialQuestion = $state("");
  let lostRequest = $state(false);
  const checkRoute = $derived(page.url.searchParams.get("help") === "messages" ? page.url.search : "");
  const requested = $derived(page.url.searchParams.get("source") ?? "");

  const source = $derived(
    question === initialQuestion && sources(requested).length ? requested : requestedSource(query),
  );

  // A new link has its own ID, even when source and timing match the previous request.
  // Closing a settings overlay can replace page.url without changing the route.
  $effect(() => {
    if (!checkRoute) {
      initialQuestion = "";
      lostRequest = false;

      return;
    }

    const params = new URLSearchParams(checkRoute);
    const id = requestKey(params);

    const text = id
      ? takeCheckRequest(
          id,
          untrack(() => capabilities?.clientPreferencesScope),
        )
      : checkQuestion(readTiming(params));

    lostRequest = !text;
    initialQuestion = text ?? "";
    question = text ?? "";
  });

  $effect(() => {
    void capabilities?.clientPreferencesScope;

    return () => {
      if (untrack(() => check || initialQuestion)) {
        question = initialQuestion = "";
        lostRequest = true;
      }
    };
  });

  const words = $derived(
    intentWords(query).filter((word) => !["use", "change", "open", "find", "settings", "set"].includes(word)),
  );

  const general = $derived(
    !words.length ||
      asksAboutCapabilities(query) ||
      /^(features|capabilities|tools|available|connections|connected|here|possible|ready)$/.test(words.join(" ")),
  );

  const answer = $derived(helpResult(query));
  const control = $derived(general ? undefined : navigationHelp(query));
  const links = $derived(check || control ? [] : general ? setup.examples : answer.examples);

  const sections = $derived(
    general || check || control || links.length || answer.text
      ? []
      : webSettingsSections(settings.enabledModules, capabilities)
          .filter((section) => matchesSettingsSection(section, words.join(" ")))
          .slice(0, 3),
  );

  const client = $derived(browser && window.canopyDesktop ? "desktop" : "web");

  const message = $derived(
    [
      `Help me use Canopy ${client} ${CANOPY_VERSION}. Explain the next step in plain language. Verify settings with find_canopy_settings if available. Do not change anything.`,
      setup.summary,
      query || "What can you do for me with this setup?",
    ].join("\n\n"),
  );

  async function showAnswer(text: string) {
    if (text) lostRequest = false;
    question = text;
    await tick();
    answerPanel.focus({ preventScroll: true });
    input?.scrollIntoView({ block: "start" });
  }

  function clearQuestion() {
    question = "";
    input?.focus();
  }

  function handleKey(event: KeyboardEvent) {
    if (event.isComposing || event.shiftKey) return;

    if (event.key === "Enter") {
      event.preventDefault();
      void showAnswer(question);
    } else if (event.key === "Escape" && question) {
      event.preventDefault();
      event.stopPropagation();
      clearQuestion();
    }
  }
</script>

<div class="grid min-w-0 grid-cols-1 gap-6 text-base/6 wrap-anywhere sm:text-sm/6">
  <header class="grid min-w-0 grid-cols-1 gap-4">
    <h1 class="text-2xl font-semibold tracking-tight text-balance">What can Canopy do for me?</h1>
    <div class="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-1">
      <Textarea
        aria-label="Ask about Canopy"
        placeholder="How do I use Canopy on my phone?"
        bind:element={input}
        bind:value={question}
        autocomplete="off"
        maxlength={500}
        rows={2}
        resize={false}
        enterkeyhint="go"
        oninput={() => (lostRequest = false)}
        onkeydown={handleKey}
        class="field-sizing-content max-h-40 min-h-10 scroll-mt-5"
      />
      <div class={["pt-0.5", !question && "invisible"]}>
        <IconButton icon="x-mark" label="Clear question" onclick={clearQuestion} />
      </div>
    </div>
  </header>

  <section
    bind:this={answerPanel}
    tabindex="-1"
    class="grid min-w-0 grid-cols-1 gap-2 outline-none"
    aria-label="Answer"
  >
    {#if lostRequest && !query}
      <p role="status">This tab no longer has your request. Enter it again to review the schedule.</p>
    {:else if check}
      {#key JSON.stringify([capabilities?.clientPreferencesScope, project, source, checkRoute])}
        <MessageCheck {project} {source} request={question.trim()} timing={requestedTiming(query)} />
      {/key}
    {:else if control}
      <div role="status" class="grid gap-2">
        <h2 class="text-base/6 font-medium">{control.title}</h2>
        {#if !settings.loaded}
          <p>Checking settings…</p>
        {:else if control.threads && !settings.moduleEnabled("threads")}
          <p>
            Turn on Threads in <TextLink href="/settings/general#topic-modules">Settings</TextLink> to use this option.
          </p>
        {:else if control.openToday}
          <p>Find your priorities, pending decisions and upcoming tasks in Today.</p>
          <div><TextLink href="/today">Open Today</TextLink></div>
        {:else}
          {@const status = navigationStatus(
            control,
            devicePreferences.viewLoaded ? devicePreferences.view : undefined,
            settings.user.general?.tipsAndExamples,
            "web",
          )}
          <p>{status.text}</p>
          {#if status.target}
            <div>
              <TextLink href={`/settings/appearance?locate=${status.target}#topic-navigation`}>Show me where</TextLink>
            </div>
          {/if}
        {/if}
      </div>
    {:else}
      <div role="status">
        {#if general}
          <p>{setup.summary}</p>
          {#if setup.checking}<p class="text-muted">Checking connected accounts…</p>
          {:else if setup.accessUnavailable}<p>
              Canopy couldn’t check all accounts. <TextLink href="/connectors">Check connections</TextLink>
            </p>{/if}
        {:else if answer.text}
          <p>{answer.text}</p>
        {:else if sections.length}
          <p>Look in these settings.</p>
        {:else}
          <p>No matching guide. Try different words or ask an agent below.</p>
        {/if}
      </div>
      {#if general && setup.suggestSetup}
        <div><ButtonLink href="/setup">Set up an agent</ButtonLink></div>
      {/if}
      {#if links.length || sections.length}
        <ul>
          {#each links as task (task.id)}
            {@const dest = task.destination}
            {@const target =
              project ?? (!task.destination && task.connector ? setup.onlyProject(task.connector) : undefined)}
            {@const direct =
              !general &&
              dest &&
              (!dest.module || settings.moduleEnabled(dest.module)) &&
              capabilities?.confirms(dest.href.split(/[?#]/)[0] ?? "")
                ? dest
                : undefined}
            <li>
              <TextLink
                href={direct?.href ?? taskHref(task.id, target)}
                class="inline-flex min-h-9 items-center pointer-coarse:min-h-12">{direct?.label ?? task.title}</TextLink
              >
            </li>
          {/each}
          {#each sections as section (section.href)}
            <li>
              <TextLink href={section.href} class="inline-flex min-h-9 items-center pointer-coarse:min-h-12"
                >Open {section.label} settings</TextLink
              >
            </li>
          {/each}
        </ul>
      {/if}
      {#if general && setup.suggestInbox}
        <p class="text-muted">
          Connect email to <TextLink href={taskHref("inbox", project)}>find messages that need a reply</TextLink>.
        </p>
      {/if}
    {/if}
    {#if !lostRequest || query}
      {#key query}
        <Disclosure summaryClass="py-2 font-medium">
          {#snippet summary()}Ask an agent in a thread{/snippet}
          <div class="grid min-w-0 gap-2">
            <p class="text-muted">Review the question and setup details before sending.</p>
            <p class="whitespace-pre-line">{message}</p>
            <TaskDraft {message} projectRequired={false} />
          </div>
        </Disclosure>
      {/key}
    {/if}
  </section>
  <section class="border-t border-divider pt-5">
    <h2 class="mb-2 text-base/6 font-semibold">Common questions</h2>
    <ul class="-mx-2">
      {#each commonQuestions.filter((item) => item !== query) as questionText (questionText)}
        <li>
          <button
            type="button"
            class="min-h-10 w-full rounded-md px-2 py-2 text-left focus-ring hover:bg-zinc-950/5 dark:hover:bg-white/5 pointer-coarse:min-h-12"
            onclick={() => void showAnswer(questionText)}>{questionText}</button
          >
        </li>
      {/each}
    </ul>
  </section>
  <Disclosure summaryClass="py-2 font-medium">
    {#snippet summary()}Canopy terms{/snippet}
    <dl class="grid gap-x-4 gap-y-1 @md:grid-cols-[auto_1fr] @md:gap-y-3">
      {#each glossary as [name, meaning] (name)}
        <dt class="font-medium">{name}</dt>
        <dd class="text-muted">{meaning}</dd>
      {/each}
    </dl>
  </Disclosure>
</div>
