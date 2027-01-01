import { useEffect, useState } from "react";
import { Keyboard, ScrollView, View } from "react-native";
import type { ui } from "@canopy/contracts";
import { connectionMissing, setConnectionMode, submission, withConnectionDefaults } from "@canopy/domain/pool-editor";
import { useSession } from "../../../state/session";
import { Button, Notice, Sheet } from "../../../ui/components";
import { useSettingsAction, workersFollowStream } from "../../settings/resource";
import { SettingsGroupHeader } from "../../settings/SettingsGroup";
import { automaticBoat, type PoolCatalog } from "../pools";
import { AccessFields, ConnectionFields } from "./AccessFields";
import { AutomationFields } from "./AutomationFields";
import { InfrastructureFields } from "./InfrastructureFields";
import { PolicyFields } from "./PolicyFields";
import { Review, SaveNotice } from "./Review";
import {
  editDraft,
  editorSteps,
  initialDraft,
  poolFailure,
  staleReason,
  stepProblem,
  type EditorTarget,
  type Update,
} from "./steps";

interface Props {
  catalog: PoolCatalog;
  snapshot: ui.WorkerPoolsSnapshot;
  target: EditorTarget;
  close: () => void;
}

const titles = { add: "Add worker pool", edit: "Edit pool", policy: "Edit policy" };

function useDraft({ target, catalog, snapshot }: Props) {
  const { client } = useSession();
  const [defaults] = useState(snapshot);
  const [config, setConfig] = useState(() => initialDraft(target, defaults));
  const [original, setOriginal] = useState<ui.PoolConfiguration>();
  const [all, setAll] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!client || target.kind !== "edit" || config || error || !catalog.live) return;
    const controller = new AbortController();
    const { pool } = target;

    void client.api
      .getPoolConfiguration(
        { poolId: pool.id, revision: pool.revision },
        { signal: controller.signal, timeoutMs: 15_000 },
      )
      .then((result) => {
        if (controller.signal.aborted) return;

        if (
          !result.pool?.policy ||
          result.pool.id !== pool.id ||
          !result.revision ||
          result.revision !== pool.revision
        ) {
          setError("This pool changed. Refresh the list and reopen the editor.");

          return;
        }

        setAll(!result.pool.projectIds.length);
        const initial = { ...result, credentials: {} };
        setOriginal(initial);
        setConfig(editDraft(initial, (draft) => withConnectionDefaults(draft, defaults)));
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(poolFailure(cause));
      });

    return () => controller.abort();
  }, [client, target, catalog.live, config, error, defaults]);

  const update: Update = (change) => setConfig((current) => current && editDraft(current, change));

  // The host and the shared Tailscale settings can change while the wizard is open.
  // Resolve the same address for the connection step, review, checks and submission.
  const resolved = config && { ...config };

  if (resolved && (resolved.connectionMode === "auto" || resolved.connectionMode === "tailscale"))
    setConnectionMode(resolved, resolved.connectionMode, snapshot);

  return {
    config: resolved,
    original,
    update,
    all: target.kind === "policy" ? !config?.pool?.projectIds.length : all,
    setAll,
    error,
    reload: () => {
      setError("");
    },
  };
}

type Draft = ReturnType<typeof useDraft>;

function EditorRead({
  reason,
  draft,
  catalog,
  close,
}: {
  reason: string;
  draft: Draft;
  catalog: PoolCatalog;
  close: () => void;
}) {
  if (!reason && !draft.error)
    return <Notice>{catalog.live ? "Loading pool settings…" : "Reconnect to load pool settings."}</Notice>;

  return (
    <>
      <Notice error>{reason || draft.error}</Notice>
      {!reason && <Button title="Retry" disabled={!catalog.live} onPress={draft.reload} />}
      <Button
        title="Refresh pools"
        onPress={() => {
          catalog.refresh();
          close();
        }}
      />
    </>
  );
}

type WizardProps = Props & Draft & { config: ui.PoolConfiguration };

function Page({ step, props }: { step: string; props: WizardProps }) {
  const { target, snapshot, config, update, all, setAll } = props;
  const { pool } = config;

  if (!pool) return null;
  const bots = snapshot.automationBots;

  const fields = {
    pool: all ? { ...pool, projectIds: [] } : pool,
    editing: target.kind === "policy",
    canClone: props.catalog.canClone,
    bots,
    update: (change: (policy: ui.WorkerPoolPolicy) => void) =>
      update((draft) => {
        if (draft.pool?.policy) change(draft.pool.policy);
      }),
  };

  switch (step) {
    case "Pool access":
      return (
        <AccessFields
          pool={pool}
          update={update}
          all={all}
          setAll={setAll}
          editing={target.kind === "edit"}
          automation={snapshot.automationSupported}
        />
      );
    case "Infrastructure":
      return <InfrastructureFields config={config} snapshot={snapshot} original={props.original} update={update} />;
    case "Worker connection":
      return <ConnectionFields config={config} catalog={props.catalog} snapshot={snapshot} update={update} />;
    case "Pool policy":
      return <PolicyFields {...fields} />;
    case "Automation":
      return <AutomationFields {...fields} />;
    default:
      return (
        <Review
          config={{ ...config, pool: fields.pool }}
          original={props.original}
          policyOnly={target.kind === "policy"}
          snapshot={snapshot}
        />
      );
  }
}

