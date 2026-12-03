import { isString } from "@canopy/domain/json";
import { defineRule, type ESTree } from "@oxlint/plugins";

function memberName(node: ESTree.MemberExpression) {
  if (!node.computed && node.property.type === "Identifier") return node.property.name;

  return node.computed && node.property.type === "Literal" ? node.property.value : undefined;
}

const entryPoints = new Set(["runPromise", "runPromiseExit", "runFork", "runCallback", "runSync", "runSyncExit"]);

export const noRawRuntime = defineRule({
  meta: {
    type: "problem",
    messages: { raw: "Run database effects through actions.run or runDatabase to reuse the current transaction." },
  },
  createOnce(context) {
    return {
      MemberExpression(node) {
        const name = memberName(node);

        if (!isString(name) || !entryPoints.has(name)) return;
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
