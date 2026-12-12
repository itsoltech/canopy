export * from "./entries.ts";

export * from "./layout.ts";

export * from "./event-groups.ts";

export * from "./model.ts";

export * from "./question-answers.ts";

export * from "./messenger.ts";

export * from "./approval-options.ts";

export * from "./notices.ts";

/** Limits a turn to creating one routine. The client request ID grants no permissions. */
export const ROUTINE_REQUEST_PREFIX = "routine-request:";

export const learnFromConversation = {
  label: "Learn from this conversation",
  prompt:
    "Save the steps we worked out in this conversation as a reusable skill. Include my corrections, the inputs that change each time, and an example of the expected result.",
};

export * from "./summary.ts";