function useSavePool({ target, catalog, snapshot, close }: Props, { config, all }: Draft) {
  // A refresh can change an automatic route or replace the shared OAuth client during a check.
  const route = JSON.stringify([
    config?.gatewayUrl,
    config?.fingerprint,
    snapshot.connectionDefaults?.tailscaleRevision,
  ]);

  const [error, setError] = useState("");
  const [checked, setChecked] = useState<{ route: string; message: string }>();
  const [checking, setChecking] = useState(false);
  const action = useSettingsAction(workersFollowStream);

  async function submit(check: boolean) {
    if (!config || action.busy || !catalog.live || catalog.snapshot.error) return;
    const body = submission(config, all, snapshot);
    setError("");
    setChecked(undefined);
    setChecking(check);

    const failed = (cause: unknown) => {
      setError(poolFailure(cause));

      if (!check) catalog.refresh();
    };

    if (check) {
      const result = await action.run((api) => api.checkPoolConfiguration(body, { timeoutMs: 40_000 }), "", failed);

      if (result) setChecked({ route, message: result.message || "Connection checked." });
    } else {
      const result = await action.run(
        (api) =>
          target.kind === "policy" ? api.saveWorkerPoolPolicy(body.pool.policy) : api.savePoolConfiguration(body),
        "",
        failed,
      );

      if (result) {
        catalog.saved(result);
        close();
      }
    }

    setChecking(false);
  }

  return {
    busy: action.busy,
    checked: checked?.route === route ? checked.message : "",
    checking,
    error,
    submit,
    clear: () => {
      setError("");
      setChecked(undefined);
    },
  };
}

export function PoolEditor(props: Props) {
  const { target, snapshot, catalog, close } = props;
  const draft = useDraft(props);

  const [capabilities] = useState(() => ({
    automationSupported: snapshot.automationSupported,
    dockerHostsSupported: snapshot.dockerHostsSupported,
  }));

  const title = titles[target.kind];
  const reason = staleReason(target, snapshot, capabilities);
  const [index, setIndex] = useState(0);
  const [attempted, setAttempted] = useState(false);
  const action = useSavePool(props, draft);
  const { checking, checked, error } = action;

  if (!draft.config || reason)
    return (
      <Sheet visible title={title} onClose={close}>
        <EditorRead reason={reason} draft={draft} catalog={catalog} close={close} />
      </Sheet>
    );

  const { config, all } = draft;
  const steps = editorSteps(target, !!config.pool?.allowAutomation && snapshot.automationSupported);
  const step = steps[index] ?? "Review";
  const review = step === "Review";
  const blocked = !catalog.live || Boolean(catalog.snapshot.error);
  const issue = (review ? steps : [step]).map((name) => stepProblem(name, config, all, snapshot, target)).find(Boolean);

  function move(delta: number) {
    if (action.busy) return;

    if (delta > 0 && issue) {
      setAttempted(true);

      return;
    }

    Keyboard.dismiss();
    setIndex(index + delta);
    action.clear();
    setAttempted(false);
  }

  // Scroll the final action with the warnings, even when large text fills the sheet.
  const actions = (
    <>
      {blocked && <Notice error>Reconnect and refresh pools before saving.</Notice>}
      {catalog.snapshot.error && <Button title="Refresh pools" onPress={catalog.refresh} />}
      {(attempted || review) && issue && <Notice error>{issue}</Notice>}
      {error && <Notice error>{error}</Notice>}
      {review && config.pool && <SaveNotice config={config} target={target} />}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <Button
          size="md"
          title={index ? "Back" : "Cancel"}
          disabled={action.busy}
          onPress={() => (index ? move(-1) : close())}
        />
        <Button
          variant="primary"
          size="md"
          multiline
          title={review ? (target.kind === "add" ? title : "Save changes") : "Continue"}
          busy={action.busy && !checking}
          disabled={checking || (review && (!!issue || blocked))}
          onPress={() => (review ? void action.submit(false) : move(1))}
        />
      </View>
    </>
  );

  return (
    <Sheet visible title={title} onClose={close} scroll={false} footer={review ? undefined : actions}>
      <ScrollView
        key={step}
        keyboardShouldPersistTaps="handled"
        bounces={false}
        contentContainerStyle={{
          padding: 20,
          paddingTop: 8,
          gap: 16,
          width: "100%",
          maxWidth: 600,
          alignSelf: "center",
        }}
      >
        <SettingsGroupHeader
          title={step}
          description={`Step ${index + 1} of ${steps.length}${target.kind === "add" ? "" : " · " + target.pool.name}`}
        />
        <Page step={step} props={{ ...props, ...draft, config }} />
        {review && target.kind !== "policy" && !connectionMissing(config) && (
          <>
            <Notice>
              {checked ||
                (config.pool && automaticBoat(config.pool)
                  ? "Check Boat limits and the worker release without creating a machine. After saving, test a worker to verify setup."
                  : "Check access to the infrastructure without starting a worker.")}
            </Notice>
            <Button
              title={checked ? "Check again" : "Check connection"}
              busy={checking}
              disabled={action.busy || !!issue || blocked}
              onPress={() => void action.submit(true)}
            />
          </>
        )}
        {review && actions}
      </ScrollView>
    </Sheet>
  );
}
