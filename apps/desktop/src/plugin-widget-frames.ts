import { Schema } from "effect";
import {
  desktopPluginWidgetFrameMaxLength,
  desktopPluginWidgetRasterSize,
  maxDesktopPluginWidgets,
  type DesktopPluginWidgetFrame,
} from "@canopy/ui/desktop";
import { pluginWidgetPngPrefix } from "./plugin-widget-channels.ts";

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function isWidgetPng(url: string): boolean {
  if (url.length > desktopPluginWidgetFrameMaxLength || !url.startsWith(pluginWidgetPngPrefix)) return false;
  const base64 = url.slice(pluginWidgetPngPrefix.length);

  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return false;
  // The signature and complete IHDR fit in the first 44 base64 characters. Image decoding stays in the sandbox.
  const header = Buffer.from(base64.slice(0, 44), "base64");

  return (
    header.length === 33 &&
    header.subarray(0, 8).equals(pngSignature) &&
    header.readUInt32BE(8) === 13 &&
    header.toString("ascii", 12, 16) === "IHDR" &&
    header.readUInt32BE(16) === desktopPluginWidgetRasterSize &&
    header.readUInt32BE(20) === desktopPluginWidgetRasterSize
  );
}

const fraction = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 }));

const decodeFrames = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.Struct({
      id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
      png: Schema.String.check(Schema.makeFilter(isWidgetPng)),
      placement: Schema.Struct({
        enabled: Schema.Boolean,
        display: Schema.optionalKey(Schema.Number.check(Schema.isInt())),
        x: fraction,
        y: fraction,
      }),
    }),
  ).check(Schema.makeFilter((frames) => new Set(frames.map(({ id }) => id)).size === frames.length)),
  { onExcessProperty: "error" },
);

export function decodePluginWidgetFrames(raw: readonly DesktopPluginWidgetFrame[]) {
  if (!Array.isArray(raw) || raw.length > maxDesktopPluginWidgets) throw new Error("Invalid desktop widget frames");
  const frames = decodeFrames(raw);

  if (frames._tag === "None") throw new Error("Invalid desktop widget frames");

  return frames.value;
}
