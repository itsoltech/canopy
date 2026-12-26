<script lang="ts">
  import { create } from "@bufbuild/protobuf";
  import { connectors } from "@canopy/contracts";
  import { untrack } from "svelte";
  import type { ClassValue } from "svelte/elements";
  import { page } from "$app/state";
  import { useGatewayCapabilities } from "#lib/features/desktop/gateway-capabilities.svelte.ts";
  import { HttpError, requestJson } from "#lib/shared/http.ts";
  import { objectOf, str } from "#lib/shared/json.ts";
  import { decode } from "#lib/shared/wire.ts";
  import Alert from "#lib/shared/ui/Alert.svelte";
  import Button from "#lib/shared/ui/Button.svelte";
  import Dialog from "#lib/shared/ui/Dialog.svelte";
  import DialogActions from "#lib/shared/ui/DialogActions.svelte";
  import Field from "#lib/shared/ui/Field.svelte";
  import Input from "#lib/shared/ui/Input.svelte";
  import { rise } from "#lib/shared/ui/motion.ts";
  import Select from "#lib/shared/ui/Select.svelte";
  import AuthMethodPicker from "./AuthMethodPicker.svelte";
  import { rememberConnectorTask } from "./connector-task.ts";
  import { accountProblem } from "./connection-recovery.ts";
  import ManualReturn from "./ManualReturn.svelte";
  import OAuthFields from "./OAuthFields.svelte";
  import SetupSteps from "./SetupSteps.svelte";
  import TokenFields from "./TokenFields.svelte";

  let {
    open = $bindable(false),
    type,
    account,
    credentialsOnly = false,
    oauthCompletion,
    onsave,
    class: className,
  }: {
    open?: boolean;
    type: connectors.ConnectorType;
    account?: connectors.ConnectorAccount | undefined;
    /** A bot has already prepared the account. Keep the destination and method fixed during authorization. */
    credentialsOnly?: boolean;
    oauthCompletion?: connectors.CompleteConnectorOAuthResponse | undefined;
    onsave: (account: connectors.ConnectorAccount, alreadyConnected?: boolean) => void;
    class?: ClassValue;
  } = $props();

  const capabilities = useGatewayCapabilities();
  let savedAccount = $state(untrack(() => account));
  let name = $state(untrack(() => account?.name ?? ""));
  let endpoint = $state(untrack(() => account?.url ?? type.url));
  let transport = $state(untrack(() => account?.transport ?? "http"));
  let authKind = $state(untrack(() => account?.authKind ?? type.authKinds[0] ?? "oauth"));
  let token = $state("");
  let headerText = $state("");
  let scope = $state("");
  let waiting = $state(false);
  let busy = $state(false);
  let error = $state("");
  let appSaved = $state(untrack(() => type.oauthAppSet));
  let seenCompletion = untrack(() => oauthCompletion);
  const callback = $derived(`${page.url.origin}/api/connectors/oauth/callback`);

  const methods = $derived(
    type.authKinds.map(
      (kind) =>
        type.authMethods.find((m) => m.authKind === kind) ??
        create(connectors.ConnectorAuthMethodSchema, {
          authKind: kind,
          label: kind === "oauth" ? "Sign in with OAuth" : "Token or secret headers",
        }),
    ),
  );

  const method = $derived(methods.find((m) => m.authKind === authKind) ?? methods[0]!);

  const shared = $derived(
    account &&
      (account.allBots ||
        account.botIds.length > 1 ||
        account.allProjects ||
        account.projectIds.length ||
        account.noProject),
  );

  // The method's own scopes (Slack's manifest) are the starting value; the owner can still edit them.
  $effect(() => {
    scope = method.defaultScope;
  });

  // Match the account saved for this attempt, so another account's return cannot close this dialog.
  $effect(() => {
    if (oauthCompletion === seenCompletion) return;
    seenCompletion = oauthCompletion;
    const completed = oauthCompletion?.account;

    if (open && waiting && !oauthCompletion?.slackMessaging && completed && completed.id === savedAccount?.id)
      untrack(() => connected(completed, oauthCompletion?.alreadyConnected));
  });

  function connected(account: connectors.ConnectorAccount, alreadyConnected = false) {
    if (credentialsOnly && account.id !== savedAccount?.id) {
      error = "That code belongs to another account. Check the account and try again.";

      return;
    }

    onsave(account, alreadyConnected);
    open = false;
  }

  const ready = $derived(
    Boolean(name.trim() && endpoint) &&
      (authKind === "oauth"
        ? !method.oauthAppRequired || appSaved
        : Boolean(token.trim()) || (!method.tokenRequired && (!credentialsOnly || Boolean(headerText.trim())))),
  );

  async function connect() {
    if (busy || !ready) return;
    busy = true;
    error = "";

    // Reserve the web tab during the click so the conversation stays open for automatic and manual returns.
    let tab: Window | null = null;
    let savedForSignIn = false;

    try {
      if (credentialsOnly && authKind === "oauth" && !window.canopyDesktop) {
        tab = window.open("", "_blank");

        if (tab) {
          tab.opener = null;
          tab.document.title = "Sign in · Canopy";
          tab.document.body.textContent = "Starting sign-in…";
        }
      }

      const headers: Record<string, string> = {};

      for (const line of headerText.split("\n").filter((s) => s.trim())) {
        const colon = line.indexOf(":");

        if (colon < 1) {
          error = "A header is missing its name or separator. Use one Header-Name: value pair per line.";
          tab?.close();

          return;
        }

        headers[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
      }

      const body = {
        id: savedAccount?.id ?? "",
        connectorType: type.id,
        name,
        url: endpoint,
        transport,
        authKind,
        token: authKind === "headers" ? token : "",
        headers: authKind === "headers" ? headers : {},
        replaceCredentials: true,
        expectedRevision: savedAccount?.revision.toString() ?? "0",
      };

      token = "";
      headerText = "";

      const saved = decode(
        connectors.ConnectorAccountResponseSchema,
        await requestJson("POST", "/api/connectors", body),
      ).account!;

      savedAccount = saved;
      onsave(saved);

      if (authKind === "oauth") {
        savedForSignIn = true;
        const response = objectOf(await requestJson("POST", `/api/connectors/${saved.id}/oauth`, { scope }, 65000));

        const url = str(response["authorizationUrl"]);

        if (tab?.closed) return;

        if (tab) tab.location.replace(url);
        else {
          if (!credentialsOnly) rememberConnectorTask(capabilities?.clientPreferencesScope);
          window.location.assign(url);
        }

        // Fixed redirects return through canopy://; keep the sign-in code fallback available for DCR too.
        if (window.canopyDesktop || tab) waiting = true;
      } else open = false;
    } catch (cause) {
      tab?.close();
      error = accountProblem(savedForSignIn ? "authorize" : "save", cause instanceof HttpError ? cause : undefined);
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open
  title="{account && !credentialsOnly ? 'Reconnect' : 'Connect'} {type.name}"
  description={credentialsOnly && authKind === "headers" && !method.tokenRequired
    ? "Enter a token or add secret headers under Advanced."
    : type.requirements}
  dismissible={!busy}
  class={className}
>
  <form
    class="grid gap-5"
    onsubmit={(event) => {
      event.preventDefault();
      void connect();
    }}
  >
    {#if credentialsOnly}
      <div class="grid min-w-0 text-base/6 wrap-anywhere sm:text-sm/6">
        <p class="font-medium"><bdi>{name}</bdi></p>
        <p dir="ltr" class="text-muted select-text">{endpoint}</p>
      </div>
      {#if shared}
        <Alert tone="warning"
          >Other bots or threads can use this account. Check access in Connectors before you continue.</Alert
        >
      {/if}
    {:else}
      <Field label="Account name"
        ><Input
          data-guide={waiting ? `account-${type.id}-waiting` : !ready ? `account-${type.id}-name` : undefined}
          bind:value={name}
          required
          maxlength={80}
          disabled={busy}
          placeholder="work"
        /></Field
      >
      {#if methods.length > 1}<AuthMethodPicker {methods} bind:value={authKind} disabled={busy} />{/if}
    {/if}
    {#if !credentialsOnly || type.url}
      {#key method.authKind}
        <div in:rise>
          <SetupSteps
            {method}
            documentationUrl={type.documentationUrl}
            name={type.name}
            description={credentialsOnly || methods.length === 1}
          />
        </div>
      {/key}
    {/if}
    {#if !credentialsOnly && (!type.url || type.id === "custom")}<Field label="Remote MCP endpoint"
        ><Input bind:value={endpoint} required disabled={busy} placeholder="https://mcp.example.com/mcp" /></Field
      >{/if}
    {#if !credentialsOnly && type.id === "custom"}<Field label="Transport"
        ><Select
          bind:value={transport}
          disabled={busy}
          options={[
            { value: "http", label: "Streamable HTTP" },
            { value: "sse", label: "SSE" },
          ]}
        /></Field
      >{/if}
    {#if authKind === "headers"}
      <TokenFields {method} bind:token bind:headers={headerText} disabled={busy} />
    {:else}
      <OAuthFields type={type.id} {method} {callback} bind:scope bind:appSaved disabled={busy} />
      <ManualReturn {waiting} onconnected={connected} />
    {/if}
    {#if error}<Alert tone="error">{error}</Alert>{/if}
    <DialogActions
      ><Button disabled={busy} onclick={() => (open = false)}>Cancel</Button><Button
        type="submit"
        data-guide={ready && !waiting ? `account-${type.id}-submit` : undefined}
        variant="primary"
        loading={busy}
        disabled={!ready}
      >
        {authKind === "oauth" ? "Continue to sign in" : "Connect account"}</Button
      ></DialogActions
    >
  </form>
</Dialog>
