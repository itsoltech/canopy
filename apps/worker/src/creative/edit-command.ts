import { spawn } from "node:child_process";
import { join } from "node:path";
import {
  isCreativePath,
  parseCreativeAction,
  type CreativeAction,
  type CreativePreview,
  type CreativeResult,
} from "@canopy/domain/creative-preview";
import { validExactThreadFilePath } from "@canopy/domain/thread-files";
import { governNodeSpawn, terminateProcessTree } from "@canopy/process-governor";
import { openFileMutation } from "../files/file-mutation-open.ts";
import { checkFileRoot } from "../files/file-root.ts";
import { isWithin } from "../git/worktrees.ts";
import { CreativeRenders } from "../runtime/creative-renders.ts";
import { CommandError } from "../runtime/host-types.ts";
import { threadShellEnvironment } from "../runtime/thread-shell-environment.ts";
import { workerCommand } from "../worker-command.ts";
import { captureInputs, checkedPreview, type EditGuard } from "./edit-guard.ts";
import { applySource, inspectRecipe, inspectSources } from "./edit-sources.ts";
import { exited } from "./process-tree.ts";
import { findRemotionProject } from "./project.ts";
import { currentPreview, isRevisionPath } from "./publish.ts";

interface Request {
  threadId: string;
  workspace: string;
  path: string;
  actionJson: string;
}

type Start = Extract<CreativeAction, { kind: "start" }>;

const standalone = new CreativeRenders();

function invalid(message: string) {
  return new CommandError("CREATIVE_EDIT_INVALID", message, true);
}

function checkedInput(root: string, path: string, extension: RegExp) {
  if (!validExactThreadFilePath(path) || !extension.test(path))
    throw invalid("Choose a project file in this workspace.");
  const absolute = join(root, path);
  const file = openFileMutation(absolute, "read", [root]);
  file.close();

  return absolute;
}

// Use a clean process for the project's own CLI, config, browser and bundler.
// Neither the worker's environment nor project logs travel over the control link.
async function run(
  root: string,
  out: string,
  preview: CreativePreview,
  action: Start,
  guard: EditGuard,
  signal: AbortSignal,
) {
  const [executable, ...prefix] = workerCommand();
  const { entry, props, scale } = action.recipe;

  const argv = [
    ...prefix,
    "creative-preview",
    "--entry",
    entry,
    "--composition",
    preview.composition,
    "--out",
    out,
    "--from",
    String(preview.from),
    "--to",
    String(preview.to),
    "--scale",
    String(scale),
    ...(props ? ["--props", props] : []),
    "--edit-guard",
    JSON.stringify(guard),
    ...(preview.caption ? ["--caption=" + preview.caption] : []),
  ];

  signal.throwIfAborted();

  const child = governNodeSpawn("harness", () =>
    spawn(executable, argv, {
      cwd: root,
      env: threadShellEnvironment(root),
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      windowsHide: true,
      detached: process.platform !== "win32",
    }),
  );

  const closed = exited(child);
  const disconnected = child.connected ? new Promise<void>((resolve) => child.once("disconnect", resolve)) : undefined;
  let force: ReturnType<typeof setTimeout> | undefined;
  let stopping: Promise<boolean> | undefined;

  const disconnect = () => {
    if (child.connected) child.disconnect();
  };

  // Closing IPC also reaches the CLI on Windows and if the worker dies. The CLI must have
  // time to drain its own renderer (5 s grace) and remove its scratch and staging directories.
  const cancel = () => {
    disconnect();
    force = setTimeout(() => {
      if (child.pid && child.exitCode === null && child.signalCode === null)
        stopping = terminateProcessTree(child.pid).catch(() => false);
    }, 8_000);
  };

  child.once("exit", disconnect);
  signal.addEventListener("abort", cancel, { once: true });

  try {
    const code = await closed;
    await disconnected;
    checkFileRoot(root, guard.rootIdentity);

    if (code !== 0) return;
    const next = currentPreview(out);

    return next?.previous === preview.revision ? next.revision : undefined;
  } finally {
    signal.removeEventListener("abort", cancel);
    clearTimeout(force);
    disconnect();
    await stopping;
  }
}

async function prepare(root: string, path: string, action: Start, signal: AbortSignal) {
  const out = join(root, path);
  checkFileRoot(root, action.rootIdentity);
  const entry = checkedInput(root, action.recipe.entry, /\.[cm]?[jt]sx?$/i);

  const props = action.recipe.props ? checkedInput(root, action.recipe.props, /\.json$/i) : undefined;
  const project = await findRemotionProject(entry);

  if (!isWithin(root, project.root)) throw invalid("Open the thread in the Remotion project directory.");
  const preview = checkedPreview(root, out, action.revision);

  if (preview.composition.startsWith("-") || preview.composition.includes("\0"))
    throw invalid("Choose a valid Remotion composition.");
  const inputs = captureInputs(root, project.root, entry, props, out);
  signal.throwIfAborted();
  const sha256 = action.edit ? await applySource(root, path, action, signal) : "";

  const guard = {
    revision: preview.revision,
    inputs,
    rootIdentity: action.rootIdentity,
    ...(action.edit && { saved: { path: action.edit.path, sha256 } }),
  };

  return { changed: !!action.edit, run: () => run(root, out, preview, action, guard, signal) };
}

async function dispatch(request: Request, renders: CreativeRenders): Promise<CreativeResult> {
  const { workspace, path, actionJson } = request;
  const action = parseCreativeAction(actionJson);

  if (!validExactThreadFilePath(path) || !isCreativePath(path) || isRevisionPath(path))
    throw invalid("Open the current .creative.json file to edit the project.");

  if (action.kind === "inspect")
    return action.row === undefined
      ? inspectRecipe(workspace, path, action.revision)
      : inspectSources(workspace, path, action.revision, action.row);

  if (action.kind === "start") return renders.start(request, (root, signal) => prepare(root, path, action, signal));

  return renders.status(request, action.id, action.kind === "cancel");
}

export async function creativeEdit(request: Request, renders = standalone) {
  try {
    return { resultJson: JSON.stringify(await dispatch(request, renders)) };
  } catch (cause) {
    if (cause instanceof CommandError) throw cause;
    throw invalid("Canopy could not open the project. Check the source files and install the project dependencies.");
  }
}
