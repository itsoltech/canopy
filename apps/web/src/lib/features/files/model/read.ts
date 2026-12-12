import { Gunzip } from "fflate";
import { check } from "./geometry.ts";

export async function readBytes(response: Response, size: number) {
  if (!response.ok || !response.body) throw new Error("Model unavailable");

  const result = new Uint8Array(size);
  let offset = 0;

  const append = (data: Uint8Array) => {
    result.set(data, offset);
    offset += data.length;
  };

  const gzip = response.headers.get("content-type") === "application/gzip" ? new Gunzip(append) : undefined;
  const reader = response.body.getReader();

  try {
    for (;;) {
      const { value, done } = await reader.read();

      if (done) break;

      if (!gzip) append(value);
      else {
        // Bound the output of one inflater call even on a highly compressible stream.
        for (let i = 0; i < value.length; i += 8192) gzip.push(value.subarray(i, i + 8192));
      }
    }
  } catch (error) {
    void reader.cancel();
    throw error;
  }

  gzip?.push(new Uint8Array(), true);
  check(offset === size);

  return result;
}
