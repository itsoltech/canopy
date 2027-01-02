/** Questions of a QUESTION interaction (requests and answers as harnesses send them), read the same on every client. */
import {
  isJsonArray,
  isJsonObject,
  isString,
  listOf,
  objectOf,
  objectsOf,
  parseObject,
  str,
  type JsonObject,
} from "./json.ts";
import { redactCredentials } from "./failures.ts";
import type { UserAnswer } from "./agent-bus/questions.ts";

/** A question in a QUESTION interaction (Codex request_user_input shape; Claude maps onto it). */
export interface Question {
  readonly id: string;
  readonly header: string;
  readonly question: string;
  readonly options: readonly { label: string; description: string }[];
  readonly kind: "single_choice" | "multiple_choice" | "text";
  readonly recommended: string;
  /** Free text is allowed (besides or instead of the options). */
  readonly other: boolean;
  readonly secret: boolean;
}

function questionKind(multiple: boolean, options: number): Question["kind"] {
  if (multiple) return "multiple_choice";

  return options === 0 ? "text" : "single_choice";
}

export function parseQuestions(requestJson: string): Question[] {
  const outer = parseObject(requestJson);

  const input = outer["input"];
  const request = isJsonObject(input) ? input : outer;
  const secret = privateFormField(outer) || privateFormField(request);

  const questions = objectsOf(request["questions"]).map((q, index): Question => {
    const options = objectsOf(q["options"]).map((o) => ({
      label: str(o["label"]),
      description: str(o["description"]),
    }));

    return {
      id: str(q["id"]) || `q${index}`,
      header: str(q["header"]),
      question: str(q["question"]),
      options: options.filter((o) => o.label),
      kind: questionKind(q["kind"] === "multiple_choice" || q["multiSelect"] === true, options.length),
      recommended: str(q["recommended"]) || options.find((o) => /\(Recommended\)$/i.test(o.label))?.label || "",
      other: true,
      secret: secret || privateFormField(q),
    };
  });

  // A bare prompt without structured questions still gets one free-text field.
  return questions.length > 0
    ? questions
    : [
        {
          id: "answer",
          header: "",
          question: str(request["question"]) || str(request["message"]),
          options: [],
          kind: "text",
          recommended: "",
          other: true,
          secret,
        },
      ];
}

function privateFormField(field: JsonObject) {
  return (
    field["isSecret"] === true ||
    field["is_secret"] === true ||
    field["secret"] === true ||
    field["writeOnly"] === true ||
    field["sensitive"] === true ||
    str(field["format"]).toLowerCase() === "password"
  );
}

function formChoices(field: JsonObject) {
  // Only display labels. In particular, a titled choice's underlying const can be private.
  const choices = field["enumNames"] ?? field["enum"];

  if (isJsonArray(choices)) return choices.filter(isString).map(redactCredentials);

  const labels = objectsOf(field["oneOf"] ?? field["anyOf"]);

  if (labels.some(privateFormField)) return;

  return labels.map((entry) => redactCredentials(str(entry["title"]))).filter(Boolean);
}

type FormField = {
  type: string;
  title?: string;
  description?: string;
  enum?: string[];
  items?: { type: string; enum: string[] };
};

/** Project a flat MCP form at both the provider and external delivery boundaries. A mixed private form
 * stays private as a whole, including its message and sibling labels. Never forward defaults or metadata. */
export function publicMcpForm(request: JsonObject) {
  if (
    privateFormField(request) ||
    request["url"] ||
    request["challenge"] ||
    !["", "form", "openai/form", "openaiForm"].includes(str(request["mode"]))
  )
    return;
  const schema = objectOf(request["requestedSchema"] ?? request["schema"]);

  if (privateFormField(schema) || (schema["type"] && schema["type"] !== "object")) return;
  const properties: Record<string, FormField> = {};

  for (const [name, field] of Object.entries(objectOf(schema["properties"]))) {
    if (!isJsonObject(field)) return;
    const type = str(field["type"]) || "string";
    const items = objectOf(field["items"]);
    const title = str(field["title"]);

    if (
      privateFormField(field) ||
      privateFormField(items) ||
      (items["type"] && items["type"] !== "string") ||
      !["string", "boolean", "number", "integer", "array"].includes(type) ||
      !/^[\w.-]{1,128}$/.test(name) ||
      redactCredentials(name) !== name ||
      ["__proto__", "constructor", "prototype"].includes(name) ||
      /password|passphrase|api[ _-]?key|token|secret|credential|private[ _-]?key/i.test(name + " " + title)
    )
      return;
    const description = str(field["description"]);
    const choices = formChoices(type === "array" ? items : field);

    if (!choices) return;
    properties[name] = {
      type,
      ...(title && { title: redactCredentials(title) }),
      ...(description && { description: redactCredentials(description) }),
      ...(choices.length && (type === "array" ? { items: { type: "string", enum: choices } } : { enum: choices })),
    };
  }

  const required = listOf(schema["required"])
    .filter(isString)
    .filter((name) => Object.hasOwn(properties, name));

  return {
    message: redactCredentials(str(request["message"])),
    requestedSchema: { type: "object", properties, required },
  };
}

/** Answers keyed by question id, as the worker forwards them to Codex (`answers: { id: { answers: [...] } }`). */
export const answersJson = (answers: Record<string, string>): string =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries(answers)
        .filter(([, v]) => v.trim())
        .map(([id, v]) => [id, { answers: [v.trim()] }]),
    ),
  );

/** Typed text wins over selections. Empty is never silently submitted as a skip. */
export function currentAnswer(
  question: Question,
  labels: readonly string[],
  text: string,
  hasContent = false,
): UserAnswer | undefined {
  if (text.trim() || hasContent) return { id: question.id, kind: "text", text: text.trim() };

  if (labels.length) return { id: question.id, kind: "choice", labels: [...labels] };

  return undefined;
}

function answerValues(answer: UserAnswer | undefined): string[] {
  switch (answer?.kind) {
    case "text":
      return [answer.text];
    case "choice":
      return [...answer.labels];
    default:
      return [];
  }
}

/** Native harnesses keep their wire shapes; the platform always gets the discriminated answer contract. */
export function encodeAnswers(tool: string, questions: readonly Question[], answers: readonly UserAnswer[]): string {
  if (tool === "ask_user") return JSON.stringify({ answers });

  if (tool === "AskUserQuestion")
    return JSON.stringify(
      Object.fromEntries(
        questions.map((q) => [q.question, answerValues(answers.find((a) => a.id === q.id)).join(", ")]),
      ),
    );

  return JSON.stringify(Object.fromEntries(answers.map((a) => [a.id, { answers: answerValues(a) }])));
}

export function answerText(responseJson: string, question: Question): string {
  const response = parseObject(responseJson);

  const answers = response["answers"];

  // The platform's answer contract: `{answers: [{id, kind, …}]}`.
  if (isJsonArray(answers)) {
    const answer = objectsOf(answers).find((a) => a["id"] === question.id);

    if (!answer) return "";

    switch (answer["kind"]) {
      case "skipped":
        return "Skipped";
      case "text":
        return str(answer["text"]);
      default:
        return listOf(answer["labels"]).filter(isString).join(", ");
    }
  }

  // Native shapes: `{answers: {id: {answers: [...]}}}`, or answers keyed by question text.
  const map = isJsonObject(answers) ? answers : response;
  const value = map[question.id] ?? map[question.question];

  if (isString(value)) return value || "Skipped";
  const labels = isJsonObject(value) ? value["answers"] : undefined;

  return isJsonArray(labels) ? labels.filter(isString).join(", ") || "Skipped" : "";
}
