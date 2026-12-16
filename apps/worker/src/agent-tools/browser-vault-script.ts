import { PRIVATE_FIELDS } from "./browser-private-policy.ts";

// The handle binds the exact controls and effective POST destination in a single document.
// Nothing from the page becomes executable code or a returned diagnostic.
export const VAULT_FORM = String.raw`(() => {
  "use strict";
  ${PRIVATE_FIELDS}
  const page = location.href;
  const unsafe = (text) => {
    const value = normalize(text);
    return (
      /sign ?up|register|registration|create|reset|recover|change|forgot|(?:new|repeat|old) ?(?:password|passwd|pass|pwd)|confirm|delete|update|rejestr|zmien|odzysk|zaloz|captcha|payment|checkout|purchase|subscribe|card|zaplat|platnos|zamow|\b(pay|buy|order|charge|transfer|kup)\b/.test(
        value,
      ) || paymentAndCodeIndicators.some((pattern) => pattern.test(value))
    );
  };
  const visible = (el) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    !el.closest("[hidden],[inert],[aria-hidden=true],[contenteditable]") &&
    !el.matches(":disabled,[aria-disabled=true]") &&
    el.offsetWidth > 0 &&
    el.offsetHeight > 0;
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
        "iframe,frame,object,embed,base,[form],[formaction],[formmethod],[formtarget],[formenctype],[formnovalidate],[dirname],[onsubmit],[contenteditable]",
      ) ||
      [...document.querySelectorAll("*")].some((el) => el.shadowRoot)
    )
      return;

    const form = document.forms[0];
    const prop = (key) => Reflect.get(HTMLFormElement.prototype, key, form);
    const action = new URL(prop("action"));
    if (
      action.origin !== location.origin ||
      action.protocol !== "https:" ||
      action.username ||
      action.password ||
      action.hash ||
      prop("method") !== "post" ||
      prop("enctype") !== "application/x-www-form-urlencoded" ||
      !["", "_self"].includes(prop("target").toLowerCase()) ||
      prop("noValidate") ||
      unsafe(
        [
          document.title,
          document.body.innerText,
          decodeURIComponent(page),
          decodeURIComponent(action.href),
          hints(form),
        ].join(" "),
      )
    )
      return;

    const controls = Array.from(prop("elements"));
    if (
      controls.length > 12 ||
      controls.length !== document.querySelectorAll("input,button,textarea,select,fieldset,output").length ||
      controls.some(
        (el) =>
          el.form !== form ||
          !form.contains(el) ||
          !el.matches("input,button") ||
          unsafe(hints(el)) ||
          (el.type === "hidden" &&
            !/^(?:_?csrf(?:middleware)?(?:_?token)?|authenticity_token)$/i.test(el.name)),
      )
    )
      return;

    const fields = controls.filter((el) => el.type !== "hidden");
    if (fields.length !== 3 || !fields.every(visible)) return;
    const user = fields.find((el) => el.matches("input") && ["email", "text"].includes(el.type));
    const pass = fields.find((el) => el.matches("input") && el.type === "password");
    const submit = fields.find((el) => el.type === "submit");
    if (
      !user ||
      !pass ||
      !submit ||
      submit.name ||
      unsafe(submit.value) ||
      user.name === pass.name ||
      controls.some((el) => el.type === "hidden" && [user.name, pass.name].includes(el.name)) ||
      [user, pass].some(
        (el) => !el.name || el.value || el.defaultValue || el.readOnly || el.multiple || el.list,
      ) ||
      !/^(|username|email|on|off)$/i.test(user.getAttribute("autocomplete") || "") ||
      !/^(|current-password|on|off)$/i.test(pass.getAttribute("autocomplete") || "") ||
      sensitive(user, "placeholder") ||
      !(
        pass.autocomplete === "current-password" ||
        passwordIndicators.some((pattern) => pattern.test(hints(pass)))
      ) ||
      !(
        user.type === "email" ||
        /\b(user ?name|email|e mail|login|user|identifier|uzytkownik)\b/.test(hints(user))
      ) ||
      !/^(sign ?in|log ?in|zaloguj( sie)?|anmelden|connexion|se connecter|iniciar sesion)$/.test(
        normalize(submit.matches("input") ? submit.value : submit.innerText),
      )
    )
      return;
    return {
      user,
      pass,
      form,
      submit,
      controls,
      action: action.href,
      names: controls.map((el) => el.name).join("\0"),
    };
  };
  const before = inspect();
  if (!before) return null;
  return (origin, username, password) => {
    if (location.origin !== origin) return false;
    const now = inspect();
    if (
      !now ||
      ["form", "user", "pass", "submit", "action", "names"].some((key) => before[key] !== now[key]) ||
      now.controls.length !== before.controls.length ||
      now.controls.some((el, i) => el !== before.controls[i])
    )
      return false;
    const { user, pass, form } = now;
    try {
      user.value = username;
      pass.value = password;
      if (user.value !== username || pass.value !== password || !user.validity.valid || !pass.validity.valid)
        return false;
      // Do not dispatch synthetic events that let a submit handler replace the verified destination.
      HTMLFormElement.prototype.submit.call(form);
      return true;
    } finally {
      user.value = "";
      pass.value = "";
    }
  };
})()`;

export const VAULT_LANDING = String.raw`(() => {
  ${PRIVATE_FIELDS}
  const status = performance.getEntriesByType("navigation")[0]?.responseStatus;
  if (
    document.readyState !== "complete" ||
    !(status >= 200 && status < 300) ||
    !document.body ||
    document.querySelector("[role=alert], [aria-invalid=true]") ||
    /invalid (user|login|password|credential)|incorrect password|login failed|sign in failed|captcha|two factor|one time (code|password)|verification code/.test(
      normalize(document.body.innerText),
    )
  )
    return false;
  return ![...document.querySelectorAll("input")].some((field) => sensitive(field, "placeholder"));
})()`;
