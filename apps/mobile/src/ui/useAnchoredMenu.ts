import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo, Keyboard, type View } from "react-native";
import { useAnchoredMorph } from "./useAnchoredMorph";

export function useAnchoredMenu(disabled: boolean) {
  const [present, setPresent] = useState(false);
  const [open, setOpen] = useState(false);
  const [positioned, setPositioned] = useState(false);
  const [returnFocus, setReturnFocus] = useState(true);
  const visible = useRef(false);
  const trigger = useRef<ComponentRef<typeof View>>(null);
  const firstRow = useRef<ComponentRef<typeof View>>(null);
  const didPosition = useCallback(() => setPositioned(true), []);

  const close = useCallback(() => {
    if (!visible.current) return false;
    visible.current = false;
    setOpen(false);

    return true;
  }, []);

  const finish = useCallback((opened: boolean) => {
    if (opened !== visible.current) return;

    if (opened) {
      void AccessibilityInfo.isScreenReaderEnabled().then((enabled) => {
        if (enabled && visible.current && firstRow.current)
          AccessibilityInfo.sendAccessibilityEvent(firstRow.current, "focus");
      });
    } else {
      setPresent(false);
      setPositioned(false);
    }
  }, []);

  const progress = useAnchoredMorph(open, present, positioned, finish);

  useEffect(() => {
    if (disabled) close();

    if (!open) return;
    const sub = Keyboard.addListener("keyboardDidHide", close);

    return () => sub.remove();
  }, [open, disabled, close]);

  function show() {
    if (visible.current || disabled) return false;
    visible.current = true;
    setReturnFocus(true);
    setPresent(true);
    setOpen(true);

    return true;
  }

  return { present, open, show, close, progress, didPosition, trigger, firstRow, returnFocus, setReturnFocus };
}
