import { expect, test } from "bun:test";
import { bundledCalls, openingTags } from "./jsx-calls.ts";

/** The opening tag found for each JSX call of the bundle, with the text after it on the same line. */
function found(bundle: readonly string[], source: string, compiled: readonly string[], mappings: string) {
  const calls = bundledCalls(bundle.join("\n"), bundle.map(() => "AAAA").join(";")).get(0) ?? [];
  const tags = openingTags(calls, source, { code: compiled.join("\n"), mappings });

  return calls.map((call) => {
    const offset = tags.get(call);

    return offset === undefined ? null : (/^<[^<\n]*/.exec(source.slice(offset))?.[0] ?? "");
  });
}

// The compiled code and its mappings are what esbuild makes of the source. The bundles are what Webpack makes of that.

test("an element next to a removed branch never maps to the removed element", () => {
  const source = `export const Main = () => (
  <main>
    {process.env.DRAFT ? <i>Draft</i> : null}
    <i>{process.env.LABEL}</i>
    <b>End</b>
  </main>
);
`;

  const compiled = [
    'import { jsx, jsxs } from "react/jsx-runtime";',
    'export const Main = () => /* @__PURE__ */ jsxs("main", { children: [',
    '  process.env.DRAFT ? /* @__PURE__ */ jsx("i", { children: "Draft" }) : null,',
    '  /* @__PURE__ */ jsx("i", { children: process.env.LABEL }),',
    '  /* @__PURE__ */ jsx("b", { children: "End" })',
    "] });",
  ];

  const mappings =
    "AACE,SACuB,KADvB;AADK,aAAM,OAAO,MAClB,qBAAC,UACE;AAAA,UAAQ,IAAI,QAAQ,oBAAC,OAAE,mBAAK,IAAO;AAAA,EACpC,oBAAC,OAAG,kBAAQ,IAAI,OAAM;AAAA,EACtB,oBAAC,OAAE,iBAAG;AAAA,GACR;";

  const bundle = (label: string) => [
    'const Main = () => /* @__PURE__ */ (0,runtime.jsxs)("main", { children: [',
    "   false ? 0 : null,",
    `  /* @__PURE__ */ (0,runtime.jsx)("i", { children: ${label} }),`,
    '  /* @__PURE__ */ (0,runtime.jsx)("b", { children: "End" })',
    "] });",
  ];

  expect(found(bundle('"Final"'), source, compiled, mappings)).toEqual(["<main>", "<i>{process.env.LABEL}", "<b>End"]);
  // With the removed text in place of the variable, the bundle no longer tells which of the two is left.
  expect(found(bundle('"Draft"'), source, compiled, mappings)).toEqual(["<main>", null, "<b>End"]);
});

test("a component the bundler replaced with a tag never maps to a removed element with that tag", () => {
  const source = "export const Main = () => (SHOW ? <div /> : <Tag />);\n";

  const compiled = [
    'import { jsx } from "react/jsx-runtime";',
    'export const Main = () => SHOW ? /* @__PURE__ */ jsx("div", {}) : /* @__PURE__ */ jsx(Tag, {});',
  ];

  const mappings = "AAAkC;AAA3B,aAAM,OAAO,MAAO,OAAO,oBAAC,SAAI,IAAK,oBAAC,OAAI;";
  const bundle = ['const Main = () => false ? 0 : /* @__PURE__ */ (0,runtime.jsx)("div", {});'];

  expect(found(bundle, source, compiled, mappings)).toEqual([null]);
});

