import { readFileSync } from "node:fs";

// Keep the desktop gateway self-contained. Preserve every byte of the schema
// (including line endings) because the same SQL authenticates existing databases.
export const bundleSchema: Bun.BunPlugin = {
  name: "canopy-desktop-sqlite-schema",
  setup(builder) {
    builder.onLoad({ filter: /[/\\]sqlite-schema[/\\].*\.sql$/ }, ({ path }) => {
      const gzip = Buffer.from(Bun.gzipSync(readFileSync(path))).toString("base64");

      return {
        loader: "js",
        contents: `export default Buffer.from(Bun.gunzipSync(Buffer.from("${gzip}", "base64"))).toString("utf8");`,
      };
    });
  },
};
