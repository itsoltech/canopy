import { useRef, useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import * as Crypto from "expo-crypto";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { defaultAppearance } from "@canopy/ui/mascot";
import { nameError, normalizeColor } from "@canopy/client-state/bot-draft";
import { useSession } from "../../state/session";
import { useBotList, useKnownBots } from "../../state/bot-list";
import { Button, Field, Notice, Sheet } from "../../ui/components";
import { BotAppearancePreview } from "./BotAppearanceSettings";
import { BotAppearancePalette } from "./BotAppearancePalette";
import { BotFormSection } from "./BotFormSection";
import { BotModelFields } from "./BotModelSettings";
import { BotPermissionSettings } from "./BotPermissionSettings";
import { useBotCreationModel } from "./useBotCreationModel";

export function CreateBot({ onClose }: { onClose: () => void }) {
  const { client, online, botDirectory } = useSession();
  const names = useBotList();
  const known = useKnownBots(names.data?.bots);

  const [draft, setDraft] = useState(() =>
    create(bots.BotConfigurationSchema, {
      ...defaultAppearance,
      providerInstance: "native",
      approvalPolicy: "safe",
      threadPermission: "user_default",
    }),
  );

  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const pending = useRef({ configuration: "", id: "" });
  const model = useBotCreationModel(draft);
  const name = draft.name.trim().normalize("NFC");
  const color = normalizeColor(draft.color);
  const configuration = { ...model.config, name, color: color ?? draft.color };
  const serialized = JSON.stringify(configuration);
  const retry = pending.current.configuration === serialized;

  const nameIssue = nameError(
    name,
    retry ? [] : known.filter((bot) => !bot.nodeId).map((bot) => bot.configuration?.name ?? ""),
  );

  const issue = !online ? "You’re offline. Reconnect to create a bot." : model.issue || error;
  const valid = online && !model.issue && !nameIssue && !!color;

  async function save() {
    if (!client || !valid || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");

    try {
      if (!retry) pending.current = { configuration: serialized, id: Crypto.randomUUID() };
      // Keep the submitted model and request together if the response is lost.
      setDraft(model.config);

      const result = await client.api.createBot(
        { configuration, clientRequestId: pending.current.id },
        { timeoutMs: 20_000 },
      );

      if (!result.bot) throw new Error("Missing created bot");
      botDirectory.created(result.bot);
      onClose();
      router.push({ pathname: "/bot/[id]", params: { id: result.bot.id } });
    } catch {
      setError("Could not confirm bot creation. Check the connection and retry.");
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  function change(next: bots.BotConfiguration) {
    setError("");
    setDraft(next);
  }

  return (
    <Sheet
      title="Create bot"
      visible
      onClose={() => {
        if (!saving.current) onClose();
      }}
      footer={
        <>
          {issue ? <Notice error={online && (model.issue ? !!model.reload : !!error)}>{issue}</Notice> : null}
          {online && model.reload && (
            <Button title="Retry loading models" onPress={() => void model.reload?.().catch(() => undefined)} />
          )}
          <Button variant="primary" title="Create" busy={busy} disabled={!valid} onPress={() => void save()} />
        </>
      }
    >
      <View style={{ alignItems: "center" }}>
        <BotAppearancePreview id="preview" config={draft} size={136} />
      </View>
      <View style={{ gap: 8, maxWidth: 360, alignSelf: "center", width: "100%" }}>
        <Field
          label="Bot name"
          hideLabel
          placeholder="Name your bot"
          value={draft.name}
          editable={!busy}
          style={{ textAlign: "center" }}
          maxLength={80}
          onChangeText={(name) => change({ ...draft, name })}
        />
        {name && nameIssue ? <Notice error>{nameIssue}</Notice> : null}
      </View>
      <BotAppearancePalette config={draft} onChange={change} disabled={busy} />
      {!color && <Notice error>Enter a color as #RGB or #RRGGBB.</Notice>}
      <CreationOptions model={model} draft={draft} busy={busy} change={change} />
    </Sheet>
  );
}

function CreationOptions({
  model,
  draft,
  busy,
  change,
}: {
  model: ReturnType<typeof useBotCreationModel>;
  draft: bots.BotConfiguration;
  busy: boolean;
  change: (next: bots.BotConfiguration) => void;
}) {
  return (
    <BotFormSection title="More options" disabled={busy}>
      <View style={{ gap: 12 }}>
        <BotModelFields
          creating
          config={model.config}
          onChange={(next) => {
            model.choosePlacement();
            change(next);
          }}
          disabled={busy}
          sections={model.sections}
          homeWorkers={model.homeWorkers}
        />
        <Field
          label="Standing instructions (optional)"
          multiline
          maxLength={32000}
          value={draft.instructions}
          editable={!busy}
          returnKeyType="default"
          style={{ minHeight: 96, maxHeight: 176, textAlignVertical: "top" }}
          onChangeText={(instructions) => change({ ...draft, instructions })}
        />
        <BotFormSection title="Permissions" disabled={busy}>
          <BotPermissionSettings selectedRule="" config={draft} onChange={change} disabled={busy} showHeading={false} />
        </BotFormSection>
      </View>
    </BotFormSection>
  );
}
