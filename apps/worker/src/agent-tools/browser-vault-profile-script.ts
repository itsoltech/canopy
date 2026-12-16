import { PRIVATE_FIELDS } from "./browser-private-policy.ts";

// Only this closure retains the inspected elements. The page never supplies a selector,
// executable code, the profile operation or the set of fields the owner granted.
export const PROFILE_FORM = String.raw`(() => {
  "use strict";
  ${PRIVATE_FIELDS}
  const page = location.href;
  const tokens = new Map([
    ["name", "full_name"],
    ["organization", "company"],
    ["street-address", "address"],
    ["address-line1", "address"],
    ["address-level2", "city"],
    ["postal-code", "postal_code"],
    ["country", "country"],
    ["country-name", "country"],
    ["email", "email"],
    ["tel", "phone"],
  ]);
  const unsafe = (text) => {
    const value = normalize(text);
    return (
      indicators.some((pattern) => pattern.test(value)) ||
      /\b(pay|payment|payments|payable|buy|purchase|card|charge|bank|credit|debit|subscribe|transfer|order now|place order|confirm order|complete order|login|sign in|captcha|zaplat|zamow|zamawiam|karta|karty|przelew|platnosc|platnosci|kup|bezahlen|kaufen|payer|acheter|pagar|comprar)\b/.test(
        value,
      )
    );
  };
  const visible = (field) =>
    field.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    !field.closest("[hidden],[inert],[aria-hidden=true],[contenteditable]") &&
    !field.matches(":disabled,[aria-disabled=true],[readonly]") &&
    field.offsetWidth > 0 &&
    field.offsetHeight > 0 &&
    [...field.getClientRects()].some((rect) =>
      field.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
    );
  const identify = (field) => {
    const autocomplete = (field.getAttribute("autocomplete") || "").trim().toLowerCase();
    if (field.name === "tax_id" && (!autocomplete || autocomplete === "off"))
      return field.matches("input") && field.type === "text" ? { key: "tax_id" } : null;
    const match = /^(?:(section-[a-z0-9_-]+)\s+)?(billing|shipping)\s+([a-z0-9-]+)$/.exec(autocomplete);
    if (!match) return;
    const [, section = "", operation, token] = match;
    const key = tokens.get(token);
    if (!key) return;
    if (field.matches("select")) {
      if (key !== "country" || field.multiple) return;
    } else if (field.matches("textarea")) {
      if (token !== "street-address") return;
    } else if (
      !field.matches("input") ||
      !(
        field.type === "text" ||
        (field.type === "email" && key === "email" && !field.multiple) ||
        (field.type === "tel" && key === "phone")
      )
    )
      return;
    const name = normalize(field.name)
      .replace(/^(shipping|billing) /, "")
      .replaceAll(" ", "_");
    if ((name === "tax_id" || [...tokens.values()].includes(name)) && name !== key) return;
    return { key, operation, section };
  };

  const inspect = () => {
    if (
      location.href !== page ||
      location.protocol !== "https:" ||
      !isSecureContext ||
      window !== top ||
      window.opener ||
      document.readyState !== "complete" ||
      document.designMode === "on" ||
      !document.body ||
      document.forms.length !== 1 ||
      !fieldsClear() ||
      document.querySelector(
        "iframe,frame,object,embed,base,[form],[formaction],[formmethod],[formtarget],[formenctype],[formnovalidate],[dirname],[onsubmit],[oninput],[onchange],[contenteditable],[is]",
      ) ||
      [...document.querySelectorAll("*")].some((el) => el.shadowRoot)
    )
      return;

    const form = document.forms[0];
    const prop = (key) => Reflect.get(HTMLFormElement.prototype, key, form);
    const action = new URL(prop("action"));
    const purpose = [
      document.title,
      document.body.innerText,
      decodeURIComponent(location.pathname),
      decodeURIComponent(action.pathname + action.search),
      hints(form),
    ].join(" ");
    if (
      action.protocol !== "https:" ||
      action.origin !== location.origin ||
      action.username ||
      action.password ||
      action.hash ||
      prop("method") !== "post" ||
      prop("enctype") !== "application/x-www-form-urlencoded" ||
      !["", "_self"].includes(prop("target").toLowerCase()) ||
      prop("noValidate") ||
      unsafe(purpose)
    )
      return;
    const controls = Array.from(prop("elements"));
    if (
      controls.length > 16 ||
      controls.length !== document.querySelectorAll("input,textarea,select,button,fieldset,output").length
    )
      return;

    const fields = new Map();
    const names = new Set();
    let operation, section, submit;
    const context = [purpose];
    for (const field of controls) {
      if (field.form !== form || !form.contains(field) || !field.matches("button,input,textarea,select"))
        return;
      const hint = hints(field);
      if (unsafe(hint)) return;
      context.push(hint);
      if (field.type === "submit") {
        if (submit || !visible(field) || unsafe(field.value + " " + field.textContent)) return;
        submit = field;
        continue;
      }
      if (!field.name || names.has(field.name)) return;
      names.add(field.name);
      if (field.type === "hidden") {
        if (!/^(?:_?csrf(?:middleware)?(?:_?token)?|authenticity_token)$/i.test(field.name)) return;
        continue;
      }
      if (!visible(field) || field.value || field.defaultValue || field.list || sensitive(field, "example"))
        return;
      const identified = identify(field);
      if (!identified || fields.has(identified.key)) return;
      if (identified.operation) {
        operation ??= identified.operation;
        section ??= identified.section;
        if (operation !== identified.operation || section !== identified.section) return;
      }
      fields.set(identified.key, field);
    }
    // A tax-only form has no standard autocomplete token. Require an exact form name or ID.
    if (!operation && fields.has("tax_id")) operation = form.getAttribute("name") || form.getAttribute("id");
    if (!fields.size || !["shipping", "billing"].includes(operation)) return;
    const other = operation === "shipping" ? /\bbilling\b/ : /\bshipping\b/;
    if (other.test(normalize(context.join(" ")))) return;
    const signature = JSON.stringify(
      controls.map((el) => [el.name, el.type, el.getAttribute("autocomplete")]),
    );
    return { form, action: action.href, operation, controls, fields, signature };
  };
  const before = inspect();
  if (!before) return null;
  return (origin, operation, values) => {
    if (location.origin !== origin || operation !== before.operation) return false;
    const current = inspect();
    if (
      !current ||
      ["form", "action", "operation", "signature"].some((key) => current[key] !== before[key]) ||
      current.controls.some((el, index) => el !== before.controls[index])
    )
      return false;
    const changes = [];
    for (const [key, value] of Object.entries(values)) {
      const field = current.fields.get(key);
      if (
        !field ||
        before.fields.get(key) !== field ||
        (field.maxLength >= 0 && value.length > field.maxLength)
      )
        return false;
      if (field.matches("select")) {
        const matches = [...field.options].filter((option) => option.value === value);
        if (matches.length !== 1 || matches[0].matches(":disabled,[hidden]")) return false;
      }
      changes.push({ field, value, index: field.selectedIndex });
    }
    let complete = false;
    try {
      // Native setters only, without focusing, emitting events or invoking form submission.
      for (const { field, value } of changes) field.value = value;
      complete =
        changes.length > 0 &&
        changes.every(({ field, value }) => field.value === value && field.validity.valid);
      return complete;
    } finally {
      if (!complete)
        for (const { field, index } of changes) {
          if (field.matches("select")) field.selectedIndex = index;
          else field.value = "";
        }
    }
  };
})()`;
