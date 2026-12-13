export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void | Promise<void>; failure?: string };
}

let sequence = 0;
let current: readonly Toast[] = [];
const listeners = new Set<() => void>();

function publish(next: readonly Toast[]) {
  current = next;

  for (const listener of listeners) listener();
}

export function toast(text: string, action?: Toast["action"]) {
  const entry = { id: ++sequence, text, action };
  publish([...current, entry]);
  const timer = setTimeout(dismiss, 8000);

  function dismiss() {
    clearTimeout(timer);
    remove(entry.id);
  }

  return dismiss;
}

export function remove(id: number) {
  if (current.some((item) => item.id === id)) publish(current.filter((item) => item.id !== id));
}

export function subscribe(listener: () => void) {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

export const snapshot = () => current;
export const clear = () => publish([]);
