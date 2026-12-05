import { defineRule } from "@oxlint/plugins";
import { memberName, testImport } from "./anti-slop/shared/test-import.ts";

export const noFocusedBunTests = defineRule({
  meta: {
    type: "problem",
    messages: { focused: "Remove .only so Bun runs the full test suite." },
  },
  createOnce(context) {
    return {
      MemberExpression(node) {
        if (memberName(node) !== "only") return;
        const api = testImport(context.sourceCode, node.object);

        if (api?.source === "bun:test" && (api.name === "test" || api.name === "describe" || api.name === "it"))
          context.report({ node: node.property, messageId: "focused" });
      },
    };
  },
});
