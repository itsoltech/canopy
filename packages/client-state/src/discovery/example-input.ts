import { findTask, type ExploreTask } from "./catalog.ts";

/** Separate the reusable instruction from the fictional material before opening a draft. */
const variants = [
  {
    id: "email",
    label: "My notes",
    next: "Use my own notes",
    hint: "Paste your notes or attach a file.",
    files: true,
  },
  {
    id: "prepare-meeting",
    label: "My notes",
    next: "Use my meeting notes",
    hint: "Paste your notes or attach a file.",
    files: true,
  },
  {
    id: "compare-documents",
    label: "My documents",
    next: "Compare my own documents",
    hint: "Paste both offers or attach your documents.",
    files: true,
  },
  {
    id: "bug-report",
    label: "My bug report",
    next: "Use my bug report",
    hint: "Paste the bug report or attach a file.",
    files: true,
  },
  {
    id: "browser",
    label: "My website",
    next: "Check my website",
    hint: "Add the website address.",
    files: false,
    instruction:
      "Open the website below in the browser. Describe what a visitor sees and check the link destination. Show a screenshot. Do not sign in or submit forms.",
  },
  {
    id: "research",
    label: "My products",
    next: "Compare other products",
    hint: "Add the products you want to compare.",
    files: false,
    instruction:
      "Use the browser to compare the products below. Cite the product pages, prices and sizes. Don’t sign in or buy anything.",
  },
];

const inputs = variants.flatMap((variant) => {
  const task = findTask(variant.id);

  if (!task || task.destination) return [];
  const boundary = task.message.indexOf("\n\n");
  const instruction = variant.instruction ?? (boundary > 0 ? task.message.slice(0, boundary) : "");

  return instruction ? [{ ...variant, instruction, sample: task.message }] : [];
});

export function exampleInput(task: ExploreTask) {
  return inputs.find((item) => item.id === task.id);
}

export function missingMaterial(message: string) {
  return inputs.find((item) => item.instruction === message.trim());
}

export function tryOwnMaterial(message: string) {
  const example = inputs.find((item) => item.sample === message);

  return example ? { id: example.id, label: example.next } : undefined;
}
