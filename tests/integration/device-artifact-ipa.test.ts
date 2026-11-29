import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { unpackIpa } from "../../apps/worker/src/device-artifacts/ipa.ts";
import { zipSkill } from "./support/agent-skills.ts";

const temp = tempDirs();
const plist = { path: "Payload/Example.app/Info.plist", content: Buffer.from("<plist/>") };
const executable = { path: "Payload/Example.app/Example", content: Buffer.from("binary"), mode: 0o100751 };

test("the device host expands an IPA's application files under private staging with executable permissions", async () => {
  const root = temp("canopy-device-ipa-");
  const file = join(root, "input.ipa");
  const stage = join(root, "stage");
  mkdirSync(stage);
  writeFileSync(
    file,
    zipSkill([plist, executable, { path: "SwiftSupport/unrelated", content: Buffer.from("metadata") }]),
  );
  const installed = await unpackIpa(file, stage, new AbortController().signal);
  expect(installed).toBe(join(stage, "Example.app"));
  expect(readFileSync(join(installed, "Example"), "utf8")).toBe("binary");

  if (process.platform !== "win32") expect(statSync(join(installed, "Example")).mode & 0o777).toBe(0o751);
  expect(existsSync(join(stage, "SwiftSupport"))).toBe(false);
});

test("IPA entries cannot alias application files or create a link in the native install directory", async () => {
  const root = temp("canopy-device-ipa-invalid-");

  for (const [index, extra] of [
    { path: "Payload/Example.app/info.plist", content: Buffer.from("replacement") },
    { path: "Payload/Example.app/link", content: Buffer.from("Info.plist"), mode: 0o120777 },
  ].entries()) {
    const file = join(root, index + ".ipa");
    const stage = join(root, "stage-" + index);
    mkdirSync(stage);
    writeFileSync(file, zipSkill([plist, executable, extra]));
    await expect(unpackIpa(file, stage, new AbortController().signal)).rejects.toThrow("safely");
    expect(existsSync(join(stage, "Example.app", "link"))).toBe(false);
  }
});
