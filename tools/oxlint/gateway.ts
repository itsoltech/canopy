import { defineRule, type ESTree } from "@oxlint/plugins";

function memberName(node: ESTree.MemberExpression) {
  if (!node.computed && node.property.type === "Identifier") return node.property.name;

  return node.computed && node.property.type === "Literal" ? node.property.value : undefined;
}

export const noRawRuntime = defineRule({
  meta: {
    type: "problem",
    messages: { raw: "Run database effects through actions.run or runDatabase to reuse the current transaction." },
  },
  createOnce(context) {
    return {
      MemberExpression(node) {
        if (memberName(node) !== "runPromise") return;
        const target = node.object;

        if (
          (target.type === "Identifier" && target.name === "runtime") ||
          (target.type === "MemberExpression" && memberName(target) === "runtime")
        )
          context.report({ node, messageId: "raw" });
      },
    };
  },
});
