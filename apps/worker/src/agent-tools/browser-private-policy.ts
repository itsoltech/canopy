// Trusted code shared by the boolean-only field check and the isolated control handler.
export const PRIVATE_FIELDS = String.raw`
const normalize = (text) =>
  text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}/gu, "")
    .replace(/ł/g, "l")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const passwordIndicators = [
  /password|passwort|passcode|passphrase|passwd|passwrd|\b(pass|pwd|pw|pin)\b/,
  /hasl[oa]|mot de passe|contrasena|senha|wachtwoord|parola|heslo|парол|密码|密碼|パスワード|비밀번호|كلمة المرور/,
];
const paymentAndCodeIndicators = [
  /\b(cc|pan|cvv2?|cvc2?|csc|cid|cvn|exp|mm yy(?:yy)?|mm|yy(?:yy)?|iban)\b/,
  /card ?(num|no|holder|name|exp|month|year|code|security|verification|cvc|cvv)|credit ?card|debit ?card|name on card/,
  /cc(num|no|name|exp|month|year|code|csc|cvv|cvc)|cvv|cvc|expir|exp ?(date|month|year)|valid (thru|through|until)|security ?code/,
  /numer karty|na karcie|waznosc|data waznosci|kod (bezpieczenstwa|zabezpieczajacy)|kartennummer|prufnummer|gultig bis/,
  /numero (de )?(la )?(carte|tarjeta|cartao)|cryptogramme|caducidad|vencimiento|validade|numero carta|scadenza/,
  /номер карт|срок действия|卡号|卡號|カード番号|有効期限/,

  /\b(otp\d*|totp|hotp|2fa|mfa|2sv|sms|tan|einmalcode|sicherheitscode)\b|otp(code|input|digit|token)|one ?time|two ?factor/,
  /verif(y|ication) ?(code|token|pin)|auth(entication|enticator)? ?code|confirmation ?code|login ?code|access ?code/,
  /kod (jednorazowy|weryfikacyjny|potwierdz|autoryz|logowania|dostepu|uwierzytelniajacy)|weryfikacj/,
  /verifizierungscode|bestatigungscode|einmalpasswort|code (de |d )?(verification|confirmation|securite|authentification)/,
  /codigo (de )?(verificacion|verificacao|seguridad|seguranca|confirmacion|confirmacao)|codice (di )?(verifica|sicurezza)|verificatiecode/,
  /код (подтверждения|підтвердження|проверки|безопасности)|验证码|驗證碼|認証コード|確認コード|인증번호|인증 코드|رمز التحقق/,
];
const indicators = [...passwordIndicators, ...paymentAndCodeIndicators];
const hints = (element) => {
  const parts = [element.localName];
  for (const attr of element.attributes) {
    if (
      /^(name|id|class|type|placeholder|title|autocomplete|aria-label|aria-description|formcontrolname|data-.+)$/.test(
        attr.name,
      )
    )
      parts.push(attr.name, attr.value);
  }
  for (const label of element.labels || []) parts.push(label.textContent);
  const root = element.getRootNode();
  for (const name of ["aria-labelledby", "aria-describedby"]) {
    for (const id of (element.getAttribute(name) || "").split(/\s+/)) {
      if (id) parts.push(root.getElementById(id)?.textContent);
    }
  }
  const group = element.closest("fieldset, [role=group]");
  if (group) parts.push(group.getAttribute("aria-label"), group.querySelector("legend")?.textContent);
  if (root.host) parts.push(root.host.localName, root.host.id, root.host.getAttribute("aria-label"));
  const previous = element.previousElementSibling;
  if (previous?.matches("label,legend")) parts.push(previous.textContent);
  // A reveal toggle can turn a password input into an otherwise anonymous text field.
  for (const sibling of [previous, element.nextElementSibling]) {
    if (!sibling?.matches("button, [role=button]")) continue;
    const text = normalize(
      [sibling.textContent, sibling.getAttribute("aria-label"), sibling.getAttribute("title")].join(" "),
    );
    if (/show|hide|reveal|toggle|pokaz|ukryj|anzeigen|ausblenden|afficher|masquer|mostrar|ocultar/.test(text))
      parts.push(text);
  }
  return normalize(parts.join(" "));
};
const sensitive = (field, value) => {
  if (!value) return false;
  const autocomplete = field.getAttribute("autocomplete") || "";
  if (
    field.type === "password" ||
    /(?:^|\s)(?:cc-\S+|current-password|new-password|one-time-code)(?:\s|$)/i.test(autocomplete)
  )
    return true;
  const hint = hints(field);
  if (indicators.some((pattern) => pattern.test(hint))) return true;
  if (/\b(code|kod|digit|cyfra)\b/.test(hint) && !/postal|zip|country|pocztow/.test(hint) && /\p{Nd}/u.test(value))
    return true;
  if (
    /^\p{Nd}+$/u.test(value) &&
    (field.inputMode === "numeric" || field.type === "tel") &&
    [1, 3, 4, 5, 6, 7, 8].includes(field.maxLength)
  )
    return true;
  if (field.matches("input,textarea") && getComputedStyle(field).webkitTextSecurity !== "none") return true;
  // A pasted card number need not be complete, valid or in a field that identifies itself.
  return (
    /(?:^|[^\p{Nd}])(?:\p{Nd}[\s.-]*){12,19}(?!\p{Nd})/u.test(value) ||
    /^\s*(0?[1-9]|1[0-2])\s*\/\s*(\d{2}|\d{4})\s*$/.test(value)
  );
};
const fieldsClear = () => {
  const roots = [document];
  let remaining = 100000;
  while (roots.length) {
    for (const field of roots.pop().querySelectorAll("*")) {
      if (--remaining < 0) return false;
      if (field.shadowRoot) roots.push(field.shadowRoot);
      if (field.matches("input, textarea, select")) {
        if (field.matches("input") && ["submit", "button", "image", "reset", "checkbox", "radio"].includes(field.type))
          continue;
        if (field.matches("select[multiple]")) {
          for (const option of field.selectedOptions) if (sensitive(field, option.value)) return false;
        } else if (sensitive(field, field.value)) return false;
      } else if (field.matches("[contenteditable], [role=textbox], [role=spinbutton]")) {
        if (
          sensitive(
            field,
            field.textContent || field.getAttribute("aria-valuetext") || field.getAttribute("aria-valuenow"),
          )
        )
          return false;
      }
    }
  }
  return true;
};`;
