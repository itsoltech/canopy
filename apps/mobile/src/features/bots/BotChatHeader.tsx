import type { bots } from "@canopy/contracts";
import type { MascotState } from "@canopy/ui/mascot-expression";
import { ChatIdentityHeader } from "../navigation/ChatIdentityHeader";
import { BotAvatar } from "./BotAvatar";

export function BotChatHeader({
  bot,
  state,
  event,
  alive,
  syncing,
  onDetails,
}: {
  bot: bots.Bot | undefined;
  state: MascotState;
  event: string | undefined;
  alive: boolean;
  syncing: boolean;
  onDetails: () => void;
}) {
  const name = bot?.configuration?.name || "Bot";

  return (
    <ChatIdentityHeader
      name={name}
      label={`View profile for ${name}`}
      loading={!bot}
      onPress={onDetails}
      fallbackAction={bot ? undefined : "Bot details"}
      status={syncing ? "Syncing…" : undefined}
      renderAvatar={bot && ((size) => <BotAvatar bot={bot} state={state} event={event} size={size} alive={alive} />)}
    />
  );
}
