import { poolNetwork, requirePoolConnection } from "../connection.ts";
import { result } from "./boat-api.ts";
import { BoatSetupError, privateMachine, type BoatBase } from "./boat-base.ts";
import { find } from "./boat.ts";

const relay = "127.0.0.1:9443";
const cli = "/usr/local/bin/tailscale --socket=/run/canopy-tailscale/daemon.sock";

// Extract the signed Ubuntu package without starting a vendor service on the fork source.
// The relay accepts only loopback connections. Its target is supplied by the gateway after the fork.
export const installBoatTailscale = `
. /etc/os-release
test "$ID" = ubuntu
command -v openssl || packages openssl
(
  cd "$tmp"
  chmod 0755 "$tmp"
  curl -q -fsS --proto '=https' --max-time 30 -o signing.gpg "https://pkgs.tailscale.com/stable/ubuntu/$VERSION_CODENAME.noarmor.gpg"
  echo '3e03dacf222698c60b8e2f990b809ca1b3e104de127767864284e6c228f1fb39  signing.gpg' | sha256sum --check --status -
  echo "deb [signed-by=$tmp/signing.gpg] https://pkgs.tailscale.com/stable/ubuntu $VERSION_CODENAME main" > tailscale.list
  apt_tail() {
    apt-get -o Dir::Etc::sourcelist="$tmp/tailscale.list" -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0 "$@"
  }
  apt_tail update
  apt_tail download tailscale
  dpkg-deb -x tailscale_*.deb unpacked
  install -m 0755 unpacked/usr/bin/tailscale /usr/local/bin/tailscale
  install -m 0755 unpacked/usr/sbin/tailscaled /usr/local/bin/tailscaled
)

cd /etc/systemd/system
cat > canopy-tailscale.service <<'UNIT'
[Service]
Type=exec
RuntimeDirectory=canopy-tailscale
RuntimeDirectoryMode=0700
ExecStart=/usr/local/bin/tailscaled --state=mem: --tun=userspace-networking --socket=/run/canopy-tailscale/daemon.sock --no-logs-no-support
StandardOutput=null
StandardError=null
UNIT
cat > canopy-gateway.socket <<'UNIT'
[Socket]
ListenStream=${relay}
Accept=yes
UNIT
cat > canopy-gateway@.service <<'UNIT'
[Service]
EnvironmentFile=/run/canopy-tailscale/target
ExecStart=${cli} nc $HOST $PORT
StandardInput=socket
StandardOutput=socket
StandardError=null
UNIT
cd /
`;

function verify(pin: string) {
  return `test "$(timeout 5 openssl s_client -connect ${relay} -alpn h2 </dev/null 2>/dev/null | openssl x509 -outform DER 2>/dev/null | sha256sum)" = "${pin}  -"`;
}

function join(host: string, port: string, id: string, pin: string) {
  // Pass the key to the CLI on a pipe, never in argv, systemd environment or a file.
  return `set -eu
exec >/dev/null 2>&1
IFS= read -r key
systemctl restart canopy-tailscale.service
for i in 1 2 3 4 5; do
  test ! -S /run/canopy-tailscale/daemon.sock || break
  sleep 1
done
test -S /run/canopy-tailscale/daemon.sock
printf 'HOST=%s\\nPORT=%s\\n' '${host}' '${port}' > /run/canopy-tailscale/target
printf '%s\\n' "$key" | ${cli} up --auth-key=file:/dev/stdin --hostname=canopy-${id.slice(3)} --accept-dns=false --accept-routes=false --shields-up --timeout=30s
unset key
systemctl start canopy-gateway.socket
for i in 1 2 3; do
  if ${verify(pin)}; then exit 0; fi
  sleep 1
done
exit 1`;
}

export async function connectBoat(base: BoatBase, resource: string, resume: boolean, signal?: AbortSignal) {
  const { store, template, request } = base;
  const { fingerprint } = requirePoolConnection(store, template);
  const id = privateMachine(await find(request, resource)).id;
  const path = "sandboxes/" + id + "/commands";

  if (resume) {
    // A warm resume may preserve a live node. Check the actual pinned TLS route before issuing another key.
    const check = await request(path, result, {
      method: "POST",
      body: { command: verify(fingerprint), user: "root", timeoutSeconds: 8 },
    });

    if (check.success && !check.timedOut && check.exitCode === 0) return;
  }

  const { gatewayUrl, key } = await poolNetwork(store, template, signal);
  const target = new URL(gatewayUrl);
  const command = join(target.hostname.replace(/^\[|\]$/g, ""), target.port || "443", id, fingerprint);

  const response = await request(path, result, {
    method: "POST",
    body: { command, user: "root", stdin: key + "\n", timeoutSeconds: 60 },
    timeoutMs: 70_000,
  });

  if (response.timedOut || !response.success || response.exitCode !== 0)
    throw new BoatSetupError(
      "The Boat worker couldn’t reach the gateway over Tailscale. Check the tag and access rules for the gateway port.",
    );
}
