import type { ReactNode } from "react";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { BotChatBackdrop } from "../bots/BotChatBackdrop";
import { ChatBlurTarget } from "./ChatBlurTarget";

export function ChatScreenFrame({
  header,
  blurContent = true,
  privateChat = false,
  children,
}: {
  header: ReactNode;
  /** Disable when the caller places ChatBlurTarget around only the scrolling content, excluding composers/sheets. */
  blurContent?: boolean;
  privateChat?: boolean;
  children: ReactNode;
}) {
  return (
    <ScreenFrame
      headerBackgroundColor="transparent"
      headerBackdrop={<BotChatBackdrop privateChat={privateChat} />}
      header={header}
    >
      {blurContent ? <ChatBlurTarget>{children}</ChatBlurTarget> : children}
    </ScreenFrame>
  );
}
