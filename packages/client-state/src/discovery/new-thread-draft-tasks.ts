import { MentionKind, type Mention } from "@canopy/contracts";
import { attachmentPreviewKind } from "@canopy/domain/attachment-preview";
import { githubMentionTarget } from "@canopy/domain/mentions";

interface DraftFile {
  name: string;
  status?: string;
  kind?: string;
  image?: boolean;
  video?: boolean;
  error?: string | undefined;
  attachment?: { name: string; mimeType: string } | undefined;
}

interface DraftTask {
  label: string;
  message: string;
}

// Keep the instructions fixed. Neither a filename nor pasted text can supply part of a suggested instruction.
const task = (label: string, message: string): DraftTask => ({ label, message });

const pullRequest = [
  task(
    "Review changes",
    "Review the pull request for regressions and missing tests. Cite files and lines. Don’t post a review.",
  ),
  task("Explain changes", "Explain what this pull request changes and who it affects. Flag any rollout risks."),
  task("Suggest tests", "Suggest tests for this pull request. Include an edge case and the expected results."),
];

const website = [
  task(
    "Review website",
    "Review this page for confusing content and navigation. Suggest fixes. Don’t sign in or submit forms.",
  ),
  task(
    "Check accessibility",
    "Check this page for accessibility issues. Describe what you could verify. Don’t sign in or submit forms.",
  ),
  task("Summarize page", "Summarize this page and list the main claims. Don’t sign in or submit forms."),
];

const error = [
  task("Explain error", "Explain this error in plain language. Point to the part that matters most."),
  task(
    "Investigate cause",
    "Investigate the likely cause of this error. Suggest a way to confirm it without changing files.",
  ),
  task(
    "Draft bug report",
    "Draft a bug report from this error. Omit sensitive details. Flag missing steps to reproduce it.",
  ),
];

const payment = task(
  "Extract payment details",
  "List the supplier, invoice number, amount due, currency and payment terms for each invoice. Don’t make payments.",
);

const totals = task(
  "Check totals",
  "Check each invoice total against the line items, discounts and tax. Show any differences.",
);

const extractText = task("Extract text", "Extract the visible text from each image. Mark anything you can’t read.");

// The worker and model determine whether the agent can listen. Never assume a transcript exists.
const audioFallback = "If you can’t listen, ask me for a transcript. Don’t upload the recording to another service.";

const actionItems = task(
  "Extract action items",
  `List tasks, owners and deadlines mentioned in the recording. Flag anything unclear. ${audioFallback}`,
);

export const invoiceName =
  /(?:^|[^\p{L}])(?:invoices?|faktur[ay]?(?:vat)?|inv|fv|bill|rachunek|rechnung|factur[ae])(?=$|[^\p{L}])/iu;

const offer = /offer|quote|proposal|estimate|ofert[ay]|wycena/i;

const screenshot =
  /screen[ _-]?(?:shot|capture)|zrzut[ _-]?ekranu|pasted-image|clipboard|^(?:image|screen|capture)\d*\.png$/i;

function pdfTasks(files: readonly DraftFile[]) {
  const multiple = files.length > 1;

  if (files.every((file) => invoiceName.test(file.name)))
    return [
      payment,
      task(
        multiple ? "Check due dates" : "Check due date",
        "Find the due date on each invoice. Cite the payment terms if you calculate it.",
      ),
      multiple
        ? task("Compare invoices", "Compare suppliers, invoice numbers and totals. Flag possible duplicates.")
        : totals,
    ];

  if (multiple)
    return [
      files.some((file) => offer.test(file.name))
        ? task(
            "Compare offers",
            "Compare the offers in these PDFs. Show costs, terms and exclusions side by side. Flag missing details.",
          )
        : task("Compare PDFs", "Compare these PDFs in a table. Include the main points they agree and disagree on."),
      task("Find differences", "Find differences between these PDFs. Cite the file and page for each change."),
      task("Summarize PDFs", "Summarize each PDF separately. Cite page numbers for the main points."),
    ];

  return [
    task("Summarize PDF", "Summarize this PDF. Cite page numbers for the main points."),
    task("Extract key dates", "List dates and deadlines in this PDF. Cite the page for each one."),
    task("List open questions", "List questions this PDF leaves unanswered. Explain why each matters."),
  ];
}

