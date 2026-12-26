import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ResearchEvaluation } from "@canopy/contracts";
import { runProcess } from "@canopy/process-governor";
import { maxAssetBytes } from "./asset-request.ts";
import type { inputs } from "./files.ts";
import { executable, runEvaluator } from "./process.ts";

type Paths = Awaited<ReturnType<typeof inputs>>;

const isolation = [
  "--pull=never",
  "--network=none",
  "--user=65534:65534",
  "--cap-drop=ALL",
  "--security-opt=no-new-privileges",
  "--read-only",
  "--no-healthcheck",
  "--log-driver=none",
  "--cpus=1",
  "--memory=2g",
  "--memory-swap=2g",
  "--pids-limit=128",
  "--ulimit=nofile=1024:1024",
  "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=128m,mode=1777",
  // A sticky directory blocks O_CREAT on existing files owned by a different uid on Linux.
  "--tmpfs=/artifacts:rw,noexec,nosuid,nodev,size=64m,mode=0700,uid=65534,gid=65534",
  "--env=HOME=/tmp",
  "--env=TMPDIR=/tmp",
];

function bind(path: string, destination: string, writable = false) {
  // The Docker CLI parses mount options as CSV, including the host's temporary directory.
  if (/[,\r\n"]/.test(path)) throw new Error("Unsupported temporary path.");

  return `--mount=type=bind,src=${path},dst=${destination}${writable ? "" : ",readonly"}`;
}

async function mounts(tree: string, paths: Paths, outputPaths: readonly string[]) {
  const {
    AUTORESEARCH_CANDIDATE_PATH: candidate,
    AUTORESEARCH_METRICS_PATH: metrics,
    AUTORESEARCH_CACHE_PATH: cache,
    AUTORESEARCH_DATA_DIR: data,
  } = paths;

  // Keep the 64 MiB sandbox for scratch files. Only individual declared outputs get writable host files.
  const outputs: string[] = [];

  for (const path of outputPaths) {
    const target = join(paths.AUTORESEARCH_ARTIFACT_DIR, path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, "", { flag: "wx" });
    await chmod(target, 0o666);
    await utimes(target, 0, 0);
    outputs.push(bind(target, "/artifacts/" + path, true));
  }

  await writeFile(metrics, "", { flag: "wx" });
  await chmod(metrics, 0o666);
  await chmod(candidate, 0o644);

  if (cache) await chmod(cache, 0o666);

  const env = {
    ...paths,
    AUTORESEARCH_CANDIDATE_PATH: "/candidate.json",
    AUTORESEARCH_METRICS_PATH: "/metrics.json",
    AUTORESEARCH_ARTIFACT_DIR: "/artifacts",
    ...(data && { AUTORESEARCH_DATA_DIR: "/canopy-data" }),
    ...(cache && { AUTORESEARCH_CACHE_PATH: "/canopy-cache" }),
  };

  return [
    "--workdir=/project",
    bind(tree, "/project"),
    ...(data ? [bind(data, "/canopy-data")] : []),
    ...outputs,
    bind(candidate, "/candidate.json"),
    bind(metrics, "/metrics.json", true),
    ...(cache ? [bind(cache, "/canopy-cache", true)] : []),
    ...Object.entries(env).map(([name, value]) => `--env=${name}=${value}`),
  ];
}

export async function runContainer(
  request: ResearchEvaluation,
  command: string[],
  tree: string,
  home: string,
  env: NodeJS.ProcessEnv,
  paths: Paths | undefined,
  signal: AbortSignal,
  outputPaths: readonly string[] = [],
) {
  const docker = executable("docker", env, request.workspace);

  const inspect = await runProcess(
    {
      argv: [
        docker,
        "image",
        "inspect",
        "--format",
        '{{.Os}} {{.Id}}{{if index .Config "Volumes"}} volumes{{end}}',
        request.containerImage,
      ],
      cwd: home,
      env,
      signal,
      timeoutMs: 10_000,
      maxBytes: 4096,
    },
    { kind: "probe", signal },
  );

  // Refuse implicit writable volumes. Use the inspected local ID even if the tag changes during setup.
  const id = /^linux (sha256:[a-f0-9]{64})$/.exec(inspect.stdout.trim())?.[1];

  if (inspect.code !== 0 || !id) throw new Error("A local Linux image without volumes is required.");
  const name = "canopy-research-" + randomUUID();
  const cidFile = join(home, "container.id");
  const options = paths ? await mounts(tree, paths, outputPaths) : ["--workdir=/tmp"];
  const fileLimit = paths && outputPaths.length ? maxAssetBytes : 64 * 1024 ** 2;

  const create = [
    docker,
    "create",
    "--name",
    name,
    "--cidfile",
    cidFile,
    ...isolation,
    `--ulimit=fsize=${fileLimit}:${fileLimit}`,
    ...options,
    "--entrypoint",
    command[0]!,
    id,
    ...command.slice(1),
  ];

  signal.throwIfAborted();
  let target = name;

  try {
    // Let the daemon finish creating the stopped container before cleanup, even on cancellation.
    await runEvaluator(create, home, env, AbortSignal.timeout(10_000));
    const container = (await readFile(cidFile, "utf8")).trim();

    if (!/^[a-f0-9]{64}$/.test(container)) throw new Error("Missing container ID.");
    target = container;
    await runEvaluator([docker, "start", "--attach", container], home, env, signal);
  } finally {
    // Killing the client does not kill a running container. Remove it before reading any output.
    await runEvaluator([docker, "rm", "--force", "--volumes", target], home, env, AbortSignal.timeout(10_000));
  }
}
