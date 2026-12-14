import { createHash } from "node:crypto";
import type { ClientChannel } from "ssh2";
import { InvalidError } from "../errors.ts";

/** Only fixed messages safe for the owner and persistent lease history. */
export class GitReadError extends InvalidError {}

export type GitDownload = { head: string; write: (chunk: Buffer) => Promise<void> };

const invalidResponse = () =>
  new GitReadError("Git returned an incomplete or invalid response. Check the repository and try again.");

// Two maximum-sized Git packets fit, including the previous batch's SHA-1 tail.
const BATCH_BYTES = 128 * 1024;

// SSH chunks can split any pkt-line, including its 4-byte length. Pull from the channel
// only as needed so a slow destination applies backpressure to the SSH window.
class Packets {
  readonly #source: AsyncIterator<Buffer>;
  #buffer: Buffer = Buffer.alloc(0);

  constructor(channel: ClientChannel) {
    this.#source = channel[Symbol.asyncIterator]();
  }

  async #take(size: number) {
    if (this.#buffer.length >= size) {
      const data = this.#buffer.subarray(0, size);
      this.#buffer = this.#buffer.subarray(size);

      return data;
    }

    const data = Buffer.allocUnsafe(size);
    let offset = this.#buffer.copy(data);

    while (offset < size) {
      const next = await this.#source.next();

      if (next.done) throw invalidResponse();
      const copied = next.value.copy(data, offset);
      offset += copied;
      this.#buffer = next.value.subarray(copied);
    }

    return data;
  }

  async next() {
    const header = (await this.#take(4)).toString("latin1");

    if (header === "0000") return null;

    if (!/^[\da-f]{4}$/.test(header)) throw invalidResponse();
    const length = Number.parseInt(header, 16);

    if (length <= 4 || length > 65520) throw invalidResponse();

    return this.#take(length - 4);
  }

  async end() {
    if (this.#buffer.length || !(await this.#source.next()).done) throw invalidResponse();
  }
}

async function advertisement(packets: Packets, branch: string) {
  let capabilities = new Set<string>();
  let head = "";
  let bytes = 0;

  for (;;) {
    const packet = await packets.next();

    if (!packet) break;
    const [line, options] = packet.toString("latin1").replace(/\n$/, "").split("\0");

    if (!line || line.startsWith("ERR ")) throw invalidResponse();

    if (!bytes && options) capabilities = new Set(options.split(" "));
    bytes += packet.length + 4;

    if (bytes > 16 * 1024 ** 2)
      throw new GitReadError("Git listed too many branches and tags. Choose a smaller repository.");

    if (line.slice(40) === " refs/heads/" + branch) {
      if (head || !/^[a-f0-9]{40} /.test(line) || line.startsWith("0".repeat(40))) throw invalidResponse();
      head = line.slice(0, 40);
    }
  }

  if ([...capabilities].some((option) => option.startsWith("object-format=") && option !== "object-format=sha1"))
    throw new GitReadError("This Git repository uses an unsupported format. Choose a SHA-1 repository.");

  if (!head) throw new GitReadError("Git couldn’t find the branch. Check the branch name and deploy key.");

  return { head, capabilities };
}

function pktLine(line: string) {
  return (line.length + 5).toString(16).padStart(4, "0") + line + "\n";
}

async function negotiate(channel: ClientChannel, packets: Packets, head: string, capabilities: Set<string>) {
  const band = capabilities.has("side-band-64k") ? "side-band-64k" : "side-band";

  if (!capabilities.has(band) || !capabilities.has("shallow"))
    throw new GitReadError("The Git server can’t send a shallow copy. Choose another repository.");
  // No haves, thin-pack, tags or history. Request only capabilities the server offered.
  const options = [band, "no-progress", "ofs-delta"].filter((name) => capabilities.has(name));
  channel.write(pktLine(`want ${head} ${options.join(" ")}`) + pktLine("deepen 1") + "0000");

  // A root commit has no parents to cut off and can yield just a flush here.
  const shallow = await packets.next();

  if (shallow && (shallow.toString("latin1").replace(/\n$/, "") !== "shallow " + head || (await packets.next())))
    throw invalidResponse();

  channel.end(pktLine("done"));
  const ack = await packets.next();

  if (ack?.toString("latin1").replace(/\n$/, "") !== "NAK") throw invalidResponse();
}

async function receive(packets: Packets, download: GitDownload, signal: AbortSignal) {
  const checksum = createHash("sha1");
  let batch = Buffer.alloc(BATCH_BYTES);
  let used = 0;
  let total = 0;
  let overhead = 0;

  for (;;) {
    const packet = await packets.next();
    signal.throwIfAborted();

    if (!packet) break;
    overhead += packet[0] === 2 ? packet.length + 4 : 5;

    if (overhead > 16 * 1024 ** 2) throw invalidResponse();

    if (packet[0] === 2) continue;

    if (packet[0] !== 1) throw invalidResponse();
    const chunk = packet.subarray(1);

    if (!chunk.length) continue;

    if (total + chunk.length > 512 * 1024 ** 2)
      throw new GitReadError("The Git download exceeds 512 MB. Choose a smaller repository.");

    // Each sideband payload is under 64 KiB. Combine small packets and carry the
    // last 20 bytes forward in case they belong to the SHA-1 trailer.
    if (used + chunk.length > batch.length) {
      const data = batch.subarray(0, used - 20);
      checksum.update(data);
      const next = Buffer.alloc(BATCH_BYTES);
      used = batch.copy(next, 0, used - 20, used);
      batch = next;
      await download.write(data);
    }

    used += chunk.copy(batch, used);

    if (
      total < 12 &&
      used >= 12 &&
      (batch.toString("latin1", 0, 4) !== "PACK" || ![2, 3].includes(batch.readUInt32BE(4)))
    )
      throw invalidResponse();
    total += chunk.length;
  }

  if (total < 32) throw invalidResponse();
  checksum.update(batch.subarray(0, used - 20));

  if (!checksum.digest().equals(batch.subarray(used - 20, used))) throw invalidResponse();
  await download.write(batch.subarray(0, used));
}

export async function uploadPack(
  channel: ClientChannel,
  branch: string,
  download: GitDownload | undefined,
  signal: AbortSignal,
) {
  const packets = new Packets(channel);
  const { head, capabilities } = await advertisement(packets, branch);
  signal.throwIfAborted();

  if (download) {
    if (download.head !== head) throw new GitReadError("The Git branch changed. Review the project again.");
    await negotiate(channel, packets, head, capabilities);
    await receive(packets, download, signal);
  } else channel.end("0000");

  await packets.end();

  return head;
}
