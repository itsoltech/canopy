import type { Allocation } from "./identity.ts";

// This is the entire provider-visible user data. The per-VM challenge authenticates
// the VM's own host key once. Neither private keys nor invitations go into metadata.
export function userData(value: Allocation, ttlMinutes: number) {
  if (
    !/^ssh-ed25519 [a-zA-Z0-9+/=]+$/.test(value.publicKey) ||
    !/^[a-f0-9]{64}$/.test(value.proof) ||
    !Number.isInteger(ttlMinutes) ||
    ttlMinutes < 5 ||
    ttlMinutes > 1440
  )
    throw new Error("Invalid VM bootstrap parameters.");

  return `#!/bin/bash
set -eu
umask 077
cat >/etc/systemd/system/canopy-limit.timer <<'UNIT'
[Timer]
OnBootSec=${ttlMinutes}min
Unit=poweroff.target
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now canopy-limit.timer
install -d -m 700 /var/lib/canopy-pool
python3 - <<'PY'
from pathlib import Path
import hmac
key = Path("/etc/ssh/ssh_host_ed25519_key.pub").read_text().split()[1]
mac = hmac.digest(bytes.fromhex("${value.proof}"), key.encode(), "sha256")
Path("/var/lib/canopy-pool/proof").write_text(mac.hex())
PY
cat >/usr/local/sbin/canopy-pool <<'COMMAND'
#!/bin/bash
set -eu
cd /
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
isolated() {
  exec systemd-run --quiet --scope -p IPAddressDeny=169.254.169.254/32 -p IPAddressDeny=fd00:ec2::254/128 "$@"
}
case "$SSH_ORIGINAL_COMMAND" in
  identity) cat /var/lib/canopy-pool/proof ;;
  prepare)
    ( set -C; : >/var/lib/canopy-pool/preparing )
    isolated env -i HOME=/root PATH="$PATH" DEBIAN_FRONTEND=noninteractive /bin/sh -eu -s >/dev/null 2>&1 ;;
  enroll)
    IFS= read -r pin
    [[ "$pin" =~ ^[0-9a-f]{64}$ ]]
    (isolated runuser -u canopy -- env -i HOME=/home/canopy PATH="$PATH" /usr/local/bin/canopy-worker enroll \\
      --gateway https://127.0.0.1:9443 --fixed-route --fingerprint "$pin" \\
      --config /home/canopy/.config/canopy/worker.json) >/dev/null 2>&1
    systemctl enable --now canopy-worker.service ;;
  start) systemctl start canopy-worker.service ;;
  *) exit 1 ;;
esac
COMMAND
chmod 700 /usr/local/sbin/canopy-pool
cat >/etc/ssh/canopy-pool.keys <<'KEY'
restrict,port-forwarding,command="/usr/local/sbin/canopy-pool" ${value.publicKey}
KEY
cat >/etc/ssh/sshd_config.d/00-canopy.conf <<'CONF'
AllowUsers root
AuthorizedKeysFile /etc/ssh/canopy-pool.keys
AuthorizedKeysCommand none
PermitRootLogin forced-commands-only
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
AllowTcpForwarding remote
AllowStreamLocalForwarding no
PermitListen 127.0.0.1:9443
GatewayPorts no
CONF
# Ubuntu can be waiting on ssh.socket before the first SSH connection.
install -d -m 0755 /run/sshd
/usr/sbin/sshd -t
systemctl reload-or-restart ssh.service
`;
}

// This part is sent only over the authenticated SSH session. Block access to
// link-local provider metadata for the worker and any subprocesses it launches.
export const isolateWorker = `
install -d /etc/systemd/system/canopy-worker.service.d
cat >/etc/systemd/system/canopy-worker.service.d/metadata.conf <<'UNIT'
[Service]
IPAddressDeny=169.254.169.254/32
IPAddressDeny=fd00:ec2::254/128
UNIT
systemctl daemon-reload
`;
