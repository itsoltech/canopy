import { execFile } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { isJsonArray, isJsonObject, objectOf, objectsOf, parseObject, str, type JsonObject } from "@canopy/domain/json";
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

export function iosSimulatorEnvironment(home: string) {
  const tmp = join(home, "tmp");
  mkdirSync(tmp, { recursive: true, mode: 0o700 });

  return {
    HOME: home,
    PATH: process.env["PATH"],
    TMPDIR: tmp,
    DEVELOPER_DIR: process.env["DEVELOPER_DIR"],
    AGENT_DEVICE_STATE_DIR: join(home, "state"),
    AGENT_DEVICE_DAEMON_TRANSPORT: "socket",
    AGENT_DEVICE_IOS_SIMULATOR_DEVICE_SET: join(home, "simulators"),
    AGENT_DEVICE_IOS_RUNNER_LEASE_DIR: join(home, "runner-leases"),
    npm_config_cache: join(home, "npm-cache"),
  };
}

export type IosSimulatorEnvironment = ReturnType<typeof iosSimulatorEnvironment>;

export async function createIosSimulator(env: IosSimulatorEnvironment, cleanup: AsyncDisposableStack) {
  const set = env.AGENT_DEVICE_IOS_SIMULATOR_DEVICE_SET;
  mkdirSync(set, { mode: 0o700 });

  const simctl = async (...args: string[]) =>
    (
      await exec("xcrun", ["simctl", "--set", set, ...args], {
        env,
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
    async boot() {
      await simctl("boot", id);
      booted = true;
      await simctl("bootstatus", id);
    },
    async installedBundleId() {
      const app = await simctl("get_app_container", id, bundleId, "app");

      return (
        await exec("plutil", ["-extract", "CFBundleIdentifier", "raw", "-o", "-", join(app, "Info.plist")], {
          env,
          timeout: 15_000,
        })
      ).stdout.trim();
    },
  };
}

/** Run only on failed discovery. Project subprocess output locally before the test reports it. */
export async function diagnoseIosDiscovery(
  env: IosSimulatorEnvironment,
  executable: string,
  version: string,
  id: string,
) {
  const deadline = AbortSignal.timeout(35_000);
  const results: string[] = [];

  const probe = async (
    label: string,
    file: string,
    args: string[],
    limit: number,
    project: (stdout: string) => string,
  ) => {
    if (deadline.aborted) {
      results.push(`${label}=budget-exhausted`);

      return;
    }

    const started = performance.now();
    const signal = AbortSignal.any([deadline, AbortSignal.timeout(limit)]);

    const value = await new Promise<string>((resolve) => {
      execFile(file, args, { env, signal, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        if (signal.aborted) return resolve("timeout");

        if (!error) return resolve(project(stdout));
        const code = str(objectOf(parseObject(stdout)["error"])["code"]);

        if (["DAEMON_UNAVAILABLE", "TOOL_MISSING", "COMMAND_FAILED", "INVALID_ARGS"].includes(code))
          return resolve(code);
        resolve(Number.isInteger(error.code) ? `exit-${error.code}` : "failed");
      });
    });

    results.push(`${label}=${value}(${Math.round(performance.now() - started)}ms)`);
  };

  const targetState = (devices: JsonObject[], key: string) => {
    const device = devices.find((item) => str(item[key]).toLowerCase() === id.toLowerCase());

    if (!device) return "missing";

    return device["state"] === "Booted" || device["booted"] === true ? "booted" : "present";
  };

  const control = ["--json", "--daemon-transport", "socket", "--session", "canopy-device-pool"];
  await probe("version", executable, ["--version"], 4_000, (s) =>
    s.trim().split(/\s+/).includes(version) ? "pinned" : "mismatch",
  );
  await probe(
    "simctl",
    "xcrun",
    ["simctl", "--set", env.AGENT_DEVICE_IOS_SIMULATOR_DEVICE_SET, "list", "-j"],
    8_000,
    (s) => {
      const devices = parseObject(s)["devices"];

      return isJsonObject(devices) ? targetState(Object.values(devices).flatMap(objectsOf), "udid") : "invalid";
    },
  );
  await probe("devices", executable, [...control, "devices"], 16_000, (s) => {
    const devices = objectOf(parseObject(s)["data"])["devices"];

    return isJsonArray(devices) ? targetState(objectsOf(devices), "id") : "invalid";
  });
  await probe("sessions", executable, [...control, "session", "list"], 6_000, (s) => {
    const sessions = objectOf(parseObject(s)["data"])["sessions"];

    return isJsonArray(sessions) ? `count-${sessions.length}` : "invalid";
  });

  return results.join(", ");
}

/** A simulator-only bundle with a known screen color. No Xcode project, signing identity or provisioning profile. */
export async function buildSimulatorApp(workspace: string, env: IosSimulatorEnvironment) {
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
    { env, timeout: 60_000 },
  );
}
