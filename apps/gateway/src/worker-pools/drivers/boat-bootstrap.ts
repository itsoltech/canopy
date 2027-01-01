// oxlint-disable-next-line typescript/triple-slash-reference -- Consumers outside gateway need this ambient service file declaration.
/// <reference path="./boat-bootstrap-service.d.ts" />
import { boatAutoImage } from "@canopy/domain/pool-editor";
import { CANOPY_VERSION } from "@canopy/domain/release/version";
import service from "../../../../../deploy/worker-pools/canopy-worker.service" with { type: "text" };
import { InvalidError } from "../../errors.ts";
import type { PoolTemplate } from "../driver.ts";
import { isSandboxId, result, type boatApi } from "./boat-api.ts";
import { boatWorkerRelease } from "./boat-bootstrap-release.ts";
import { installBoatTailscale } from "./boat-tailscale.ts";

type Worker = Awaited<ReturnType<typeof boatWorkerRelease>>;

const path = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

// Boat ships system-wide coding agents. If this account cannot use the selected CLI,
// install that provider's official npm package without running its scripts as root.
export function workerInstaller(cli: "codex" | "claude", worker: Worker, tailscale = false) {
  const pkg = cli === "codex" ? "@openai/codex" : "@anthropic-ai/claude-code";

  return `{
umask 022
cd /
test "$(id -u)" = 0
test "$(uname -m)" = x86_64
test -d /run/systemd/system
test ! -e /home/canopy && test ! -L /home/canopy || exit 1
test ! -L /workspace
if getent passwd canopy; then exit 1; fi

packages() {
  apt-get -o Acquire::Retries=2 update
  apt-get install -y --no-install-recommends "$@"
}
if ! command -v git || ! command -v ssh || ! command -v curl || ! test -s /etc/ssl/certs/ca-certificates.crt; then
  packages ca-certificates curl git openssh-client
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -q -fsSL --proto '=https' --proto-redir '=https' --connect-timeout 15 --max-time 120 \
  -o "$tmp/worker" '${worker.url}'
printf '%s  %s\\n' '${worker.sha256}' "$tmp/worker" | sha256sum --check --status -
install -D -m 0755 "$tmp/worker" /usr/local/bin/canopy-worker
useradd --create-home --user-group --shell /bin/bash canopy
install -d -o canopy -g canopy -m 0700 /workspace

as_worker() {
  runuser -u canopy -- env -i HOME=/home/canopy USER=canopy PATH="/home/canopy/.local/bin:$PATH" "$@"
}
as_worker test -w /workspace
as_worker git --version
test "$(as_worker /usr/local/bin/canopy-worker --version)" = '${worker.version}'
if ! as_worker ${cli} --version; then
  if ! command -v npm; then packages nodejs npm; fi
  as_worker npm install -g --prefix /home/canopy/.local --registry=https://registry.npmjs.org/ --no-audit --no-fund ${pkg}@latest
  as_worker ${cli} --version
  install -d /etc/systemd/system/canopy-worker.service.d
  printf '[Service]\\nEnvironment="PATH=/home/canopy/.local/bin:%s"\\n' "$PATH" > /etc/systemd/system/canopy-worker.service.d/path.conf
fi

cat > "$tmp/unit" <<'CANOPY_UNIT'
${service.trim().replaceAll("\r\n", "\n")}
CANOPY_UNIT
install -m 0644 "$tmp/unit" /etc/systemd/system/canopy-worker.service
${tailscale ? installBoatTailscale : ""}
systemctl daemon-reload
systemctl disable --now canopy-worker.service
test "$(systemctl is-enabled canopy-worker.service)" = disabled
test ! -e /home/canopy/.config/canopy/worker.json
test ! -L /home/canopy/.config/canopy/worker.json
} </dev/null
`;
}

export async function checkBoatBootstrap(): Promise<void> {
  await boatWorkerRelease(CANOPY_VERSION, process.env);
}

export async function bootstrapBoat(
  request: ReturnType<typeof boatApi>,
  id: string,
  template: PoolTemplate,
  signal?: AbortSignal,
): Promise<void> {
  signal?.throwIfAborted();
  const { provider } = template;

  if (
    !isSandboxId(id) ||
    template.driver !== "boat" ||
    template.image !== boatAutoImage ||
    template.runSetup ||
    (provider !== "codex" && provider !== "claude")
  )
    throw new InvalidError("Check the automatic Boat worker settings.");

  const release = await boatWorkerRelease(CANOPY_VERSION, process.env, signal);
  signal?.throwIfAborted();

  const response = await request(`sandboxes/${id}/commands`, result, {
    method: "POST",
    body: {
      user: "root",
      command: `/usr/bin/env -i HOME=/root PATH=${path} DEBIAN_FRONTEND=noninteractive /bin/sh -eu -s >/dev/null 2>&1`,
      stdin: workerInstaller(provider, release, template.tailscale),
      timeoutSeconds: 240,
    },
    timeoutMs: 260_000,
    ...(signal && { signal }),
  });

  signal?.throwIfAborted();

  if (response.timedOut || !response.success || response.exitCode !== 0)
    throw new InvalidError(
      "Canopy couldn’t prepare the Boat sandbox. Check access to GitHub Releases and the package registries.",
    );
}
