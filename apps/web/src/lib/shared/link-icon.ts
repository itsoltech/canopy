import { parse } from "tldts";

// Use the ICANN boundary even on shared hosting. A private suffix would expose the tenant name.
export function iconDomain(host: string): string | undefined {
  if (host.length > 253 || !host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))
    return;
  const { domain, isIcann, publicSuffix } = parse(host, { extractHostname: false, allowPrivateDomains: false });

  if (!isIcann || !domain || publicSuffix === "onion" || host.endsWith(".arpa")) return;

  return domain;
}

export function linkIconDomain(href: string): string | undefined {
  if (!URL.canParse(href)) return;
  const url = new URL(href);

  if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.port) return;

  return iconDomain(url.hostname);
}
