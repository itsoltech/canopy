import { useState } from "react";
import * as Linking from "expo-linking";
import {
  useConnectorForm,
  useConnectorResource,
  type ConnectorFormProps,
  type ConnectorSetupGuard,
} from "./useConnectorForm";
import type { connectors } from "@canopy/contracts";
import { Button, Field, Notice } from "../../ui/components";
import { SettingsGroup, SettingChoice, SettingToggle } from "./SettingsGroup";
import { SettingsValue } from "./SettingsValue";
import { ResourceState } from "./resource";
import { SettingsDisclosure } from "./SettingsDisclosure";
import { DEFAULT_OAUTH_REDIRECT_URL } from "@canopy/domain/oauth-return";
import { copyText } from "../viewers/useCopyText";
import { ConnectorSignInReturn } from "./ConnectorSignInReturn";
import { ConnectorSecretHeaders } from "./ConnectorSecretHeaders";
import { DiscoveryHint } from "../explore/DiscoveryHint";

export function ConnectorForm(props: ConnectorFormProps) {
  const { type, account, setup, onSaved } = props;

  const form = useConnectorForm(props);

  const {
    resource,
    name,
    url,
    authKind,
    token,
    setToken,
    headers,
    setHeaders,
    replace,
    setReplace,
    scope,
    setScope,
    binding,
    saved,
    waiting,
    error,
    method,
    save,
  } = form;

  const signIn = setup && waiting ? "Restart sign-in" : "Sign in";
  const needsApp = !!method?.oauthAppRequired && !type.oauthAppSet;

  return (
    <ResourceState resource={resource}>
      {!setup && (
        <DiscoveryHint
          stage={1}
          text={
            waiting
              ? "Finish signing in with your service. Return here to check account access."
              : needsApp
                ? "Register the app before signing in. Check which permissions your service requests."
                : "Check the account and permissions before connecting. Enter credentials only in the setup form."
          }
        />
      )}
      {!setup && <AccountFields type={type} form={form} />}
      {(!setup || (!!type.url && (authKind === "headers" || needsApp))) && <ConnectorSetup method={method} />}
      {authKind === "oauth" ? (
        <SettingsDisclosure
          key={method?.authKind}
          title={method?.oauthAppRequired ? "OAuth app and scopes" : "Advanced options"}
          initiallyOpen={needsApp}
        >
          <Field label="OAuth scopes" value={scope} onChangeText={setScope} placeholder={method?.scopePlaceholder} />
          {method?.scopeDescription ? <Notice>{method.scopeDescription}</Notice> : null}
          {(!setup || !type.oauthAppSet) && <ConnectorOAuthApp type={type} method={method} setup={setup} />}
        </SettingsDisclosure>
      ) : (
        <ConnectorCredentials
          existing={!!account && !setup}
          method={method}
          replace={replace}
          setReplace={setReplace}
          token={token}
          setToken={setToken}
          headers={headers}
          setHeaders={setHeaders}
        />
      )}
      {error ? <Notice error>{error}</Notice> : null}
      <Button
        variant={setup && waiting ? "secondary" : "primary"}
        title={authKind === "oauth" ? signIn : setup ? "Add token" : "Save account"}
        busy={resource.busy}
        disabled={
          setup?.disabled ||
          (!!setup && authKind === "headers" && !token.trim() && !headers.trim()) ||
          !name.trim() ||
          !url.trim() ||
          (authKind === "oauth" ? needsApp : !!method?.tokenRequired && replace && !token.trim())
        }
        onPress={() => void save()}
      />
      {waiting && saved && (
        <ConnectorSignInReturn
          accountId={saved.id}
          binding={binding}
          guard={setup}
          onComplete={(result) => onSaved(result.alreadyConnected)}
        />
      )}
    </ResourceState>
  );
}

function AccountFields({ type, form }: { type: connectors.ConnectorType; form: ReturnType<typeof useConnectorForm> }) {
  const { name, setName, url, setUrl, transport, setTransport, authKind, setAuth, setHeaders, setToken, setScope } =
    form;

  return (
    <>
      <Field label="Account name" value={name} maxLength={80} onChangeText={setName} />
      {(!type.url || type.id === "custom") && (
        <Field
          label="Remote MCP endpoint"
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          autoCorrect={false}
        />
      )}
      {type.id === "custom" && (
        <SettingChoice
          title="Transport"
          value={transport}
          options={[
            { value: "http", label: "Streamable HTTP" },
            { value: "sse", label: "SSE" },
          ]}
          onChange={setTransport}
        />
      )}
      {type.authKinds.length > 1 && (
        <SettingChoice
          title="Authentication"
          value={authKind}
          options={type.authKinds.map((value) => ({
            value,
            label: type.authMethods.find((m) => m.authKind === value)?.label || value,
          }))}
          onChange={(value) => {
            setAuth(value);
            setToken("");
            setHeaders("");
            setScope(type.authMethods.find((m) => m.authKind === value)?.defaultScope || "");
          }}
        />
      )}
    </>
  );
}

