import { useState } from "react";
import * as Linking from "expo-linking";
import * as Crypto from "expo-crypto";
import type { connectors } from "@canopy/contracts";
import { useSettingsResource, type SettingsApi } from "./resource";

export type ConnectorSetupGuard = {
  botId: string;
  disabled: boolean;
  verify: (api: SettingsApi) => Promise<void>;
  test: (api: SettingsApi, account: connectors.ConnectorAccount) => Promise<void>;
};

export type ConnectorFormProps = {
  type: connectors.ConnectorType;
  onSaved: (alreadyConnected?: boolean) => void;
} & (
  | { account?: connectors.ConnectorAccount; setup?: undefined }
  | { account: connectors.ConnectorAccount; setup: ConnectorSetupGuard }
);

export function useConnectorResource(setup?: ConnectorSetupGuard) {
  const botId = setup?.botId ?? "";

  return useSettingsResource(botId ? `ListConnectors:bot=${botId}` : "ListConnectors", (api, signal) =>
    api.listConnectors({ botId }, { signal }),
  );
}

export function useConnectorForm({ type, account, setup, onSaved }: ConnectorFormProps) {
  const resource = useConnectorResource(setup);
  const [saved, setSaved] = useState(account);
  const [name, setName] = useState(account?.name ?? "");
  const [url, setUrl] = useState(account?.url ?? type.url);
  const [transport, setTransport] = useState(account?.transport ?? "http");
  const [authKind, setAuth] = useState(account?.authKind ?? type.authKinds[0] ?? "oauth");
  const [token, setToken] = useState("");
  const [headers, setHeaders] = useState("");
  const [replace, setReplace] = useState(!account || (!!setup && authKind === "headers"));
  const [scope, setScope] = useState(type.authMethods.find((m) => m.authKind === authKind)?.defaultScope ?? "");
  const [binding] = useState(() => Crypto.randomUUID());
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState("");
  const method = type.authMethods.find((m) => m.authKind === authKind);

  async function save() {
    setError("");
    const parsed: Record<string, string> = {};

    for (const line of headers.split("\n").filter((v) => v.trim())) {
      const colon = line.indexOf(":");

      if (colon < 1) {
        setError("Use Header-Name: value in each field.");

        return;
      }

      parsed[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
    }

    const result = await resource.run(async (api) => {
      if (setup) await setup.verify(api);

      // The bot already created the OAuth account. Re-saving it would unnecessarily change its revision.
      const current =
        setup && authKind === "oauth"
          ? account
          : (
              await api.saveConnectorAccount({
                id: saved?.id ?? "",
                connectorType: type.id,
                name,
                url,
                transport,
                authKind,
                token: authKind === "headers" && replace ? token.trim() : "",
                headers: authKind === "headers" && replace ? parsed : {},
                replaceCredentials: replace,
                expectedRevision: saved?.revision ?? 0n,
              })
            ).account;

      if (!current) throw new Error("Missing connector account");

      setSaved(current);

      if (setup && authKind === "headers") await setup.test(api, current);

      if (authKind === "oauth") {
        const oauth = await api.beginConnectorOAuth({
          accountId: current.id,
          browserBinding: binding,
          scope,
        });

        const target = new URL(oauth.authorizationUrl);

        if (target.protocol !== "https:") throw new Error("Invalid sign-in address");

        if (setup) await setup.verify(api);
        await Linking.openURL(target.href);
        setWaiting(true);
      }

      return current;
    });

    if (!result) return;

    setToken("");
    setHeaders("");

    if (authKind !== "oauth") onSaved();
  }

  return {
    resource,
    name,
    setName,
    url,
    setUrl,
    transport,
    setTransport,
    authKind,
    setAuth,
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
  };
}