test("identical elements stay unmapped when either could be the one left in the bundle", () => {
  const source = `export const Main = () => (
  <main>
    {process.env.DRAFT ? <i>Same</i> : <i>Same</i>}
    <b>End</b>
  </main>
);
`;

  const compiled = [
    'import { jsx, jsxs } from "react/jsx-runtime";',
    'export const Main = () => /* @__PURE__ */ jsxs("main", { children: [',
    '  process.env.DRAFT ? /* @__PURE__ */ jsx("i", { children: "Same" }) : /* @__PURE__ */ jsx("i", { children: "Same" }),',
    '  /* @__PURE__ */ jsx("b", { children: "End" })',
    "] });",
  ];

  const mappings =
    "AACE,SACuB,KADvB;AADK,aAAM,OAAO,MAClB,qBAAC,UACE;AAAA,UAAQ,IAAI,QAAQ,oBAAC,OAAE,kBAAI,IAAO,oBAAC,OAAE,kBAAI;AAAA,EAC1C,oBAAC,OAAE,iBAAG;AAAA,GACR;";

  const bundle = [
    'const Main = () => /* @__PURE__ */ (0,runtime.jsxs)("main", { children: [',
    '   false ? 0 : /* @__PURE__ */ (0,runtime.jsx)("i", { children: "Same" }),',
    '  /* @__PURE__ */ (0,runtime.jsx)("b", { children: "End" })',
    "] });",
  ];

  expect(found(bundle, source, compiled, mappings)).toEqual(["<main>", null, "<b>End"]);
});

test("elements a compiler moved out of their parent stay unmapped", () => {
  const source = "export const Main = () => <div><div>One</div></div>;\n";

  const compiled = [
    'import { jsx } from "react/jsx-runtime";',
    'export const Main = () => /* @__PURE__ */ jsx("div", { children: /* @__PURE__ */ jsx("div", { children: "One" }) });',
  ];

  const mappings = "AAA+B;AAAxB,aAAM,OAAO,MAAM,oBAAC,SAAI,8BAAC,SAAI,iBAAG,GAAM;";

  const bundle = [
    'const inner = /* @__PURE__ */ (0,runtime.jsx)("div", { children: "One" });',
    'const Main = () => /* @__PURE__ */ (0,runtime.jsx)("div", { children: inner });',
  ];

  expect(found(bundle, source, compiled, mappings)).toEqual([null, null]);
});

test("every line break of JavaScript counts in the offset of an element", () => {
  const source = 'const note = "\u2028";\rexport const Main = () => <p><i>One</i></p>;\n';

  const compiled = [
    'import { jsx } from "react/jsx-runtime";',
    String.raw`const note = "\u2028";`,
    'export const Main = () => /* @__PURE__ */ jsx("p", { children: /* @__PURE__ */ jsx("i", { children: "One" }) });',
  ];

  const mappings = "AAE6B;AAF7B,MAAM,OAAO;AAEN,aAAM,OAAO,MAAM,oBAAC,OAAE,8BAAC,OAAE,iBAAG,GAAI;";

  const bundle = [
    'const Main = () => /* @__PURE__ */ (0,runtime.jsx)("p", { children: /* @__PURE__ */ (0,runtime.jsx)("i", { children: "One" }) });',
  ];

  expect(found(bundle, source, compiled, mappings)).toEqual(["<p>", "<i>One"]);
});

test("a bundler that spells literals differently keeps the mapping", () => {
  const source = `export const Main = () => <p title="it's">Zażółć "text"</p>;\n`;

  const compiled = [
    'import { jsx } from "react/jsx-runtime";',
    String.raw`export const Main = () => /* @__PURE__ */ jsx("p", { title: "it's", children: 'Za\u017C\xF3\u0142\u0107 "text"' });`,
  ];

  const mappings = "AAA0B;AAAnB,aAAM,OAAO,MAAM,oBAAC,OAAE,OAAM,QAAO,6CAAa;";

  const bundle = [
    String.raw`const Main = () => /*#__PURE__*/ (0,runtime.jsx)("p", { title: 'it\'s', children: "Zaż\xf3łć \"text\"" });`,
  ];

  expect(found(bundle, source, compiled, mappings)).toEqual([`<p title="it's">Zażółć "text"`]);
});
