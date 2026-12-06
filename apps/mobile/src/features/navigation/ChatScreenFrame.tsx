import type { ReactNode } from "react";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { BotChatBackdrop } from "../bots/BotChatBackdrop";
import { ChatBlurTarget } from "./ChatBlurTarget";

export function ChatScreenFrame({ header, children }: { header: ReactNode; children: ReactNode }) {
  return (
    <ScreenFrame headerBackgroundColor="transparent" headerBackdrop={<BotChatBackdrop />} header={header}>
      <ChatBlurTarget>{children}</ChatBlurTarget>
    </ScreenFrame>
  );
}
