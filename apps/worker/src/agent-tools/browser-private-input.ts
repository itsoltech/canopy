import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";
import { z } from "zod";
import type { PrivateControls } from "./browser-private-view.ts";
import type { AgentPreviewInput } from "@canopy/contracts";

// Keyed windows cover partial echoes, split typing and spaces inserted by payment forms.
// The rolling suffix never leaves memory. Only authenticated ciphertext can survive a restart.
const WINDOW = 6;
const MAX_INPUT = 32_768;
export const MASK_VERSION = "masks-v1:";

const masks = z.strictObject({
  key: z.base64().length(44),
  windows: z.array(z.base64().length(44)).max(2 * MAX_INPUT),
  lengths: z.array(z.int().min(1).max(WINDOW)).max(WINDOW),
  count: z.int().min(0).max(MAX_INPUT),
  document: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});

function normalize(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{Cf}-]/gu, "");
}

export class PrivateBrowserInput {
  document = "";
  vault?: { grant: string; scope: string };
  profile?: { grant: string; scope: string };
  suspendRecovery?: () => () => void;
  releaseProfile?: () => void;

  worldName = "";
  controls: PrivateControls | undefined;

  closed = false;

  #ownerReview() {
    this.releaseProfile?.();
    delete this.releaseProfile;
  }

  returned(document: string) {
    this.#ownerReview();
    this.finish();
    this.document = document;
    this.worldName = "canopy-private-view-" + crypto.randomUUID();
  }

  close() {
    this.closed = true;
    this.discardControls();
  }

  discardControls() {
    this.controls?.close();
    this.controls = undefined;
  }

  readonly #key = randomBytes(32);
  readonly #windows = new Set<string>();
  readonly #lengths = new Set<number>();
  #suffix = "";
  #count = 0;
  #length = 0;

  get exhausted() {
    return this.#count > MAX_INPUT;
  }

  // Only the checked document digest can accompany the masks. No page data, grants or Chrome handles.
  seal(session: string, key?: Uint8Array, document?: string): string {
    if (key?.length !== 32 || this.#length || this.exhausted || this.vault || this.profile) return "";
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(MASK_VERSION + session));

    const data = cipher.update(
      JSON.stringify({
        key: this.#key.toString("base64"),
        windows: [...this.#windows],
        lengths: [...this.#lengths],
        count: this.#count,
        document: document && /^[a-f0-9]{64}$/.test(document) ? document : undefined,
      }),
    );

    const end = cipher.final();

    return MASK_VERSION + Buffer.concat([iv, cipher.getAuthTag(), data, end]).toString("base64");
  }

  static restore(session: string, marker: string, key?: Uint8Array) {
    if (key?.length !== 32 || !marker.startsWith(MASK_VERSION)) return;

    try {
      const bytes = Buffer.from(marker.slice(MASK_VERSION.length), "base64");
      const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
      decipher.setAAD(Buffer.from(MASK_VERSION + session));
      decipher.setAuthTag(bytes.subarray(12, 28));
      const raw = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
      const state = masks.parse(JSON.parse(raw.toString("utf8")));
      const input = new PrivateBrowserInput();
      input.#key.set(Buffer.from(state.key, "base64"));

      for (const hash of state.windows) input.#windows.add(hash);

      for (const length of state.lengths) input.#lengths.add(length);
      input.#count = state.count;

      if (state.document) input.returned(state.document);

      return input;
    } catch {
      // Old or damaged protection must never be treated as an empty mask set.
      return undefined;
    }
  }

  #digest(value: string) {
    return createHmac("sha256", this.#key).update(value).digest("base64");
  }

  finish(): void {
    if (this.#length > 0 && this.#length < WINDOW) {
      this.#windows.add(this.#digest(this.#suffix));
      this.#lengths.add(this.#length);
    }

    this.#suffix = "";
    this.#length = 0;
  }

  observe(input: AgentPreviewInput): void {
    // A passive preview and an interrupted takeover must leave an unattended draft inert.
    if (["pointer-down", "key-down", "text", "navigate"].includes(input.kind)) this.#ownerReview();

    if (this.exhausted) return;

    if (["pointer-down", "tab", "close-tab", "navigate"].includes(input.kind)) this.finish();

    if (input.kind === "key-down" && (input.key === "Enter" || input.key === "Tab")) this.finish();

    if (input.kind === "key-down" && input.key === "Backspace") {
      this.#suffix = this.#suffix.slice(0, -1);
      this.#length = this.#suffix.length;
    }

    const value =
      input.kind === "text" ? input.text : input.kind === "key-down" && [...input.key].length === 1 ? input.key : "";

    this.#record(value);
  }

  maskField(value: string) {
    this.finish();
    this.#record(value);
    this.finish();
  }

  #record(value: string) {
    for (const char of normalize(value)) {
      this.#count++;

      if (this.exhausted) {
        this.finish();

        return;
      }

      this.#suffix += char;
      this.#length += char.length;

      while (this.#suffix.length >= WINDOW) {
        this.#lengths.add(WINDOW);
        this.#windows.add(this.#digest(this.#suffix.slice(0, WINDOW)));
        this.#suffix = this.#suffix.slice(1);
      }
    }
  }

  redact(text: string): string {
    if (this.exhausted) throw new Error("Private input limit reached.");
    const positions: number[] = [];
    let plain = "";
    let offset = 0;

    for (const char of text) {
      const part = normalize(char);

      for (let i = 0; i < part.length; i++) positions.push(offset);
      offset += char.length;
      plain += part;
    }

    positions.push(offset);
    const hidden = new Uint8Array(text.length);

    for (const length of this.#lengths) {
      for (let i = 0; i + length <= plain.length; i++) {
        if (this.#windows.has(this.#digest(plain.slice(i, i + length)))) {
          hidden.fill(1, positions[i], (positions[i + length - 1] ?? 0) + 1);
        }
      }
    }

    // Suppress short codes and the rest of any token whose spelling partly matched.
    for (const match of text.matchAll(/\S+/gu)) {
      const end = match.index + match[0].length;

      if (hidden.subarray(match.index, end).includes(1)) {
        hidden.fill(1, match.index, end);
      }
    }

    let result = "";

    for (let i = 0; i < text.length; i++) {
      if (!hidden[i]) result += text.charAt(i);
      else if (!hidden[i - 1]) result += "[private]";
    }

    return result.replace(/(?:\d[ -]?){12,19}/g, "[private]");
  }
}
