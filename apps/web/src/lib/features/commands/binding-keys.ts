import { normalizeBinding } from "@canopy/ui/keybindings";
import { isApple } from "#lib/shared/ui/hotkeys.ts";

export { normalizeBinding } from "@canopy/ui/keybindings";

/** Compare Mod with its actual platform key so Ctrl+B and Mod+B conflict on Linux. */
export function bindingIdentity(value: string): string {
  return (
    normalizeBinding([...new Set(value.replace(/\bMod\b/g, isApple() ? "Meta" : "Ctrl").split("+"))].join("+")) ?? value
  );
}

export function recordBinding(event: KeyboardEvent): string | undefined {
  if (["Control", "Alt", "Meta", "Shift", "Dead", "Unidentified"].includes(event.key)) return undefined;

  const key = /^Key[A-Z]$/.test(event.code)
    ? event.code.slice(3)
    : /^Digit\d$/.test(event.code)
      ? event.code.slice(5)
      : event.key === " "
        ? "Space"
        : event.key;

  return normalizeBinding(
    [
      event.ctrlKey ? (isApple() ? "Ctrl" : "Mod") : "",
      event.metaKey ? (isApple() ? "Mod" : "Meta") : "",
      event.altKey ? "Alt" : "",
      event.shiftKey ? "Shift" : "",
      key,
    ]
      .filter(Boolean)
      .join("+"),
  );
}

export function bindingProblem(value: string, composer = false): string | undefined {
  if (!normalizeBinding(value)) return "Use a key such as Mod+Shift+P, Alt+J or F8.";
  const identity = bindingIdentity(value);
  const primary = isApple() ? "Meta" : "Ctrl";
  const desktop = typeof window !== "undefined" && Boolean(window.canopyDesktop);

  if (
    (!desktop && identity === `${primary}+W`) ||
    ["Q", "T", "N", "L", "R"].some((k) => identity === `${primary}+${k}`) ||
    identity === "Alt+F4" ||
    identity === `${primary}+Shift+N`
  )
    return "The browser or operating system reserves this shortcut. Choose another combination.";

  if (
    ["Escape", "Tab", "Backspace", "Delete", "Space", "Home", "End", "PageUp", "PageDown"].includes(identity) ||
    identity.startsWith("Arrow") ||
    (!composer && identity === "Enter")
  )
    return "This key is reserved for navigation and typing. Add a modifier key.";

  return undefined;
}
