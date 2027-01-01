import { isIP } from "node:net";

export function publicIpv4(address: string): boolean {
  if (isIP(address) !== 4) return false; // IPv4-only connections avoid mapped IPv6 and local IPv6 ranges.
  const [a = 0, b = 0, c = 0] = address.split(".").map(Number);

  return (
    ![0, 10, 127].includes(a) &&
    a < 224 &&
    address !== "168.63.129.16" &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && [0, 2].includes(c)) || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113) &&
    !(a === 100 && b >= 64 && b <= 127)
  );
}
