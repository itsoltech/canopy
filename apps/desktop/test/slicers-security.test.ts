import { expect, test } from "bun:test";
import { readFile, readdir, stat, utimes, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { tempDirs } from "@canopy/testing";
import { expireSlicerProjects, openSlicerProject } from "../src/slicer-projects.ts";

const directory = tempDirs();
const project = new Uint8Array(80).fill(42);

project.set([0x50, 0x4b, 3, 4]);

test("slicer IPC input cannot select an executable, write outside the private directory or change the file type", async () => {
  const root = directory("canopy-slicer-");
  const authorize = () => {};
  const opened: string[] = [];

  const resolve = async () => async (path: string) => {
    opened.push(path);
  };

  await expect(openSlicerProject(root, process.execPath, "part.3mf", project, authorize)).rejects.toThrow(
    "Unknown slicer",
  );

  for (const name of ["../part.3mf", "..\\part.3mf", "/part.3mf", "a:part.3mf", "part.3mf.exe"])
    await expect(openSlicerProject(root, "cura", name, project, authorize, resolve)).rejects.toThrow("Invalid 3MF");

  await expect(openSlicerProject(root, "cura", "part.3mf", new Uint8Array(80), authorize, resolve)).rejects.toThrow(
    "Invalid 3MF",
  );
  expect(opened).toEqual([]);
  expect(await readdir(root)).toEqual([]);
});

test("revoking the desktop session during the copy prevents launch and removes the private copy", async () => {
  const root = directory("canopy-slicer-");
  let active = true;
  let launched = false;

  function authorize() {
    if (!active) throw new Error("Session revoked");
  }

  await expect(
    openSlicerProject(root, "cura", "part.3mf", project, authorize, async () => {
      active = false;

      return async () => {
        launched = true;
      };
    }),
  ).rejects.toThrow("Could not open the project");
  expect(launched).toBe(false);
  expect(await readdir(root)).toEqual([]);
});

test("slicers get distinct private byte-for-byte copies and expiry leaves fresh copies and additional files intact", async () => {
  const root = directory("canopy-slicer-");

  async function send() {
    const opened: string[] = [];
    await openSlicerProject(
      root,
      "cura",
      "Plate 1.3mf",
      project,
      () => {},
      async () => async (path) => {
        opened.push(path);
      },
    );
    const [path] = opened;

    if (!path) throw new Error("Slicer did not open");

    expect(basename(path)).toBe("Plate 1.3mf");
    expect(dirname(dirname(path))).toBe(root);
    expect(new Uint8Array(await readFile(path))).toEqual(project);

    if (process.platform !== "win32") {
      expect((await stat(dirname(path))).mode & 0o777).toBe(0o700);
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    }

    return path;
  }

  const expired = await send();
  const fresh = await send();
  const saved = await send();
  const edited = await send();
  const extra = join(dirname(saved), "changes.3mf");
  await writeFile(extra, "saved separately");

  for (const path of [expired, saved]) {
    await utimes(path, 1, 1);
    await utimes(dirname(path), 1, 1);
  }

  await writeFile(edited, "edited in place");
  await utimes(edited, 2, 2);
  await utimes(dirname(edited), 1, 1);
  await expireSlicerProjects(root);
  expect(await readFile(edited, "utf8")).toBe("edited in place");
  expect(await readdir(root)).not.toContain(basename(dirname(expired)));
  expect(new Uint8Array(await readFile(fresh))).toEqual(project);
  expect(await readFile(extra, "utf8")).toBe("saved separately");
});
