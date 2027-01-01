// Only the clicked link carries a request. Rendering another palette result cannot replace the pending text.
let scope = "";
let pending: { text: string; scope: string; id?: string; expires: number } | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

function clear() {
  clearTimeout(timer);
  pending = undefined;
}

export function connectCheckRequests(gateway: string | undefined) {
  if (scope !== gateway) clear();
  scope = gateway ?? "";

  return () => {
    scope = "";
    clear();
  };
}

export function rememberCheckRequest(text: string): void {
  clear();

  if (!scope || !text.trim() || text.length > 500) return;
  pending = { text: text.trim(), scope, expires: Date.now() + 5000 };
  timer = setTimeout(clear, 5000);
}

// A malformed marker must never turn a private request into the generic message check.
function validKey(id: string) {
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ? id : "expired";
}

export function requestKey(params: Pick<URLSearchParams, "get">) {
  const id = params.get("request");

  if (id !== null) return validKey(id);
}

export function addRequestKey(params: URLSearchParams, id?: string) {
  if (id !== undefined) params.set("request", validKey(id));
}

// Bind the handoff to the actual same-tab navigation. A modified click that opens a tab won't navigate here.
export function bindCheckRequest(url: URL | undefined) {
  if (!pending || pending.id) return;
  const id = url && requestKey(url.searchParams);

  if (
    !url ||
    !id ||
    id === "expired" ||
    pending.expires <= Date.now() ||
    !(
      (url.pathname === "/explore" && url.searchParams.get("help") === "messages") ||
      (url.pathname === "/connectors" && url.searchParams.has("check"))
    )
  ) {
    clear();

    return;
  }

  clearTimeout(timer);
  const duration = url.pathname === "/connectors" ? 10 * 60_000 : 30_000;
  pending.id = id;
  pending.expires = Date.now() + duration;
  timer = setTimeout(clear, duration);
}

export function takeCheckRequest(id: string, gateway: string | undefined) {
  const entry = pending;

  if (!entry || entry.id !== id) return;
  clear();

  if (entry.scope === gateway && scope === gateway && entry.expires > Date.now()) return entry.text;
}