function ConnectorSetup({ method }: { method?: connectors.ConnectorAuthMethod }) {
  return (
    <>
      {method?.description ? <Notice>{method.description}</Notice> : null}
      {method?.steps.map((step, index) => (
        <SettingsValue key={index} title={`Step ${index + 1}`} value={step} />
      ))}
      {method?.setupUrl && (
        <Button
          title={method.setupLabel || "Open setup instructions"}
          onPress={() => void Linking.openURL(method.setupUrl)}
        />
      )}
    </>
  );
}

function ConnectorCredentials({
  existing,
  method,
  replace,
  setReplace,
  token,
  setToken,
  headers,
  setHeaders,
}: {
  existing: boolean;
  method?: connectors.ConnectorAuthMethod;
  replace: boolean;
  setReplace: (v: boolean) => void;
  token: string;
  setToken: (v: string) => void;
  headers: string;
  setHeaders: (v: string) => void;
}) {
  return (
    <>
      {existing && <SettingToggle title="Replace saved credentials" value={replace} onChange={setReplace} />}
      {replace && (
        <>
          <Field
            label={method?.tokenLabel || "Token"}
            secureTextEntry
            autoComplete="off"
            spellCheck={false}
            value={token}
            onChangeText={setToken}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <SettingsDisclosure title="Custom secret headers">
            <ConnectorSecretHeaders value={headers} onChange={setHeaders} />
          </SettingsDisclosure>
        </>
      )}
      <Notice>
        {method?.tokenDescription || "Saved credentials are never shown again. Leave replacement off to keep them."}
      </Notice>
    </>
  );
}

function ConnectorOAuthApp({
  type,
  method,
  setup,
}: {
  type: connectors.ConnectorType;
  method?: connectors.ConnectorAuthMethod;
  setup?: ConnectorSetupGuard | undefined;
}) {
  const resource = useConnectorResource(setup);
  const [clientId, setId] = useState("");
  const [secret, setSecret] = useState("");

  const [issuer, setIssuer] = useState(
    type.id === "slack" ? "https://mcp.slack.com" : type.id === "github" ? "https://github.com/login/oauth" : "",
  );

  return (
    <SettingsGroup
      title={type.oauthAppSet ? "Replace OAuth app" : "Registered OAuth app"}
      description={
        type.oauthAppSet
          ? "Saving replaces the OAuth app for every account of this connector type."
          : method?.oauthAppRequired
            ? "Register an OAuth app to sign in."
            : "Only needed when the server does not accept automatic registration."
      }
    >
      <ResourceState resource={resource}>
        {setup && <Notice>All accounts of this type use the same OAuth app.</Notice>}
        {method?.appManifest ? (
          <Button title="Copy Slack app manifest" onPress={() => void copyText(method.appManifest)} />
        ) : null}
        {method?.appCreateUrl && (
          <Button title="Create OAuth app" onPress={() => void Linking.openURL(method.appCreateUrl)} />
        )}
        <SettingsValue title="Redirect URL" value={method?.redirectUrl || DEFAULT_OAUTH_REDIRECT_URL} />
        {type.id !== "slack" && (
          <Field
            label="Authorization server issuer"
            value={issuer}
            onChangeText={setIssuer}
            autoCapitalize="none"
            autoCorrect={false}
          />
        )}
        <Field label="Client ID" value={clientId} onChangeText={setId} autoCapitalize="none" autoCorrect={false} />
        <Field
          label="Client secret (optional)"
          value={secret}
          onChangeText={setSecret}
          secureTextEntry
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Button
          title="Save OAuth app"
          busy={resource.busy}
          disabled={setup?.disabled || !clientId.trim() || !issuer.trim()}
          onPress={() =>
            void resource
              .run(async (api) => {
                if (setup) await setup.verify(api);

                return api.saveConnectorOAuthApp({ connectorType: type.id, clientId, clientSecret: secret, issuer });
              }, "OAuth app saved.")
              .then((result) => {
                if (result) setSecret("");
              })
          }
        />
      </ResourceState>
    </SettingsGroup>
  );
}
