import { SaxesParser } from "saxes";
import { ModelLimit } from "./geometry.ts";

type Attributes = Record<string, string>;

/** Read XML in chunks, without retaining its text or constructing a DOM. */
export function xml(bytes: Uint8Array, open: (tag: string, attrs: Attributes) => void, close?: (tag: string) => void) {
  const parser = new SaxesParser({ xmlns: false, position: false });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let depth = 0;

  parser.on("doctype", () => {
    throw new Error("Unexpected document type");
  });
  parser.on("opentag", ({ name, attributes }) => {
    if (++depth > 64) throw new ModelLimit();
    open(name.slice(name.indexOf(":") + 1), attributes);
  });
  parser.on("closetag", ({ name }) => {
    depth--;
    close?.(name.slice(name.indexOf(":") + 1));
  });

  for (let i = 0; i < bytes.length; i += 65536) {
    parser.write(decoder.decode(bytes.subarray(i, i + 65536), { stream: true }));
  }

  parser.write(decoder.decode()).close();
}
