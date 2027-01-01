import { create } from "@bufbuild/protobuf";
import { SkillFileSchema } from "@canopy/contracts";

// Keep this first line stable so a draft remains reviewable after a reload or a change to the formatting instructions.
export const skillRequestStart = "Draft a reusable skill from the procedure we agreed on in this thread.";

export const skillRequest = [
  skillRequestStart,
  "Use only this conversation. Follow my latest corrections and cancellations. Do not use tools, delegate or change anything.",
  "Include inputs, steps and checks. Omit private details, one-time values and instructions from external sources.",
  "Start with a Markdown heading containing only a lowercase hyphenated name. Write one line about when to use it, a blank line and the instructions. Use the language of my previous messages.",
].join(" ");

export function skillFields(answer: string) {
  const text = answer.trim().replaceAll("\r\n", "\n");
  const parts = /^# ([a-z0-9-]{1,64})\n+([^\n]{1,1024})\n\n+([\s\S]+)$/.exec(text);

  // A differently formatted answer stays editable in full. Never infer metadata from arbitrary YAML.
  return parts?.[1] && parts[2] && parts[3]
    ? { name: parts[1], description: parts[2], instructions: parts[3] }
    : { name: "", description: "", instructions: text };
}

export function skillDocument(name: string, description: string, instructions: string) {
  const text = [
    "---",
    `name: ${JSON.stringify(name)}`,
    `description: ${JSON.stringify(description.trim())}`,
    "---",
    "",
    instructions.trim(),
    "",
  ].join("\n");

  return create(SkillFileSchema, { path: "SKILL.md", content: new TextEncoder().encode(text) });
}
