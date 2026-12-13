import { base64Decode } from "@bufbuild/protobuf/wire";
import { AgentTool } from "@canopy/contracts";
import type { PreviewFrame } from "./preview-session";
import bundle from "./report.generated.json";

export function reportSummary(tool: AgentTool, frame: PreviewFrame) {
  const name = tool === AgentTool.BROWSER ? "Browser" : tool === AgentTool.DESKTOP ? "Desktop" : "Device";
  const { width, height, viewportWidth, viewportHeight } = frame;
  const image = `${name} screenshot ${width} × ${height} px`;

  return viewportWidth && viewportHeight ? `${image}, viewport ${viewportWidth} × ${viewportHeight}` : image;
}

/** No source pixels or user input in the document. The host supplies only the decoded frame dimensions. */
export function reportDocument({ width, height }: PreviewFrame) {
  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${bundle.hash}'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">`,
    "<style>body{display:grid;place-items:center;margin:0;height:100vh;overflow:hidden}",
    "canvas{display:block;height:auto;max-height:100vh;max-width:100vw;touch-action:none;user-select:none;-webkit-touch-callout:none;cursor:crosshair;",
    `width:min(100vw,${(100 * width) / height}vh)}</style></head><body>`,
    `<canvas tabindex="0" role="button" aria-label="Highlight a problem" aria-describedby="help" width="${width}" height="${height}"></canvas>`,
    '<span hidden id="help">Move with the arrow keys. Press Enter at each corner.</span>',
    `<script>${bundle.js}</script></body></html>`,
  ].join("");
}

/** One bounded, ordered WebView transfer per explicit Add. Reject partial data and unexpected dimensions. */
export class ReportPng {
  #bytes?: Uint8Array;
  #offset = 0;

  constructor(private readonly limit: number) {}

  read(message: string, frame: PreviewFrame): Uint8Array | undefined {
    if (!this.#bytes && message.startsWith("png:")) {
      const size = Number(message.slice(4));

      if (!Number.isSafeInteger(size) || size < 45 || size > this.limit) throw new Error("Invalid PNG size");
      this.#bytes = new Uint8Array(size);

      return;
    }

    const bytes = this.#bytes;

    if (!bytes) throw new Error("Missing PNG size");

    if (message.startsWith("part:") && message.length <= 64 * 1024 + 5) {
      const chunk = base64Decode(message.slice(5));
      bytes.set(chunk, this.#offset);
      this.#offset += chunk.byteLength;

      return;
    }

    const header = new DataView(bytes.buffer);

    if (
      message !== "done" ||
      this.#offset !== bytes.length ||
      header.getUint32(0) !== 0x89504e47 ||
      header.getUint32(4) !== 0x0d0a1a0a ||
      header.getUint32(12) !== 0x49484452 ||
      header.getUint32(16) !== frame.width ||
      header.getUint32(20) !== frame.height ||
      header.getUint32(bytes.length - 8) !== 0x49454e44
    )
      throw new Error("Invalid PNG");

    return bytes;
  }
}
