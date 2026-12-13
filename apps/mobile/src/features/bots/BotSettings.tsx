import { View } from "react-native";
import { useRef, useState } from "react";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { BOT_MASCOT_REFERENCE_IMAGE } from "@canopy/domain/bot-mascot";
import { useSession } from "../../state/session";
import { useBotList, useKnownBots } from "../../state/bot-list";
import { Button, Notice, Sheet } from "../../ui/components";
import { defaultAppearance, mascotFor, mascotShapes, resolveMascotShape } from "@canopy/ui/mascot";
import { BotAppearanceSettings } from "./BotAppearanceSettings";
import { BotApprovalRules } from "./BotApprovalRules";
import { BotFormSection } from "./BotFormSection";
import { BotSettingsExtras } from "./BotSettingsExtras";
import { BotSettingsFields } from "./BotSettingsFields";
import { botProjectScopePatch, sameBotProjectScope } from "@canopy/domain/bot-project-scope";
import { nameError, normalizeColor } from "@canopy/client-state/bot-draft";
import { useComputerHome } from "../computers/presence";
import type { routedMobileClient } from "../../api/routes";

async function saveExistingBot(
  client: ReturnType<typeof routedMobileClient>,
  botId: string,
  configuration: bots.BotConfiguration,
  draft: bots.BotProjectScope | undefined,
  initial: bots.BotProjectScope | undefined,
) {
  const projectScope = botProjectScopePatch(draft, initial);
  const saved = await client.api.updateBot({ botId, configuration, projectScope }, { timeoutMs: 20_000 });

  if (
    configuration.trustedRunPermissions !== undefined &&
    configuration.trustedRunPermissions !== saved.bot?.configuration?.trustedRunPermissions
  )
    return "Could not confirm outside request permissions. Reopen bot settings and try again.";

  if (projectScope && !sameBotProjectScope(projectScope, saved.bot?.configuration?.projectScope))
    return "Could not confirm project access. Reopen bot settings and try again.";

  return "";
}

function editConfiguration(bot: bots.Bot) {
  const config = create(bots.BotConfigurationSchema, bot.configuration);
  const knownShape = resolveMascotShape(config.shape) ? config.shape : undefined;

  if (config.color) return { ...config, shape: knownShape ?? defaultAppearance.shape };

  // Older bots used a generated appearance. UpdateBot requires an explicit shape and color.
  const legacy = mascotFor(bot.id, config.shape);
  const legacyPreset = mascotShapes.find((candidate) => candidate.body === legacy.shape.body);

  return {
    ...config,
    shape: knownShape ?? legacyPreset?.id ?? defaultAppearance.shape,
    color: legacy.tone.bodyColor,
  };
}

export function BotSettings({
  bot,
  selectedRule = "",
  onClose,
}: {
  bot: bots.Bot;
  selectedRule?: string;
  onClose: () => void;
}) {
  const { client, online } = useSession();
  const home = useComputerHome(bot.nodeId);
  const names = useBotList();
  const known = useKnownBots(names.data?.bots);
  const [config, setConfig] = useState<bots.BotConfiguration>(() => editConfiguration(bot));
  const [initialTrustedRunPermissions] = useState(() => bot.configuration?.trustedRunPermissions);
  const [initialProjectScope] = useState(() => bot.configuration?.projectScope);
  const [busy, setBusy] = useState(false);
  const [managementAction, setManagementAction] = useState<"archive" | "delete" | undefined>();
  const blocked = busy || !!managementAction;
  const [error, setError] = useState("");
  const saving = useRef(false);

  const existingNames = known.filter((row) => row.nodeId === bot.nodeId).map((row) => row.configuration?.name ?? "");

  const nameIssue = nameError(config.name, existingNames, bot.configuration?.name);
  const color = normalizeColor(config.color);
  const valid = !home.away && !nameIssue && !!color && !!config.model && !!config.provider;
  const availability = online ? home.reason : "You’re offline. Reconnect to save changes.";
  const canGenerateMascot = !bot.nodeId || home.capabilities?.includes("bot_mascot_generation_v1");
  const allowReference = !bot.nodeId || !!home.capabilities?.includes(BOT_MASCOT_REFERENCE_IMAGE);

  async function save() {
    if (!client || !online || !valid || saving.current || managementAction) return;
    saving.current = true;
    setBusy(true);
    setError("");

    try {
      const configuration = create(bots.BotConfigurationSchema, {
        ...config,
        projectScope: undefined,
        trustedRunPermissions:
          config.trustedRunPermissions !== initialTrustedRunPermissions ? config.trustedRunPermissions : undefined,
        color,
        name: config.name.trim(),
      });

      const issue = await saveExistingBot(client, bot.id, configuration, config.projectScope, initialProjectScope);

      if (issue) setError(issue);
      else onClose();
    } catch {
      setError("Could not save bot settings. Check the values and try again.");
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }

  const rules = (
    <BotFormSection title="Allowed actions" disabled={blocked} initiallyOpen={!!selectedRule}>
      <BotApprovalRules botId={bot.id} selectedRule={selectedRule} />
    </BotFormSection>
  );

  return (
    <Sheet
      scroll="track-visibility"
      title="Bot settings"
      visible
      onClose={() => {
        if (!saving.current && !managementAction) onClose();
      }}
      footer={
        <>
          {availability ? <Notice>{availability}</Notice> : null}
          {error ? <Notice error>{error}</Notice> : null}
          <Button
            variant="primary"
            title="Save changes"
            busy={busy}
            disabled={!online || !valid || !!managementAction}
            onPress={() => void save()}
          />
        </>
      }
    >
      {selectedRule ? rules : null}
      <BotAppearanceSettings
        id={bot.id}
        config={config}
        onChange={setConfig}
        disabled={blocked}
        nameIssue={nameIssue}
        generation={canGenerateMascot ? { bot, allowReference, issue: home.reason } : undefined}
      />
      <View>
        <BotSettingsFields
          bot={bot}
          config={config}
          onChange={setConfig}
          initialProjectScope={initialProjectScope}
          actionsDisabled={blocked || home.away || !online}
          disabled={blocked}
          modelDisabled={blocked || home.away}
        />
        {!selectedRule && rules}
        <BotSettingsExtras
          bot={bot}
          onClose={onClose}
          disabled={busy || home.away || !online}
          managementAction={managementAction}
          onManagementAction={setManagementAction}
        />
      </View>
    </Sheet>
  );
}
