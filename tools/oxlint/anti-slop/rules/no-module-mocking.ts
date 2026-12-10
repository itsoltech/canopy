import { defineRule } from "@oxlint/plugins";

import { resolveVariable } from "../shared/scope.ts";
import { memberName, testImport } from "../shared/test-import.ts";

import type { ESTree, SourceCode } from "@oxlint/plugins";

const moduleMockMethods = new Set(["doMock", "mock", "unstable_mockModule"]);

function moduleMockCall(sourceCode: SourceCode, callee: ESTree.Expression): boolean {
  if (callee.type !== "MemberExpression") return false;
  const method = memberName(callee);
  if (!method || (method !== "module" && !moduleMockMethods.has(method))) return false;

  const api = testImport(sourceCode, callee.object);
  if (api?.source === "bun:test")
    return (
      (api.name === "mock" && method === "module") ||
      ((api.name === "vi" || api.name === "jest") && method === "mock")
    );
  if (method === "module") return false;
  if (api)
    return (api.source === "vitest" && api.name === "vi") || (api.source === "@jest/globals" && api.name === "jest");

  const object = callee.object;
  if (object.type !== "Identifier" || (object.name !== "vi" && object.name !== "jest")) return false;
  const variable = resolveVariable(sourceCode, object);
  return variable === null || variable.defs.length === 0;
}

/** Ban test framework module mocking in favor of real dependency seams. */
export const noModuleMockingRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow Bun, Vitest and Jest module mocking. Replace dependencies through real interfaces.",
    },
    messages: {
      moduleMock:
        "Replace module mocking with dependency injection through a real interface, service layer, or faithful test implementation.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        if (moduleMockCall(context.sourceCode, node.callee)) {
          context.report({ node, messageId: "moduleMock" });
        }
      },
    };
  },
});
