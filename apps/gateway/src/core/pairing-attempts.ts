import { isIP } from "node:net";
import { Code, ConnectError, createContextKey } from "@connectrpc/connect";
import { normalizeIp } from "../network/allowed-networks.ts";

/** The TCP peer the operating system reports for a pairing request. Proxy headers never set it. */
export const pairingPeer = createContextKey<string | undefined>(undefined);

const WINDOW_MS = 60_000;

/** Wrong codes one client address may try per window. */
export const PAIRING_CLIENT_LIMIT = 10;

/** Every exchange in the process per window, including successful ones. */
export const PAIRING_GLOBAL_LIMIT = 60;

/** Requests without a known peer share one client budget. */
const UNKNOWN_PEER = "unknown";

/** One IPv4 address, or the IPv6 /64 a single host usually controls. */
export function pairingClient(address: string | undefined): string {
  const ip = normalizeIp(address);

  if (isIP(ip) === 4) return ip;

  if (isIP(ip) !== 6) return UNKNOWN_PEER;

  const [head = "", tail = ""] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const hextets = [...left, ...Array.from({ length: 8 - left.length - right.length }, () => "0"), ...right];

  return `${hextets
    .slice(0, 4)
    .map((part) => Number.parseInt(part, 16).toString(16))
    .join(":")}::/64`;
}

/**
 * Fixed-window budget for anonymous pairing exchanges. A client address loses one attempt per wrong code,
 * and the process keeps a higher ceiling for all exchanges. Client entries are created only within the
 * global ceiling and dropped when the window rolls over, so many addresses cannot grow the map.
 */
export class PairingAttempts {
  #window = Number.NEGATIVE_INFINITY;
  #total = 0;
  readonly #clients = new Map<string, number>();

  constructor(readonly now: () => number = Date.now) {}

  /** Charges one attempt. The returned refund gives the client attempt back when no code was rejected. */
  reserve(client: string): () => void {
    const now = this.now();

    if (now - this.#window >= WINDOW_MS) {
      this.#window = now;
      this.#total = 0;
      this.#clients.clear();
    }

    const used = this.#clients.get(client) ?? 0;

    if (used >= PAIRING_CLIENT_LIMIT || this.#total >= PAIRING_GLOBAL_LIMIT)
      throw new ConnectError("Too many pairing attempts. Try again in one minute.", Code.ResourceExhausted);

    this.#total++;
    this.#clients.set(client, used + 1);
    const window = this.#window;
    let charged = true;

    return () => {
      if (!charged || window !== this.#window) return;
      charged = false;
      const left = (this.#clients.get(client) ?? 1) - 1;

      if (left > 0) this.#clients.set(client, left);
      else this.#clients.delete(client);
    };
  }
}
