import { lazy, Suspense, useMemo, useRef, useState } from "react";
import { TurboModuleRegistry, type PressableProps } from "react-native";
import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { markdownText } from "@canopy/domain/markdown";
import { PickerAnchorContext, usePickerAnchor, type PickerAnchor } from "../../ui/PickerPopover";
import { TextActions } from "../viewers/TextActions";
import { useQuotePassage } from "../quotes/QuoteAction";

const canSelect = TurboModuleRegistry.get("RNCWebViewModule") !== null;

const PassageSelection = lazy(() =>
  import("../quotes/PassageSelection").then((m) => ({ default: m.PassageSelection })),
);

/** Keep the passage stable as more text streams in. Open the next sheet after the menu has dismissed. */
export function useMessageActions(
  text: string,
  kind: string,
  {
    enabled = true,
    onEdit,
    author,
    at,
  }: { enabled?: boolean; onEdit?: () => void; author?: string; at?: Timestamp } = {},
) {
  const anchor = usePickerAnchor();
  const [menuText, setMenuText] = useState<string>();
  const [menuOpened, setMenuOpened] = useState(false);
  const [selecting, setSelecting] = useState<string>();
  const afterDismiss = useRef<() => void>(undefined);
  const passage = menuText ?? text;
  const quote = useQuotePassage(enabled ? passage : "", kind, { author, at });
  const { reply } = quote;
  const available = enabled && Boolean(text.trim() || onEdit);
  const plain = useMemo(() => (available ? markdownText(passage) : ""), [available, passage]);

  function openMenu() {
    setMenuOpened(true);
    setMenuText(text);
  }

  function defer(action: () => void) {
    afterDismiss.current = action;
  }

  const trigger: PressableProps & { ref?: PickerAnchor } = available
    ? {
        ref: anchor,
        accessibilityLabel: plain || "Message with attachments",
        accessibilityHint: "Long press for message actions",
        accessibilityActions: [{ name: "longpress", label: "Message actions" }],
        onLongPress: openMenu,
        onAccessibilityAction: ({ nativeEvent }) => {
          if (nativeEvent.actionName === "longpress") openMenu();
        },
      }
    : {};

  return {
    reply,
    trigger,
    openMenu,
    available,
    menu: (
      <>
        {menuOpened && (
          <PickerAnchorContext value={anchor}>
            <TextActions
              text={menuText ?? ""}
              visible={menuText !== undefined}
              onClose={() => setMenuText(undefined)}
              onReply={reply && (() => defer(reply))}
              onEdit={onEdit && (() => defer(onEdit))}
              onQuote={quote.available ? () => defer(quote.open) : undefined}
              onSelectText={canSelect && plain ? () => defer(() => setSelecting(plain)) : undefined}
              onDismiss={() => {
                const next = afterDismiss.current;
                afterDismiss.current = undefined;
                next?.();
              }}
            />
          </PickerAnchorContext>
        )}
        {selecting !== undefined && (
          <Suspense fallback={null}>
            <PassageSelection text={selecting} onQuote={quote.addSelection} onClose={() => setSelecting(undefined)} />
          </Suspense>
        )}
        {quote.editor}
      </>
    ),
  };
}
