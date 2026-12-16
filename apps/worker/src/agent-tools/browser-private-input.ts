import { createHmac, randomBytes } from "node:crypto";
import type { PrivateControls } from "./browser-private-view.ts";
import type { AgentPreviewInput } from "@canopy/contracts";

// Keyed windows cover partial echoes, split typing and spaces inserted by payment forms.
// Keep only a short rolling suffix while typing. Neither the key nor the hashes go to disk.
const WINDOW = 6;
const MAX_INPUT = 32_768;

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

    if (this.#count > MAX_INPUT) return;

    if (input.kind === "pointer-down" || input.kind === "tab" || input.kind === "navigate") this.finish();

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
      if (++this.#count > MAX_INPUT) {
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
    if (this.#count > MAX_INPUT) throw new Error("Private input limit reached.");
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
