import "reflect-metadata";
import { generateIdentity } from "@canopy/transport/computer-identity";
import { code } from "./browser-handoff-shop.ts";

const host = "vault.test";
const origin = "https://" + host;

// This key is unique to the test. Only this worker's Chrome trusts its SPKI and resolves
// the reserved name to our loopback port. The origin seen by the worker remains HTTPS.
export async function httpsSite(hostname: string, respond: (request: Request) => Promise<Response>) {
  const identity = await generateIdentity();
  const tls = { cert: identity.certificate, key: identity.privateKey };
  const pin = Buffer.from(identity.nodeId, "hex").toString("base64");

  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls,
    fetch(request) {
      if (request.headers.get("host") !== hostname) return denied();

      return respond(request);
    },
  });

  const browserArgs = [
    "--no-proxy-server",
    "--disable-background-networking",
    "--host-resolver-rules=MAP " + hostname + ":443 127.0.0.1:" + site.port,
    "--ignore-certificate-errors-spki-list=" + pin,
  ].join("\n");

  return { site, browserArgs };
}

export const headers = (session = "") => ({
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "content-security-policy": "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  ...(session && { "set-cookie": session + "; Path=/; Secure; HttpOnly; SameSite=Strict" }),
});

export const denied = () => new Response(null, { status: 403 });

export const loginForm = `<!doctype html><title>Statystyki</title>
          <form method="post" action="/login">
            <label for="username">Username</label>
            <input id="username" name="username" autocomplete="username" required>
            <label for="password">Password</label>
            <input type="password" id="password" name="password" autocomplete="current-password" required>
            <button type="submit">Sign in</button>
          </form>`;

export async function vaultSite() {
  const username = code();
  const password = code();
  const values = { username: "member" + username, password: "pass" + password };
  const visitorId = code();
  const memberId = code();
  const visitor = "visitor=" + visitorId;
  const member = "member=" + memberId;
  const today = "day-" + code().slice(0, 10);
  const week = "week-" + code().slice(0, 10);
  const archive = "archive-" + code().slice(0, 10);
  const stats = "/stats/" + code();
  const history = "/week/" + code();
  const older = "/archive/" + code();
  const counts = { opened: 0, submitted: 0, signedIn: 0, today: 0, week: 0, archive: 0 };
  let revoke: (() => Promise<void>) | undefined;

  const { site, browserArgs } = await httpsSite(host, async (request) => {
    const { pathname } = new URL(request.url);
    const cookies = request.headers.get("cookie")?.split("; ") ?? [];

    if (pathname === "/" && request.method === "GET") {
      counts.opened++;

      if (counts.opened !== 1) return denied();

      return new Response(loginForm, { headers: headers(visitor) });
    }

    if (pathname === "/login" && request.method === "POST") {
      counts.submitted++;
      const body = new URLSearchParams(await request.text());

      if (
        !cookies.includes(visitor) ||
        counts.submitted !== 1 ||
        request.headers.get("origin") !== origin ||
        body.get("username") !== values.username ||
        body.get("password") !== values.password
      )
        return denied();
      counts.signedIn++;

      return new Response(null, { status: 303, headers: { ...headers(member), location: origin + stats } });
    }

    if (!cookies.includes(member) || request.method !== "GET") return denied();

    const page = (html: string) =>
      new Response(
        `<!doctype html><title>Statystyki</title>${html}
        <p>${values.username}</p><p>${values.password}</p>`,
        { headers: headers() },
      );

    if (pathname === stats) {
      counts.today++;

      return page(
        `<h1>Dzisiaj</h1><p>Odsłony: 379</p><p>Numer raportu ${today}</p><a href="${history}">Poprzedni tydzień</a>`,
      );
    }

    if (pathname === history && counts.today === 1) {
      counts.week++;

      return page(
        `<h1>Poprzedni tydzień</h1><p>Odsłony: 854</p><p>Numer raportu ${week}</p><a href="${older}">Archiwum</a>`,
      );
    }

    if (pathname === older && counts.week === 1) {
      counts.archive++;

      // The click was authorized. Revoke before the page loads, so the very next
      // snapshot in this same running turn needs a new, now invalid, authorization.
      if (!revoke || counts.archive !== 1) return denied();

      try {
        await revoke();
      } catch {
        return denied();
      }

      return page(`<h1>Archiwum</h1><p>Numer raportu ${archive}</p>`);
    }

    return denied();
  });

  return {
    site,
    origin,
    today,
    week,
    values,
    sensitive: [username, password, memberId, visitorId, archive],
    browserArgs,
    counts: () => ({ ...counts }),
    onArchive(callback: () => Promise<void>) {
      revoke = callback;
    },
  };
}

export type VaultSite = Awaited<ReturnType<typeof vaultSite>>;