function fileTasks(files: readonly DraftFile[]) {
  const pdfs = files.filter((file) => file.attachment?.mimeType === "application/pdf" || /\.pdf$/i.test(file.name));

  if (pdfs.length) return pdfTasks(pdfs);

  if (
    files.some(
      (file) =>
        /\.(?:csv|tsv|xls[xmb]?|ods|numbers)$/i.test(file.name) ||
        /spreadsheet|ms-excel|^text\/(?:csv|tab-separated-values)/.test(file.attachment?.mimeType ?? ""),
    )
  )
    return [
      task(
        "Analyze data",
        "Summarize the data and identify trends. Cite the columns behind each finding. Keep the originals unchanged.",
      ),
      task(
        "Find anomalies",
        "Look for outliers, missing values and duplicate rows. Show examples and explain why they stand out.",
      ),
      task("Create chart", "Create a chart of the clearest trend in the data. Label the axes and include units."),
    ];

  const kinds = files.map((file) => {
    const kind = attachmentPreviewKind(file.attachment ?? { name: file.name, mimeType: "" });

    if (kind === "audio" || kind === "video" || kind === "image") return kind;

    if (file.kind === "audio" || file.kind === "video" || file.kind === "image") return file.kind;

    if (file.video || /\.(?:mp4|mov|webm)$/i.test(file.name)) return "video";

    if (file.image || /\.(?:jpe?g|png|gif|webp|heic|heif|avif|tiff?)$/i.test(file.name)) return "image";

    return kind;
  });

  if (kinds.includes("video"))
    return [
      task(
        "Summarize video",
        "Summarize what’s visible in the video. Include timestamps. Say which parts you couldn’t inspect.",
      ),
      task("Find key moments", "List the key moments in the video with timestamps and a short description of each."),
      actionItems,
    ];

  if (kinds.includes("audio"))
    return [
      task("Summarize recording", `Summarize the main points and decisions in the recording. ${audioFallback}`),
      actionItems,
      task(
        "Check recording",
        "Check the recording’s duration, format and audio tracks. Flag anything that might prevent playback.",
      ),
    ];

  if (kinds.includes("image"))
    return files.some((file) => screenshot.test(file.name))
      ? [
          task(
            "Review design",
            "Review the layout and visual hierarchy in the screenshot. Suggest specific improvements.",
          ),
          task(
            "Find usability issues",
            "Identify confusing controls or unclear next steps in the screenshot. Suggest a fix for each.",
          ),
          extractText,
        ]
      : [
          task("Describe image", "Describe what’s visible in each image. Separate observations from guesses."),
          extractText,
          task(
            "Write alt text",
            "Write concise alt text for each image. Include details that matter for understanding it.",
          ),
        ];

  return [];
}

function linkTasks(text: string) {
  if (!/^https?:\/\/[^\s\\]+$/i.test(text)) return [];
  let url: URL;

  try {
    url = new URL(text);
  } catch {
    return [];
  }

  if (url.username || url.password) return [];

  if (/(?:[?&#])(?:access_token|token|key|api_key|password|signature|x-amz-signature)=/i.test(text)) return [];

  // Links to a pull request’s tabs still point to the same change.
  url.pathname = url.pathname.replace(/\/(?:files|commits|checks)(?:\/[^/]*)?$/, "");

  return githubMentionTarget(url)?.pullRequest ? pullRequest : website;
}

const diagnostic =
  /^(?:(?:uncaught|unhandled)(?: \(in promise\))? )?(?:[\w.$]*(?:error|exception)|fatal|panic|błąd)\s*:\s*\S/i;

const logLine =
  /^(?:traceback \(most recent call last\):|npm (?:err!|error )|error TS\d+:|E(?:RR_[A-Z_]+|CONNREFUSED|CONNRESET|ACCES|NOENT|TIMEDOUT)\b)/i;

const httpError =
  /^(?:(?:HTTP(?:\/[\d.]+)?|error) [45]\d\d|400 bad request|401 unauthorized|403 forbidden|404 not found|500 internal server error|502 bad gateway|503 service unavailable|504 gateway timeout)\b/i;

const request =
  /(?:^|\s)(?:please|can you|could you|explain|investigate|help me|fix|debug|why|draft a|how do|napraw|wyjaśnij|sprawdź|pomóż|dlaczego)(?!\p{L})/iu;

// Match a diagnostic on its own, including a copied stack, not a request that happens to quote an error.
function isDiagnostic(text: string) {
  const content = /^```\w*\n([\s\S]+)\n```$/.exec(text)?.[1] ?? text;

  if (request.test(content) || content.endsWith("?")) return false;

  return content
    .split("\n")
    .every(
      (line, index) =>
        diagnostic.test(line) ||
        logLine.test(line) ||
        httpError.test(line) ||
        (index > 0 && /^(?:\s*(?:at |File "|Caused by:|\.\.\. |\^|$)|\s{4,}|\t)/.test(line)),
    );
}

/** Ignore chip labels, which can include words like "Slack summary" in a filename. Never match a truncated request. */
export function draftRequest(text: string, mentions: readonly Mention[]) {
  if (text.length > 32_768) return undefined;
  let plain = "";
  let offset = 0;

  for (const mention of mentions) {
    if (mention.kind === MentionKind.COMMAND || mention.kind === MentionKind.SKILL) return undefined;
    plain += text.slice(offset, mention.start) + " ";
    offset = mention.end;
  }

  return (plain + text.slice(offset)).trim();
}

export function newThreadDraftTasks(
  input: string,
  mentions: readonly Mention[],
  files: readonly DraftFile[],
): readonly DraftTask[] {
  if (files.some((file) => file.status === "failed" || file.error)) return [];

  if (input) return isDiagnostic(input) ? error : linkTasks(input);

  if (mentions.some((mention) => mention.kind === MentionKind.ISSUE && mention.issue?.pullRequest)) return pullRequest;

  return fileTasks(files);
}
