import { expect, test } from "bun:test";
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
