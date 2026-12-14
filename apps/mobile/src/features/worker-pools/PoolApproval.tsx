import { useState } from "react";
import type { ui } from "@canopy/contracts";
import { Button, Notice } from "../../ui/components";
import { SettingsGroup, SettingsRow, SettingToggle } from "../settings/SettingsGroup";
import { automaticBoat, boatSetupCost, infrastructureName, runEstimate } from "./pools";

interface Props {
  pool: ui.WorkerPool;
  host?: string;
  scope: "commit" | "changes" | "clone";
  busy: boolean;
  failure?: { requestId: string; message: string };
  requestId: string;
  onSubmit: () => void;
}

const scopes = {
  commit: "Copy only this commit",
  changes: "Copy this commit and eligible local changes",
  clone: "Clone this commit",
};

export function PoolApproval({ pool, host, scope, busy, failure, requestId, onSubmit }: Props) {
  const [approved, setApproved] = useState(false);
  const retry = failure?.requestId === requestId;
  const action = scope === "clone" ? "Clone and start worker" : "Copy and start worker";

  return (
    <>
      <SettingsGroup>
        <SettingsRow title={host || infrastructureName(pool)} description={runEstimate(pool)} />
        {automaticBoat(pool) && <Notice>{boatSetupCost} Check your Boat plan.</Notice>}
        <Notice>
          The worker receives the “{pool.profileId}” profile’s endpoint key and secrets. Continue only if you trust the
          host.
        </Notice>
        <SettingToggle
          title={`${scopes[scope]} to “${pool.name}”`}
          value={approved}
          disabled={busy}
          onChange={setApproved}
        />
      </SettingsGroup>
      {retry && <Notice error>{failure.message}</Notice>}
      <Button
        title={retry ? "Retry request" : action}
        multiline
        variant="primary"
        busy={busy}
        disabled={!approved}
        onPress={() => {
          if (approved && !busy) onSubmit();
        }}
      />
    </>
  );
}
