import { realpath } from "node:fs/promises";
import { dirname, extname, join, sep } from "node:path";

const within = (root: string, path: string) => path === root || path.startsWith(root + sep);

function byteRange(header: string | null, size: number) {
  const match = /^bytes=(\d+)-(\d*)$/.exec(header ?? "");

  if (!match) return undefined;
  const start = Number(match[1]);
  const end = Math.min(match[2] ? Number(match[2]) : size - 1, size - 1);

  return start <= end ? { start, end } : undefined;
}

/** What keeps Remotion's timeline from listing every layer, and what replaces it for the layer reader. */
const TIMELINE_CHANGES = [
  // A scene that is also registered as a composition is folded, which leaves out its layers.
  ["compositionsByComponent.get(sequence.singleChildComponent)", "undefined"],
  // Effects do not run in hidden scenes, so layers added once data has loaded would be missing.
  // The scenes stay dormant for Remotion, which does not load their media.
  ['dormant && !parentDormant ? "hidden" : "visible"', '"visible"'],
  // Before React 19.2 only the scenes on screen are mounted.
  ["(activityEnabled ? renderActivity : contentVisible)", "(!activityEnabled || renderActivity)"],
] as const;

// Remotion records where its own components were written with an error stack. Take the element's number instead.
const RECORDED_STACK = ["capturedError = new Error", "capturedError = window.canopySource?.() ?? new Error"] as const;

/** Serves Remotion's bundle on loopback for the time of one read. Its public folder is a link to the project's. */
export async function serveBundle(
  bundle: string,
  onRequest: () => void,
  numberElements: (script: string, code: string) => Promise<string>,
) {
  const root = await realpath(bundle);
  const assets = await realpath(join(root, "public")).catch(() => root);
  const unknown = new Set<string>(TIMELINE_CHANGES.map(([line]) => line));

  // The render keeps the original files. Only the layer reader gets every scene mounted and unfolded.
  const everyScene = (source: string) =>
    TIMELINE_CHANGES.reduce((text, [line, replacement]) => {
      if (!text.includes(line)) return text;
      unknown.delete(line);

      return text.replaceAll(line, replacement);
    }, source);

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      if (request.headers.get("host") !== server.url.host) return new Response(null, { status: 403 });

      if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
      onRequest();
      let path: string;

      try {
        const name = decodeURIComponent(new URL(request.url).pathname);
        path = await realpath(join(root, name === "/" ? "index.html" : name));
      } catch {
        return new Response(null, { status: 404 });
      }

      const file = Bun.file(path);

      if (!(within(root, path) || within(assets, path)) || !(await file.stat()).isFile())
        return new Response(null, { status: 404 });

      // Remotion's code is in the scripts next to the page. The project's own files are in the public folder.
      if (dirname(path) === root && extname(path) === ".js")
        return new Response(everyScene(await numberElements(path, await file.text())).replaceAll(...RECORDED_STACK), {
          headers: { "content-type": file.type },
        });

      const range = byteRange(request.headers.get("range"), file.size);
      const headers = { "accept-ranges": "bytes", "content-type": file.type };

      if (!range) return new Response(file, { headers });

      return new Response(file.slice(range.start, range.end + 1), {
        status: 206,
        headers: { ...headers, "content-range": `bytes ${range.start}-${range.end}/${file.size}` },
      });
    },
  });

  return {
    url: server.url.href,
    /** False for a minified bundle or a Remotion version whose timeline differs. */
    listsEveryScene: () => unknown.size === 0,
    [Symbol.asyncDispose]: () => server.stop(true),
  };
}
