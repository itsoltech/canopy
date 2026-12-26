import { useState } from "react";
import type { ConnectorSetupGuard } from "./useConnectorForm";
import { Button, Field, Notice } from "../../ui/components";
import type { connectors } from "@canopy/contracts";
import { safeFailureDetail } from "@canopy/domain/failures";
import { ResourceState, useSettingsAction } from "./resource";

export function ConnectorSignInReturn({
  accountId,
  binding,
  slackMessaging = false,
  guard,
  onComplete,
}: {
  accountId: string;
  binding: string;
  slackMessaging?: boolean;
  guard?: ConnectorSetupGuard | undefined;
  onComplete: (result: connectors.CompleteConnectorOAuthResponse) => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  const action = useSettingsAction(
    { error: "", reload: async () => {} },
    "Canopy could not complete sign-in. Check the connection and try again.",
  );

  async function complete() {
    setError("");

    const result = await action.run(async (api) => {
      if (guard) await guard.verify(api);

      return api.completeConnectorOAuth({ browserBinding: binding, pastedCode: code.trim() });
    });

    if (!result) return;

    if (result.account?.id !== accountId || result.error || result.slackMessaging !== slackMessaging) {
      setError(
        result.error
          ? safeFailureDetail(result.error, [code.trim()])
          : "That code belongs to a different connection. Check the account and start sign-in again.",
      );

      return;
    }

    setCode("");
    onComplete(result);
  }

  return (
    <ResourceState resource={action}>
      <Notice>Finish sign-in in your browser, then paste the return code or URL here.</Notice>
      <Field
        label="Return code or URL"
        secureTextEntry
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect={false}
        value={code}
        onChangeText={setCode}
      />
      {!!error && <Notice error>{error}</Notice>}
      <Button
        title="Complete sign-in"
        variant={guard ? "primary" : "secondary"}
        disabled={guard?.disabled || !code.trim()}
        busy={action.busy}
        onPress={() => void complete()}
      />
    </ResourceState>
  );
}
