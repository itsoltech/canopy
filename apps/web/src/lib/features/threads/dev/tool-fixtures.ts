import { create } from "@bufbuild/protobuf";
import {
  AdvisorSeverity,
  AdvisorTrigger,
  InteractionKind,
  ItemStatus,
  Provider,
  ui,
  type Item,
} from "@canopy/contracts";
import { busControlItems, busThreadItems } from "./bus-tool-fixtures.ts";
import { claudeToolItems, codexToolItems } from "./harness-tool-fixtures.ts";
import { GALLERY_THREAD_ID, item, OTHER, SIDE } from "./tool-fixture-kit.ts";

/**
 * Tool calls of every kind the timeline knows, with made-up but realistic inputs and results (shapes taken
 * from real Claude Code, Codex and agent bus transcripts), for the dev gallery (`/dev/tool-calls`).
 */
export function toolGallery(): { title: string; items: Item[] }[] {
  return [
    { title: "Claude Code", items: claudeToolItems() },
    { title: "Codex", items: codexToolItems() },
    { title: "Agent bus", items: [...busThreadItems(), ...busControlItems()] },
    { title: "Advisor", items: advisorItems() },
    {
      title: "Interactions and provider events",
      items: [
        item("perm", {
          case: "interactionPrompt",
          value: {
            requestId: "r",
            kind: InteractionKind.PERMISSION,
            toolName: "shell",
            requestJson: JSON.stringify({ command: "rm -rf build", cwd: "/repo", reason: "Clean the old build." }),
            responseJson: JSON.stringify({ allow: true }),
            outcome: "allowed",
          },
        }),
        item("question", {
          case: "interactionPrompt",
          value: {
            requestId: "q",
            kind: InteractionKind.QUESTION,
            toolName: "request_user_input",
            requestJson: JSON.stringify({
              questions: [
                {
                  id: "env",
                  header: "Target",
                  question: "Which environment should I deploy to?",
                  options: [{ label: "Staging" }, { label: "Production" }],
                },
              ],
            }),
            responseJson: JSON.stringify({ answers: { env: { answers: ["Staging"] } } }),
            outcome: "answered",
          },
        }),
        item("provider", {
          case: "providerItem",
          value: {
            type: "enteredReviewMode",
            json: JSON.stringify({
              type: "enteredReviewMode",
              id: "item_7f3a9c0d4e5b6a7f8091",
              review: "Review the changes on this branch",
              target: { type: "baseBranch", branch: "main" },
            }),
          },
        }),
      ],
    },
  ];
}

const advisor = {
  provider: Provider.CLAUDE,
  providerProfileId: "",
  model: "claude-opus-5-5",
  automaticReview: true,
  reviewFinalAnswer: true,
};

/** Consultations the main model asked for and reviews the advisor ran on its own. */
function advisorItems(): Item[] {
  return [
    item("advisor-asked", {
      case: "advisorConsultation",
      value: {
        advisor,
        trigger: AdvisorTrigger.REQUESTED,
        question: "If the response is lost, how can we retry without creating a second file?",
        advice: "Give each upload an ID before sending it. If a retry uses that ID, return the original file.",
      },
    }),
    item("advisor-diff", {
      case: "advisorConsultation",
      value: {
        advisor,
        trigger: AdvisorTrigger.DIFF_REVIEW,
        severity: AdvisorSeverity.CONCERN,
        question: "`upload.ts` · Retry loop",
        advice:
          "The new code creates the ID inside the retry callback. Move it outside so a second attempt uses the original ID.",
      },
    }),
    item("advisor-final", {
      case: "advisorConsultation",
      value: {
        advisor,
        trigger: AdvisorTrigger.FINAL_REVIEW,
        severity: AdvisorSeverity.NONE,
        question: "The agent verified that a retried upload kept its original ID.",
      },
    }),
    item(
      "advisor-plan",
      {
        case: "advisorConsultation",
        value: { advisor, trigger: AdvisorTrigger.PLAN_REVIEW, question: "Plan: retry interrupted uploads" },
      },
      ItemStatus.IN_PROGRESS,
    ),
    item(
      "advisor-failed",
      {
        case: "advisorConsultation",
        value: {
          advisor,
          trigger: AdvisorTrigger.REQUESTED,
          question: "Is this migration safe to run twice?",
          error: "The advisor could not answer. Claude is signed out on this worker.",
        },
      },
      ItemStatus.FAILED,
    ),
  ];
}

/** Threads the gallery's links name, so they show titles and live status. */
export function galleryThreads(): ui.Thread[] {
  return [
    create(ui.ThreadSchema, { id: SIDE, title: "Lister", status: "running" }),
    create(ui.ThreadSchema, { id: OTHER, title: "Hej", status: "idle" }),
    create(ui.ThreadSchema, { id: GALLERY_THREAD_ID, title: "Tool calls gallery", status: "idle" }),
  ];
}
