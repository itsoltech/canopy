import { useRef, useState } from "react";
import { MentionKind, type ui } from "@canopy/contracts";
import { composerMentionTrigger } from "@canopy/domain/mentions";
import { memberLabel } from "@canopy/client-state/room-members";
import { editText, emptyValue, insertMention, type MessageValue } from "../composer/message-value";

const triggers = new Set<"@">(["@"]);

function queryAt(value: MessageValue, caret: number | undefined) {
  if (caret === undefined) return;
  const trigger = composerMentionTrigger(value.text.slice(0, caret), triggers);

  if (!trigger || value.mentions.some((m) => m.start < caret && m.end > caret - trigger.length)) return;

  return { start: caret - trigger.length, end: caret, query: trigger.query };
}

export function useRoomEditor() {
  const [value, setValue] = useState(emptyValue);
  const [caret, setCaret] = useState<number>();
  const [dismissed, setDismissed] = useState(false);
  const focusAt = useRef<((caret: number) => void) | undefined>(undefined);
  const trigger = !dismissed ? queryAt(value, caret) : undefined;

  function change(text: string) {
    if (text === value.text) return;
    const edited = editText(value, text);
    setValue(edited.value);
    // Text may arrive before the native selection event. Open the picker in the same edit.
    setCaret(edited.caret);
    setDismissed(false);
  }

  function pick(member: ui.BotRoomMember, members: ui.BotRoomMember[]) {
    if (!trigger) return;

    const result = insertMention(value, trigger, {
      kind: MentionKind.BOT,
      name: member.botId,
      label: memberLabel(member, members),
    });

    setValue(result.value);
    setCaret(result.caret);
    setDismissed(false);
    focusAt.current?.(result.caret);
  }

  function restore(next: MessageValue) {
    setValue(next);
    setCaret(next.text.length);
    setDismissed(false);
  }

  return {
    value,
    trigger,
    change,
    pick,
    restore,
    focusAt,
    dismiss: () => setDismissed(true),
    badges: {
      mentions: value.mentions,
      focusAt,
      onSelect: ({ start, end }: { start: number; end: number }) => {
        const next = start === end ? start : undefined;

        if (caret !== next) {
          setCaret(next);
          setDismissed(false);
        }
      },
    },
  };
}
