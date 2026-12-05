import { useRef, useState } from "react";
import { create } from "@bufbuild/protobuf";
import { bots } from "@canopy/contracts";
import { useSession } from "../../state/session";
import { useBotList, useKnownBots } from "../../state/bot-list";
import { Button, Notice, Sheet } from "../../ui/components";
import { BotSettingsExtras } from "./BotSettingsExtras";
import { BotSettingsFields } from "./BotSettingsFields";
import { botProjectScopePatch, sameBotProjectScope } from "@canopy/domain/bot-project-scope";
import { appearanceError, normalizeColor } from "@canopy/client-state/bot-draft";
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

  return !projectScope || sameBotProjectScope(projectScope, saved.bot?.configuration?.projectScope);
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
  const [config, setConfig] = useState(() => create(bots.BotConfigurationSchema, bot.configuration));
  const [initialProjectScope] = useState(() => bot.configuration?.projectScope);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const saving = useRef(false);

  const existingNames = known.filter((row) => row.nodeId === bot.nodeId).map((row) => row.configuration?.name ?? "");

  const draftError = appearanceError(config, existingNames, bot.configuration?.name);
  const valid = !home.away && !draftError && !!config.model && !!config.provider;

  async function save() {
    if (!client || !online || !valid || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");

    try {
      const configuration = create(bots.BotConfigurationSchema, {
        ...config,
        projectScope: undefined,
        color: normalizeColor(config.color) ?? config.color,
        name: config.name.trim(),
      });

      if (await saveExistingBot(client, bot.id, configuration, config.projectScope, initialProjectScope)) onClose();
      else setError("Could not confirm project access. Reopen bot settings and try again.");
    } catch {
      setError("Could not save bot settings. Check the values and try again.");
    } finally {
      setBusy(false);
      saving.current = false;
    }
  }

  return (
    <Sheet
      title="Bot settings"
      visible
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <BotSettingsFields
        bot={bot}
        selectedRule={selectedRule}
        config={config}
        onChange={setConfig}
        initialProjectScope={initialProjectScope}
        projectAccessDisabled={busy || home.away || !online}
        disabled={busy}
        modelDisabled={busy || home.away}
        draftError={draftError}
      />
      {error ? <Notice error>{error}</Notice> : null}
      <Button
        variant="primary"
        title="Save changes"
        busy={busy}
        disabled={!online || !valid}
        onPress={() => void save()}
      />
      <BotSettingsExtras bot={bot} onClose={onClose} disabled={busy || home.away || !online} />
    </Sheet>
  );
}
