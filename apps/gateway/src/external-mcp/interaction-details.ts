import { objectOf, parseObject } from "@canopy/domain/json";
import { parseQuestions, type Question } from "@canopy/domain/questions";
import { cleanHistoryText } from "../store/provider-history-redaction.ts";

/** Redact whole fields before any length cap, including credentials that cross the boundary. */
export function externalText(text: string) {
  // The transcript cleaner treats whitespace as the end of a credential. Quoted values can span words.
  const quoted = text.replace(
    /((?<![\w-])[\w-]{0,64}(?:authorization|cookie|password|token|secret|credential|api[_-]?key)["']?\s*[:=]\s*)(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/gi,
    "$1[redacted]",
  );

  return cleanHistoryText(quoted)
    .replace(/-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?(?:-----END [\w ]*PRIVATE KEY-----|$)/g, "[redacted]")
    .replace(
      /\b(?:gh[pousr]_|github_pat_|xox[baprs]-|xapp-)[\w.-]+|\b(?:AKIA[A-Z0-9]{16}|AIza[\w-]{30,}|eyJ[\w-]+\.eyJ[\w.-]+)/g,
      "[redacted]",
    )
    .replace(/(:\/\/)[^\s/"'<>@]+@/g, "$1[redacted]@")
    .replace(/([?&](?:key|code|sig|signature|x-amz-signature|x-goog-signature)=)[^&\s"'<>]+/gi, "$1[redacted]")
    .replace(/((?:^|\s)(?:set-cookie|cookie|authorization)\s*:\s*)[^\r\n]*/gi, "$1[redacted]");
}

export function preview(text: string, limit: number) {
  const clean = externalText(text);

  return clean.length > limit ? clean.slice(0, limit) + "…" : clean;
}

// ACP providers can put an entire command line in the display title. Only publish tool identifiers.
export function toolIdentifier(name: string) {
  if (/^(?:agent-(?:browser|desktop|device) · )?[a-zA-Z0-9_.-]{1,256}$/u.test(name) && externalText(name) === name)
    return name;

  return undefined;
}

function questionView(question: Question) {
  if (question.secret) return { secret: true };

  return {
    question: preview(question.question, 2_000),
    kind: question.kind,
    options: question.options.slice(0, 9).map((option) => ({
      label: preview(option.label, 120),
      ...(option.description && { description: preview(option.description, 500) }),
    })),
    ...(question.options.length > 9 && { optionsTruncated: true }),
    ...(question.recommended && { recommended: preview(question.recommended, 120) }),
  };
}

export function questionDetails(requestJson: string) {
  const questions = parseQuestions(requestJson).filter((question) => question.secret || question.question);

  return {
    questions: questions.slice(0, 4).map(questionView),
    ...(questions.length > 4 && { questionsTruncated: true }),
  };
}

export function permissionDetails(toolName: string, requestJson: string) {
  const request = parseObject(requestJson);
  const subject = objectOf(request["subject"])["type"];
  const permissions = objectOf(request["permissions"]);

  return {
    ...((subject === "command" || subject === "tool_call") && { operation: subject }),
    ...(toolName === "permissions" && {
      requestedScopes: ["network", "fileSystem"].filter((key) => permissions[key] != null),
    }),
  };
}
