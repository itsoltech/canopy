import { readFileSync } from "node:fs";

// Preserve every byte, including line endings, for schema checks.
export const bundleSchema: Bun.BunPlugin = {
  name: "canopy-desktop-sql",
  setup(builder) {
    const filter = /[/\\]db[/\\]src[/\\]sqlite-schema[/\\].*\.sql$/;

    builder.onLoad({ filter }, ({ path }) => {
      const gzip = Buffer.from(Bun.gzipSync(readFileSync(path))).toString("base64");

      return {
        loader: "js",
        contents: `export default Buffer.from(Bun.gunzipSync(Buffer.from("${gzip}", "base64"))).toString("utf8");`,
      };
    });
  },
};
