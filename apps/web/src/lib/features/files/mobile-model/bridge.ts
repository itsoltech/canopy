import { isString, num, parseObject, str } from "@canopy/domain/json";
import { MODEL_PREVIEW_BYTES } from "@canopy/domain/thread-files";
import { parseModelView, type ModelView } from "@canopy/domain/model-view";

function post(action: string, id = 0, name = "") {
  window.ReactNativeWebView?.postMessage(JSON.stringify({ action, id, name }));
}

type Transfer = {
  id: number;
  resolve: (bytes: Uint8Array<ArrayBuffer>) => void;
  reject: (error: Error) => void;
  offset: number;
  bytes?: Uint8Array<ArrayBuffer>;
};

/** One range in flight. Acknowledge only after copying it out of the platform message. */
export function connect(direct: (command?: ModelView, change?: ModelView) => void) {
  let sequence = 0;
  let current: Transfer | undefined;
  let tail = Promise.resolve();
  const resources = new Map<string, Promise<Uint8Array<ArrayBuffer>>>();

  function read(name: string) {
    const cached = resources.get(name);

    if (cached) return cached;

    if (resources.size >= 49 || name.length > 4096) return Promise.reject(new Error("Model resource limit"));

    const job = tail.then(
      () =>
        new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
          current = { id: ++sequence, resolve, reject, offset: 0 };
          post("read", current.id, name);
        }),
    );

    tail = job.then(
      () => undefined,
      () => undefined,
    );
    resources.set(name, job);

    return job;
  }

  function receive(event: Event) {
    if (!(event instanceof MessageEvent) || event.source || !isString(event.data)) return;
    const message = parseObject(event.data);

    if (message["action"] === "direct") {
      direct(parseModelView(str(message["command"])), parseModelView(str(message["change"])));

      return;
    }

    const job = current;

    if (!job || job.id !== num(message["id"])) return;

    try {
      const size = num(message["size"]);

      if (message["action"] !== "chunk" || size <= 0 || size > MODEL_PREVIEW_BYTES) throw new Error("Read failed");
      job.bytes ??= new Uint8Array(size);
      const data = atob(str(message["data"]));

      if (!data || size !== job.bytes.length || job.offset + data.length > size) throw new Error("Invalid chunk");

      for (let i = 0; i < data.length; i++) job.bytes[job.offset++] = data.charCodeAt(i);

      if (job.offset < size) {
        post("next", job.id);

        return;
      }

      current = undefined;
      job.resolve(job.bytes);
    } catch {
      current = undefined;
      job.reject(new Error("Could not read the file."));
    }
  }

  window.addEventListener("message", receive);
  document.addEventListener("message", receive);
  window.ReactNativeWebView?.postMessage("ready");

  return read;
}
