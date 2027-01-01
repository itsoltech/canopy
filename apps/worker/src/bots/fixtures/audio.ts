/** 25 ms of mono PCM silence at 16 kHz. */
export function silentWav() {
  const header = Buffer.from("UklGRkQDAABXQVZFZm10IBAAAAABAAEAgD4AAAB9AAACABAAZGF0YSADAAA=", "base64");

  return Buffer.concat([header, Buffer.alloc(800)]);
}
