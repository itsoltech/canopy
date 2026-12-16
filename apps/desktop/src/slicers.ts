import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { constants } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";

interface Slicer {
  id: string;
  name: string;
  mac: string[];
  windows: { folder: RegExp; executable: string; vendor?: string };
  linux: string[];
  flatpak?: string;
}

const slicers: Slicer[] = [
  {
    id: "bambu-studio",
    name: "Bambu Studio",
    mac: ["BambuStudio", "Bambu Studio"],
    windows: { folder: /^Bambu ?Studio$/i, executable: "bambu-studio.exe" },
    linux: ["bambu-studio", "BambuStudio"],
    flatpak: "com.bambulab.BambuStudio",
  },
  {
    id: "orca-slicer",
    name: "OrcaSlicer",
    mac: ["OrcaSlicer"],
    windows: { folder: /^Orca ?Slicer$/i, executable: "orca-slicer.exe" },
    linux: ["orca-slicer", "OrcaSlicer"],
    flatpak: "com.orcaslicer.OrcaSlicer",
  },
  {
    id: "creality-print",
    name: "Creality Print",
    mac: ["Creality Print", "CrealityPrint"],
    windows: { vendor: "Creality", folder: /^Creality ?Print(?: \d+(?:\.\d+)*)?$/i, executable: "CrealityPrint.exe" },
    linux: ["CrealityPrint", "creality-print", "crealityprint"],
  },
  {
    id: "prusa-slicer",
    name: "PrusaSlicer",
    mac: ["PrusaSlicer"],
    windows: { vendor: "Prusa3D", folder: /^PrusaSlicer(?: \d+(?:\.\d+)*)?$/i, executable: "prusa-slicer.exe" },
    linux: ["prusa-slicer", "PrusaSlicer"],
    flatpak: "com.prusa3d.PrusaSlicer",
  },
  {
    id: "cura",
    name: "UltiMaker Cura",
    mac: ["UltiMaker Cura"],
    windows: { folder: /^UltiMaker Cura(?: \d+(?:\.\d+)*)?$/i, executable: "UltiMaker-Cura.exe" },
    linux: ["cura", "UltiMaker-Cura", "UltiMaker-Cura-x86_64"],
    flatpak: "com.ultimaker.cura",
  },
  {
    id: "super-slicer",
    name: "SuperSlicer",
    mac: ["SuperSlicer"],
    windows: { folder: /^SuperSlicer$/i, executable: "superslicer.exe" },
    linux: ["superslicer", "SuperSlicer"],
  },
];

type Launch = (project: string) => Promise<void>;

const execute = promisify(execFile);

async function start(command: string, args: string[]) {
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  await once(child, "spawn");
  child.unref();
}

async function executable(path: string) {
  try {
    await access(path, constants.X_OK);

    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}

async function macLauncher({ mac }: Slicer): Promise<Launch | undefined> {
  for (const root of ["/Applications", join(homedir(), "Applications")]) {
    for (const name of mac) {
      const bundle = join(root, name + ".app");
      const info = await stat(join(bundle, "Contents/Info.plist")).catch(() => undefined);

      if (info?.isFile())
        return async (project) => {
          await execute("/usr/bin/open", ["-a", bundle, project], { timeout: 10_000 });
        };
    }
  }

  return undefined;
}

async function linuxLauncher({ linux, flatpak }: Slicer): Promise<Launch | undefined> {
  for (const root of ["/usr/bin", "/usr/local/bin", join(homedir(), ".local/bin")]) {
    for (const name of linux) {
      const binary = join(root, name);

      if (await executable(binary)) return (project) => start(binary, [project]);
    }
  }

  for (const name of linux) {
    const image = join(homedir(), "Applications", name + ".AppImage");

    if (await executable(image)) return (project) => start(image, [project]);
  }

  if (!flatpak || !(await executable("/usr/bin/flatpak"))) return;

  for (const root of [join(homedir(), ".local/share/flatpak"), "/var/lib/flatpak"]) {
    if (await executable(join(root, "exports/bin", flatpak)))
      return (project) => start("/usr/bin/flatpak", ["run", "--file-forwarding", flatpak, "@@", project, "@@"]);
  }

  return undefined;
}

async function windowsLauncher({ windows }: Slicer): Promise<Launch | undefined> {
  const roots = new Set([process.env["ProgramW6432"], process.env["ProgramFiles"], process.env["ProgramFiles(x86)"]]);
  const local = process.env["LOCALAPPDATA"];

  if (local) roots.add(join(local, "Programs"));

  for (const root of roots) {
    if (!root || !isAbsolute(root)) continue;

    for (const directory of windows.vendor ? [join(root, windows.vendor), root] : [root]) {
      const names = await readdir(directory).catch(() => []);
      const folders = names.filter((name) => windows.folder.test(name));
      folders.sort((a, b) => b.localeCompare(a, "en", { numeric: true }));

      for (const folder of folders) {
        const binary = join(directory, folder, windows.executable);

        if (await executable(binary)) return (project) => start(binary, [project]);
      }
    }
  }

  return undefined;
}

function launcher(slicer: Slicer) {
  switch (process.platform) {
    case "darwin":
      return macLauncher(slicer);
    case "win32":
      return windowsLauncher(slicer);
    case "linux":
      return linuxLauncher(slicer);
  }

  return undefined;
}

export async function listSlicers() {
  const installed = await Promise.all(slicers.map(launcher));

  return slicers.flatMap(({ id, name }, index) => (installed[index] ? [{ id, name }] : []));
}

/** Resolve again on open. Neither a cached path nor a renderer-provided command can select an executable. */
export async function slicerLauncher(id: string) {
  const slicer = slicers.find((entry) => entry.id === id);

  if (!slicer) throw new Error("Unknown slicer");
  const launch = await launcher(slicer);

  if (!launch) throw new Error("The selected slicer is unavailable");

  return launch;
}
