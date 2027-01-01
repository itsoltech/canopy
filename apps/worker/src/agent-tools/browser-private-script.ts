import { PRIVATE_FIELDS } from "./browser-private-policy.ts";

// This object lives in a Chrome isolated world for one observation. The page never
// receives references and the model never supplies a selector, expression or URL to Chrome.
export const PRIVATE_VIEW = String.raw`(() => {
  "use strict";
  if (
    !document.body ||
    document.designMode === "on" ||
    !/^https?:$/.test(location.protocol) ||
    location.origin === "null" ||
    window !== top
  )
    return null;
  ${PRIVATE_FIELDS}
  const page = location.href;
  // Chrome keeps this isolated world for the document. Each handback uses a new world.
  const drafts = (globalThis.canopyDrafts ??= new WeakMap());
  const omit =
    "input,textarea,select,option,datalist,output,script,style,noscript,template,object,iframe,canvas,svg,[hidden],[inert],[contenteditable],[role=textbox],[role=combobox],[role=searchbox],[role=spinbutton],[aria-hidden=true]";
  const visible = (el) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    !el.isContentEditable &&
    !el.closest("[hidden],[inert],[aria-hidden=true],[contenteditable]");
  const words = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let text = "",
      remaining = 20000;
    while (walker.nextNode()) {
      if (--remaining < 0) throw Error();
      const node = walker.currentNode;
      const el = node.parentElement;
      if (!el || el.closest(omit) || !visible(el)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (!range.getClientRects().length) continue;
      const part = node.data.trim();
      if (part) text += part + "\n";
      if (text.length > 32768) throw Error();
    }
    return text.trim();
  };

  const risk = (text) => {
    const value = normalize(text);
    return (
      /^place$/.test(value) ||
      /płacę/i.test(text) ||
      indicators.some((pattern) => pattern.test(value)) ||
      /\b(pay|payment|payments|checkout|purchase|buy|order now|place order|submit order|confirm order|complete order|send money|charge|transfer funds|pay now|subscribe now|zaplat|place teraz|kup|kupuje|zamow|zamawiam|potwierdz zamowienie|zloz zamowienie|oplac|przelew|platnosc|platnosci|bezahlen|kaufen|payer|acheter|pagar|comprar)\b/.test(
        value,
      ) ||
      /\b(captcha|recaptcha|login|log in|sign in|zaloguj|secret|token|reveal|api key|recovery|passkey|clipboard|upload|download)\b/.test(
        value,
      )
    );
  };
  const privateField = (field) =>
    sensitive(field, "123") ||
    risk(hints(field)) ||
    field.matches(
      "input[type=file],input[type=email],input[type=tel],[autocomplete]:not([autocomplete=off i]):not([autocomplete=on i]):not([autocomplete=language i])",
    );
  const destination = (url, target) => {
    const next = URL.parse(url, document.baseURI);
    if (
      !next ||
      next.origin !== location.origin ||
      !/^https?:$/.test(next.protocol) ||
      next.username ||
      next.password ||
      (target && target.toLowerCase() !== "_self")
    )
      return false;
    try {
      return (
        !risk(decodeURIComponent(next.pathname)) &&
        !risk(decodeURIComponent(next.hash)) &&
        [...next.searchParams].every(([key, value]) => !risk(key) && !risk(value))
      );
    } catch {
      return false;
    }
  };
  const baseTarget = () => document.querySelector("base[target]")?.target || "";
  const formState = (el) => {
    const form = el.form;
    if (!form) return "";
    const action = el.hasAttribute("formaction") ? el.formAction : form.action;
    const target = el.getAttribute("formtarget") || form.target || baseTarget();
    if (
      typeof action !== "string" ||
      typeof target !== "string" ||
      !destination(action, target) ||
      risk(hints(form)) ||
      form.querySelector("[contenteditable],iframe,object")
    )
      return null;
    // Named controls can shadow form.elements, including controls outside the form.
    const collection = Reflect.get(HTMLFormElement.prototype, "elements", form);
    if (!(collection instanceof HTMLFormControlsCollection) || collection.length > 256) return null;
    const controls = Array.from(collection);
    if (
      controls.some((field) => {
        if (
          field.matches("input[type=hidden]") &&
          /^(?:_?csrf(?:middleware)?(?:_?token)?|authenticity_token)$/i.test(field.name)
        )
          return false;
        if (field.matches("button,input[type=submit],input[type=button]"))
          return risk(hints(field)) || risk(field.textContent) || risk(field.value);
        if (!field.matches("input,textarea,select")) return !field.matches("fieldset,output");
        if (privateField(field)) return true;
        return (
          field.matches(
            "textarea,input:not([type=hidden],[type=checkbox],[type=radio],[type=submit],[type=button],[type=reset])",
          ) &&
          field.value &&
          drafts.get(field) !== field.value
        );
      })
    )
      return null;
    const state = controls.map((field) => [field.type, field.name, field.value, field.checked, field.disabled]);
    return JSON.stringify([action, target, form.method, el.formMethod, form.enctype, el.formEnctype, state]);
  };
  const describe = (el) => {
    if (
      !(el instanceof HTMLElement) ||
      !el.isConnected ||
      el.ownerDocument !== document ||
      !visible(el) ||
      el.matches(":disabled,[aria-disabled=true],[readonly],[download],[popoverTarget],[commandfor]") ||
      getComputedStyle(el).pointerEvents === "none" ||
      !el.getClientRects().length ||
      (el.closest("label") && el.matches("a,button"))
    )
      return;
    const link = el.matches("a");
    const button = el.matches("button");
    if (button && risk(el.value)) return;
    const label = (link || button ? words(el) : [...el.labels].map(words).join(" ")).replace(/\s+/g, " ").trim();
    if (!label || label.length > 180 || risk(label) || risk(hints(el))) return;
    const state = formState(el);
    if (state === null) return;
    let kind,
      options = [];
    if (link) {
      if (!destination(el.href, el.target || baseTarget()) || el.hasAttribute("ping")) return;
      kind = "link";
    } else if (button) {
      if (el.type === "reset" || el.querySelector("input,textarea,select,[contenteditable]")) return;
      kind = "button";
    } else {
      if (privateField(el)) return;
      if (el.matches("select")) {
        if (el.multiple || el.options.length > 50) return;
        options = [...el.options]
          .filter((o) => !o.matches(":disabled,[hidden]") && !o.closest("[hidden]"))
          .map((o) => o.label);
        if (!options.length || options.some((o) => o.length > 100 || risk(o))) return;
        kind = "select";
      } else if (el.type === "checkbox") kind = "checkbox";
      else if (el.matches("textarea") || ["text", "search"].includes(el.type)) {
        if (el.value || el.defaultValue) return;
        kind = "textbox";
      } else return;
    }
    // The fingerprint stays inside Chrome. It is never included in the observation.
    const fingerprint = JSON.stringify([
      kind,
      label,
      state,
      el.id,
      el.name,
      el.type,
      el.href,
      el.target,
      el.checked,
      el.value,
      el.autocomplete,
      el.getAttribute("aria-label"),
      el.getAttribute("onclick"),
      options,
      kind === "select" ? [...el.options].map((o) => [o.value, o.disabled, o.selected]) : null,
    ]);
    return { kind, label, options, fingerprint, form: el.form };
  };

  const text = words(document.body);
  const items = new Map(),
    controls = [];
  let remaining = 2048;
  for (const el of document.querySelectorAll("a[href],button,input,textarea,select")) {
    if (--remaining < 0 || items.size >= 128) break;
    const info = describe(el);
    if (!info) continue;
    const ref = "@e" + crypto.getRandomValues(new Uint32Array(1))[0];
    if (items.has(ref)) continue;
    items.set(ref, { el, info });
    controls.push({ ref, kind: info.kind, label: info.label, options: info.options });
  }
  return {
    observation: { text, controls },
    act(ref, verb, value) {
      const item = items.get(ref);
      items.clear();
      if (!item || page !== location.href || document.designMode === "on" || !fieldsClear()) return false;
      const { el, info } = item;
      const now = describe(el);
      if (!now || now.fingerprint !== info.fingerprint || now.form !== info.form) return false;
      if (verb === "click" && (now.kind === "button" || now.kind === "link")) el.click();
      else if ((verb === "check" || verb === "uncheck") && now.kind === "checkbox") {
        if (el.checked !== (verb === "check")) el.click();
      } else {
        if (verb === "fill" && now.kind === "textbox" && !sensitive(el, value)) {
          el.value = value;
          drafts.set(el, value);
        } else if (verb === "select" && now.kind === "select" && now.options.includes(value)) {
          const options = [...el.options].filter((o) => o.label === value);
          if (options.length !== 1 || sensitive(el, options[0].value)) return false;
          el.selectedIndex = options[0].index;
        } else return false;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        if (el.isConnected && !privateField(el)) el.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return true;
    },
  };
})();`;
