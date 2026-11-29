import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { Schema } from "effect";

const exec = promisify(execFile);
export const bundleId = "app.canopy.remotedeviceprobe";
const deviceType = Schema.Struct({ name: Schema.String, identifier: Schema.String });

const runtimes = Schema.fromJsonString(
  Schema.Struct({
    runtimes: Schema.Array(
      Schema.Struct({
        identifier: Schema.String,
        isAvailable: Schema.Boolean,
        supportedDeviceTypes: Schema.optional(Schema.Array(deviceType)),
      }),
    ),
  }),
);

export async function createIosSimulator(dir: string, cleanup: AsyncDisposableStack) {
  const set = join(dir, "simulators");
  mkdirSync(set, { mode: 0o700 });

  const simctl = async (...args: string[]) =>
    (
      await exec("xcrun", ["simctl", "--set", set, ...args], {
        timeout: args[0] === "bootstatus" ? 360_000 : 240_000,
        maxBuffer: 4 * 1024 * 1024,
      })
    ).stdout.trim();

  const catalog = Schema.decodeUnknownSync(runtimes)(await simctl("list", "runtimes", "--json"));
  const iphone = (type: typeof deviceType.Type) => type.name.startsWith("iPhone ");

  const runtime = catalog.runtimes.find(
    (r) => r.isAvailable && r.identifier.includes(".iOS-") && r.supportedDeviceTypes?.some(iphone),
  );

  const types = runtime?.supportedDeviceTypes ?? [];

  // A compact iPhone leaves memory for the gateway and PostgreSQL on a hosted runner.
  const type =
    types.find((item) => item.name === "iPhone SE (3rd generation)") ??
    types.find((item) => /^iPhone \d+e$/.test(item.name)) ??
    types.find(iphone);

  if (!runtime || !type)
    throw new Error("Install an available iOS Simulator runtime supporting an iPhone in the selected Xcode.");

  console.info(`[iOS] Creating ${type.name} with ${runtime.identifier}`);

  const id = Schema.decodeSync(Schema.String.check(Schema.isUUID()))(
    await simctl("create", "Canopy Device Test", type.identifier, runtime.identifier),
  );

  cleanup.defer(async () => {
    await simctl("delete", id);
  });
  let booted = false;
  cleanup.defer(async () => {
    if (booted) await simctl("shutdown", id);
  });

  return {
    id,
    set,
    async boot() {
      await simctl("boot", id);
      booted = true;
      await simctl("bootstatus", id);
    },
    async installedBundleId() {
      const app = await simctl("get_app_container", id, bundleId, "app");

      return (
        await exec("plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", join(app, "Info.plist")], {
          timeout: 15_000,
        })
      ).stdout.trim();
    },
  };
}

/** A simulator-only bundle with a known screen color. No Xcode project, signing identity or provisioning profile. */
export async function buildSimulatorApp(workspace: string) {
  const app = join(workspace, "Probe.app");
  mkdirSync(app, { recursive: true });
  const source = join(workspace, "main.m");
  writeFileSync(
    source,
    `#import <UIKit/UIKit.h>
@interface ProbeDelegate : UIResponder <UIApplicationDelegate>
@property(nonatomic, strong) UIWindow *window;
@end
@implementation ProbeDelegate
- (BOOL)application:(UIApplication *)app didFinishLaunchingWithOptions:(NSDictionary *)options {
    self.window = [[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];
    UIViewController *root = [UIViewController new];
    root.view.backgroundColor = [UIColor colorWithRed:1 green:0 blue:1 alpha:1];
    self.window.rootViewController = root;
    [self.window makeKeyAndVisible];
    return YES;
}
@end
int main(int argc, char **argv) {
    @autoreleasepool { return UIApplicationMain(argc, argv, nil, NSStringFromClass(ProbeDelegate.class)); }
}
`,
  );
  writeFileSync(
    join(app, "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleName</key><string>Probe</string>
  <key>CFBundleIdentifier</key><string>${bundleId}</string>
  <key>CFBundleExecutable</key><string>Probe</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
  <key>MinimumOSVersion</key><string>16.0</string>
  <key>UIDeviceFamily</key><array><integer>1</integer></array>
  <key>UILaunchScreen</key><dict/>
</dict></plist>
`,
  );
  await exec(
    "xcrun",
    [
      "--sdk",
      "iphonesimulator",
      "clang",
      "-target",
      "arm64-apple-ios16.0-simulator",
      "-fobjc-arc",
      "-framework",
      "Foundation",
      "-framework",
      "UIKit",
      source,
      "-o",
      join(app, "Probe"),
    ],
    { timeout: 60_000 },
  );
}
