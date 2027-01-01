import { expect, test } from "bun:test";
import { bundledCalls, openingTags } from "./jsx-calls.ts";
import { inspectJsx, patchJsx } from "./jsx.ts";

const unsupported = "Only editable literal values can be changed";

test("text containing JSX, inline script and expression breakouts stays one string at the mapped UTF-16 offset", () => {
  const prefix = 'const before = "🎬 <p>Hi</p>";\r\nconst layer = <><p>Hi</p>';
  const suffix = "<p>Hi</p></>;\r\n";
  const text = '"}{run()}</script>\n<&>\u2028\u2029\\u0022';
  const escaped = String.raw`"\"}{run()}\u003c/script\u003e\n\u003c\u0026\u003e\u2028\u2029\\u0022"`;

  for (const [original, expected] of [
    ["<p>Hi</p>", "<p>{" + escaped + "}</p>"],
    ["<p>{/* keep */ 'Hi'}</p>", "<p>{/* keep */ " + escaped + "}</p>"],
  ] as const) {
    const source = prefix + original + suffix;

    expect(patchJsx(source, prefix.length, "layer", { text })).toBe(prefix + expected + suffix);
  }

  const sourceWithDecoy = prefix + "<p>Hi</p>" + suffix;
  expect(() => patchJsx(sourceWithDecoy, prefix.indexOf("<p>"), "layer", { text })).toThrow("could not be found");
  expect(() => patchJsx(sourceWithDecoy, prefix.length + 1, "layer", { text })).toThrow("could not be found");

  for (const key of ["text", "title", "children"]) {
    const source = "<Title " + key + '="A &amp; B" />';
    expect(inspectJsx(source, 0, "owner")).toEqual({ values: { text: "A & B" }, editable: ["text"] });
    expect(patchJsx(source, 0, "owner", { text })).toBe("<Title " + key + "={" + escaped + "} />");
  }
});

test("mixed edits never replace expressions, conflicting props, or values hidden by spreads", () => {
  for (const owner of [
    "<Title text={title} />",
    '<Title text="A" {...props} />',
    '<Title text="A" title="B" />',
    '<Title children="A">{value}</Title>',
    '<Title text="A" text="B" />',
    '<div title="A" />',
  ])
    expect(() => patchJsx(owner, 0, "owner", { text: "B" })).toThrow(unsupported);

  for (const layer of [
    "<div style={style}>A</div>",
    "<div style={{fontSize: px}}>A</div>",
    "<div style={{fontSize: 10, ...other}}>A</div>",
    "<div style={{fontSize: 10, [key]: 12}}>A</div>",
    '<div style={{fontSize: 10, "fontSize": 12}}>A</div>',
    '<div style={{fontSize: "2em"}}>A</div>',
    "<div style={{fontSize: 10}} {...props}>A</div>",
    "<div>Hi {name}</div>",
    "<div>{title}</div>",
  ])
    expect(() => patchJsx(layer, 0, "layer", { fontSize: 36, text: "New" })).toThrow(unsupported);

  for (const layer of ['<div className="card"/>', "<div style={{position: mode}} />", "<div style={{bottom: 10}} />"])
    expect(() => patchJsx(layer, 0, "layer", { left: 4 })).toThrow(unsupported);
});

test("moving a title preserves pixel units, other animated styles and the surrounding file", () => {
  const source =
    'const Title = () => <div style={{fontSize: "32px", /* animate */ opacity: fade(t), left: -3,}}>A</div>;';

  const offset = source.indexOf("<div");
  expect(patchJsx(source, offset, "layer", { fontSize: 24.5, top: -1.5, left: 7 })).toBe(
    'const Title = () => <div style={{top: -1.5, position: "relative", fontSize: "24.5px", /* animate */ opacity: fade(t), left: 7,}}>A</div>;',
  );

  expect(patchJsx("<h1>A</h1>", 0, "layer", { left: 2, top: 3 })).toBe(
    '<h1 style={{left: 2, top: 3, position: "relative"}}>A</h1>',
  );
  expect(() => patchJsx(source, offset, "layer", { top: Infinity })).toThrow("valid value");
});

test("only unambiguous Remotion timing literals may be added or replaced", () => {
  const source = 'import {Sequence as Clip} from "remotion"; const Scene = () => <Clip><Clip from={frame}/></Clip>;';
  const outer = source.indexOf("<Clip");
  const inner = source.lastIndexOf("<Clip");

  expect(inspectJsx(source, outer, "layer")).toEqual({ values: { from: 0 }, editable: ["from", "durationInFrames"] });
  expect(patchJsx(source, outer, "layer", { from: -7, durationInFrames: 10_000_000 })).toBe(
    source.replace("<Clip>", "<Clip from={-7} durationInFrames={10000000}>"),
  );

  expect(() => patchJsx(source, inner, "layer", { from: 0 })).toThrow(unsupported);

  const signed = source.replace("{frame}", "{-/* pre-roll */(10)}");
  expect(patchJsx(signed, inner, "layer", { from: 5 })).toBe(source.replace("{frame}", "{/* pre-roll */(5)}"));

  for (const values of [{ durationInFrames: 0 }, { from: 1.5 }, { from: Number.MAX_SAFE_INTEGER + 1 }])
    expect(() => patchJsx(source, outer, "layer", values)).toThrow("valid value");

  const series = 'import * as R from "remotion"; const scene = <R.Series.Sequence durationInFrames={10}/>';
  const at = series.indexOf("<R.Series");
  expect(() => patchJsx(series, at, "layer", { from: 4 })).toThrow(unsupported);
  expect(patchJsx(series, at, "layer", { durationInFrames: 20 })).toBe(series.replace("{10}", "{20}"));

  for (const prefix of [
    'import {Sequence} from "./other"; const Layer = () => ',
    'import {Sequence} from "remotion"; const Layer = ({Sequence}) => ',
    'import {Sequence} from "remotion"; const Layer = () => { const Sequence = Other; return ',
  ]) {
    const text = prefix + "<Sequence from={3}/>" + (prefix.endsWith("return ") ? "; }" : "");
    expect(() => patchJsx(text, prefix.length, "layer", { from: 4 })).toThrow(unsupported);
  }
});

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
