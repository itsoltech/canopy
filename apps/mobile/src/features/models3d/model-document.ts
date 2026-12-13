import bundle from "./model.generated.json";

export function modelDocument(name: string, theme: string, dark: boolean, scale: number, reduced: boolean) {
  const data = JSON.stringify({ name, theme, dark, scale, reduced }).replaceAll("<", "\\u003c");

  // Decoder WASM and worker scripts come from the offline build. Model bytes arrive only over the bridge.
  const policy = [
    "default-src 'none'",
    `script-src 'sha256-${bundle.hash}' 'wasm-unsafe-eval'`,
    "worker-src blob:",
    "connect-src data: blob:",
    "style-src 'unsafe-inline'",
    "img-src data: blob:",
    "font-src data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  return [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    "<style>",
    bundle.css,
    "</style></head><body>",
    `<script id="appearance" type="application/json">${data}</script>`,
    `<script type="module">${bundle.js}</script>`,
    "</body></html>",
  ].join("");
}
