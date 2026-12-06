import type { ReactNode } from "react";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { BotChatBackdrop } from "../bots/BotChatBackdrop";

export function ChatScreenFrame({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <ScreenFrame headerBackgroundColor="transparent" headerBackdrop={<BotChatBackdrop />} header={header}>
      {children}
    </ScreenFrame>
  );
}
