import { Schema } from "effect";

export const ProjectPrState = Schema.Literals(["open", "draft", "closed", "merged", "all"]);

export type ProjectPrState = typeof ProjectPrState.Type;

export const projectPrStates = {
  open: { graph: "[OPEN]", rest: "open", search: "is:open draft:false" },
  draft: { graph: "[OPEN]", rest: "open", search: "is:open is:draft" },
  closed: { graph: "[CLOSED]", rest: "closed", search: "is:closed is:unmerged" },
  merged: { graph: "[MERGED]", rest: "closed", search: "is:merged" },
  all: { graph: "[OPEN, CLOSED, MERGED]", rest: "all", search: "" },
} as const;
