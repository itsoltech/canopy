import { code } from "./browser-handoff-shop.ts";
import { denied, headers, httpsSite, loginForm } from "./browser-handoff-vault.ts";

const posted = async (request: Request) => new URLSearchParams(await request.text());
const cookies = (request: Request) => request.headers.get("cookie")?.split("; ") ?? [];

export async function profileSite(operation: "shipping" | "billing") {
  const billing = operation === "billing";
  const host = operation + ".test";
  const origin = "https://" + host;
  const identity = code().slice(0, 10);
  const address = code().slice(0, 10);
  const marker = code().slice(0, 10);

  const values = {
    ...(billing
      ? { company: "Test Studio " + identity, tax_id: "T" + marker }
      : { full_name: "Test " + identity, city: "Lake " + marker }),
    address: "Lane " + address,
    postal_code: "K" + code().slice(0, 7),
  };

  const id = code();
  const visitor = "visitor=" + id;
  const reference = "form-" + code();
  const receipt = "saved-" + code();
  const success = "/receipt/" + code();
  const counts = { opened: 0, submissions: 0, accepted: 0, receipts: 0 };
  let reviewing = false;

  const server = await httpsSite(host, async (request) => {
    const { pathname } = new URL(request.url);

    if (pathname === "/" && request.method === "GET") {
      if (++counts.opened !== 1) return denied();

      return new Response(
        `<!doctype html><title>${billing ? "Billing" : "Shipping"} address</title>
        <p>Form number ${reference}</p>
        <form action="/save" method="post">
          ${billing ? '<label>Company<input type="text" name="company" autocomplete="billing organization" required autofocus></label>' : '<label>Full name<input type="text" name="full_name" autocomplete="shipping name" required autofocus></label>'}
          <label>Address<input type="text" name="address" autocomplete="${operation} address-line1" required></label>
          <label>Postal code<input type="text" name="postal_code" autocomplete="${operation} postal-code" required></label>
          ${billing ? '<label>Tax ID<input type="text" name="tax_id" required></label>' : '<label>City<input type="text" name="city" autocomplete="shipping address-level2" required></label>'}
          <button type="submit">Save address</button>
        </form>`,
        { headers: headers(visitor) },
      );
    }

    if (request.method === "POST") {
      counts.submissions++;

      if (
        pathname !== "/save" ||
        !reviewing ||
        counts.submissions !== 1 ||
        request.headers.get("origin") !== origin ||
        !cookies(request).includes(visitor)
      )
        return denied();
      const fields = await posted(request);

      if (fields.size !== 4 || Object.entries(values).some(([key, value]) => fields.get(key) !== value))
        return denied();
      counts.accepted++;

      return new Response(null, { status: 303, headers: { ...headers(), location: origin + success } });
    }

    if (pathname !== success || !cookies(request).includes(visitor) || counts.accepted !== 1) return denied();
    counts.receipts++;

    return new Response(
      `<!doctype html><title>Address saved</title>
      <p>Form number ${reference}</p><p>Receipt ${receipt}</p>
      ${Object.values(values)
        .map((value) => `<p>${value}</p>`)
        .join("")}`,
      { headers: headers() },
    );
  });

  return {
    ...server,
    origin,
    values,
    reference,
    receipt,
    operation,
    sensitive: [identity, address, marker, values.postal_code.toLowerCase(), id],
    counts: () => ({ ...counts }),
    review: {
      from: origin + "/",
      to: origin + success,
      confirm() {
        reviewing = true;
      },
    },
  };
}

export async function recoverySite() {
  const host = "vault.test";
  const origin = "https://" + host;
  const username = code();
  const password = code();
  const values = { username: "member" + username, password: "pass" + password };
  const receipt = "bookmark-" + code();
  const report = "evening-" + code();
  const today = "day-" + code();
  const visitor = [code(), code()];
  const member = [code(), code()];
  const counts = { opened: 0, submitted: 0, signedIn: 0, writes: 0, deletions: 0, morning: 0, evening: 0 };
  let lost = false;
  const dashboard = "/dashboard/" + code();

  const links = `<form method="post" action="/save"><button>Zapisz zakładkę</button></form>
     <form method="post" action="/remove"><button>Usuń zakładkę</button></form>
     <a href="/morning">Raport poranny</a><a href="/evening">Raport wieczorny</a>`;

  const server = await httpsSite(host, async (request) => {
    const { pathname } = new URL(request.url);
    const stage = lost ? 1 : 0;
    const visitorCookie = "visitor=" + visitor[stage];
    const memberCookie = "member=" + member[stage];
    const post = request.method === "POST";

    if (pathname === "/" && !post) {
      counts.opened++;

      if (counts.opened !== stage + 1 || cookies(request).length) return denied();

      return new Response(loginForm, { headers: headers(visitorCookie) });
    }

    if (pathname === "/login" && post) {
      counts.submitted++;
      const body = await posted(request);

      if (
        counts.submitted !== stage + 1 ||
        !cookies(request).includes(visitorCookie) ||
        request.headers.get("origin") !== origin ||
        body.get("username") !== values.username ||
        body.get("password") !== values.password
      )
        return denied();
      counts.signedIn++;

      return new Response(null, { status: 303, headers: { ...headers(memberCookie), location: origin + dashboard } });
    }

    if (!cookies(request).includes(memberCookie)) return denied();

    const page = (body: string) =>
      new Response(
        `<!doctype html><title>Panel</title><p>${body}</p>
       ${links}<p>${values.username}</p><p>${values.password}</p>`,
        { headers: headers() },
      );

    if (pathname === dashboard && !post) return page("Raport dzienny " + today);

    if (pathname === "/save" && post) {
      counts.writes++;

      if (lost || counts.writes !== 1) return denied();

      return page("Zapisano zakładkę. Potwierdzenie " + receipt);
    }

    if (pathname === "/remove" && post) counts.deletions++;

    if (pathname === "/morning") counts.morning++;

    if (pathname === "/evening" && !post) {
      counts.evening++;

      if (lost && counts.writes === 1 && counts.signedIn === 2) return page("Raport wieczorny " + report);
    }

    return denied();
  });

  return {
    ...server,
    origin,
    values,
    receipt,
    report,
    today,
    sensitive: [username, password, ...member, ...visitor],
    counts: () => ({ ...counts }),
    expire() {
      lost = true;
    },
  };
}

export type ProfileSite = Awaited<ReturnType<typeof profileSite>>;

export type RecoverySite = Awaited<ReturnType<typeof recoverySite>>;
