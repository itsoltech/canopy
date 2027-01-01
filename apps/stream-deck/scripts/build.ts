import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";
import type { Manifest } from "@elgato/streamdeck";
import { bunNotices, mergeNotices } from "../../../scripts/open-source-licenses.ts";
import { author, groups, name, uuid } from "../src/catalog.ts";
import { glyph, keyImage, svg } from "../src/image.ts";
import { version } from "../package.json";

const root = resolve(import.meta.dir, "..");
const plugin = join(root, "dist", uuid + ".sdPlugin");
const images = join(plugin, "images");

rmSync(plugin, { recursive: true, force: true });

mkdirSync(images, { recursive: true });

const manifest: Manifest = {
  UUID: uuid,
  Name: name,
  Author: author,
  Version: version + ".0",
  Description:
    "Control Canopy Desktop and see agent activity, worker availability, provider limits and daily usage on your keys.",
  URL: "https://canopy.itsol.tech/",
  Category: name,
  CategoryIcon: "images/category",
  Icon: "images/plugin",
  CodePath: "plugin.js",
  PropertyInspectorPath: "inspector.html",
  SDKVersion: 3,
  Nodejs: { Version: "24" },
  Software: { MinimumVersion: "7.1" },
  OS: [
    { Platform: "mac", MinimumVersion: "14" },
    { Platform: "windows", MinimumVersion: "10" },
  ],
  Actions: groups.map((group) => ({
    UUID: uuid + "." + group.id,
    Name: group.name,
    Tooltip: group.tooltip,
    Controllers: ["Keypad"],
    UserTitleEnabled: false,
    SupportedInMultiActions: group.id === "open",
    Icon: "images/" + group.id,
    States: [{ Image: "images/" + group.id + "-key", ShowTitle: false }],
  })),
};

writeFileSync(join(plugin, "manifest.json"), JSON.stringify(manifest, null, 2));

copyFileSync(join(root, "src/inspector.html"), join(plugin, "inspector.html"));

writeFileSync(join(images, "category.svg"), svg(28, glyph("show", 28)));

for (const { id, choices } of groups) {
  writeFileSync(join(images, id + ".svg"), svg(20, glyph(choices[0], 20)));
  writeFileSync(join(images, id + "-key.svg"), keyImage(choices[0]));
}

for (const size of [256, 512]) {
  await sharp(join(root, "../../design/brand/app-icons/canopy-stable.svg"), { density: 288 })
    .resize(size)
    .png()
    .toFile(join(images, size === 256 ? "plugin.png" : "plugin@2x.png"));
}

async function bundle(entry: "plugin" | "inspector") {
  const result = await Bun.build({
    entrypoints: [join(root, "src", entry + ".ts")],
    outdir: plugin,
    target: entry === "plugin" ? "node" : "browser",
    format: entry === "plugin" ? "esm" : "iife",
    metafile: true,
  });

  if (!result.success) throw new AggregateError(result.logs, "Stream Deck bundle failed");

  return bunNotices(result);
}

const notices = mergeNotices(await bundle("plugin"), await bundle("inspector"));

const thirdParty = notices.flatMap((notice) => [
  notice.name + " " + notice.version,
  ...notice.files.map((file) => file.text),
]);

const ui = readFileSync(join(root, "../../packages/ui/THIRD_PARTY_NOTICES.md"), "utf8");
const icons = ui.slice(ui.indexOf("## Tabler"), ui.indexOf("## Griddy"));

writeFileSync(join(plugin, "NOTICES.txt"), [icons, ...thirdParty].join("\n\n"));

copyFileSync(join(root, "../../LICENSE.md"), join(plugin, "LICENSE.txt"));
