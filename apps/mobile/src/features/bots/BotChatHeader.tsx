import type { bots } from "@canopy/contracts";
import type { MascotState } from "@canopy/ui/mascot-expression";
import { ChatIdentityHeader } from "../navigation/ChatIdentityHeader";
import { BotAvatar } from "./BotAvatar";

export function BotChatHeader({
  bot,
  state,
  event,
  alive,
  compact,
  onDetails,
}: {
  bot: bots.Bot | undefined;
  state: MascotState;
  event: string | undefined;
  alive: boolean;
  compact: boolean;
  onDetails: () => void;
}) {
  const name = bot?.configuration?.name || "Bot";

  return (
    <ChatIdentityHeader
      name={name}
      compact={compact}
      label={`View profile for ${name}`}
      loading={!bot}
      onPress={onDetails}
      fallbackAction={bot ? undefined : "Bot details"}
      renderAvatar={bot && ((size) => <BotAvatar bot={bot} state={state} event={event} size={size} alive={alive} />)}
    />
  );
}
