import { BinaryReader, WireType } from "@bufbuild/protobuf/wire";
import { StoredThreadFields } from "./stored-thread-fields.ts";

type Field = Awaited<ReturnType<StoredThreadFields["field"]>>;

export interface MovedKey {
  id: string;
  turn: string;
  start: number;
  length: number;
  kind: "input" | "steer" | "item" | "end" | "goal";
  category: string;
  itemId?: string;
}

async function fields(reader: StoredThreadFields, start: number, end: number) {
  const result = new Map<number, Field>();

  for (let pos = start; pos < end;) {
    const f = await reader.field(pos, end);
    result.set(f.number, f);
    pos = f.end;
  }

  return result;
}

const decoder = new TextDecoder();

async function label(reader: StoredThreadFields, f?: Field) {
  return f?.wire === WireType.LengthDelimited && f.length <= 2048
    ? decoder.decode(await reader.bytes(f.start, f.length))
    : "";
}

const categories = new Map([
  [10, "user_message"],
  [11, "agent_message"],
  [13, "tool"],
  [14, "tool"],
  [15, "tool"],
  [17, "plan"],
  [18, "plan"],
  [20, "tool"],
  [23, "context_compaction"],
]);

async function movedItem(reader: StoredThreadFields, f: Field, outer: Map<number, Field>) {
  const item = outer.get(1);

  if (!item) return;
  const inner = await fields(reader, item.start, item.end);

  if (inner.has(12) || inner.has(30) || inner.has(28)) return;
  const user = inner.get(10);
  const client = user ? await label(reader, (await fields(reader, user.start, user.end)).get(40)) : "";
  const id = await label(reader, inner.get(1));
  // Item IDs from providers are opaque. Keep oversized IDs selectable by turn.
  const turn = await label(reader, outer.get(2));

  if (!turn && outer.get(2)?.length) return;
  const category = categories.get([...inner.keys()].find((n) => n >= 10) ?? 0) ?? "item";

  return { key: { id, turn, start: f.start, length: f.length, kind: "item" as const, category }, client };
}

/** Legacy moves are a packed protobuf. Index offsets and visibility fields; never decode the
 * snapshot or rely on a truncated preview for rewind/withdrawal or echoed steer markers. */
export async function movedKeys(reader: StoredThreadFields, cutoff: bigint, messagesOnly = false) {
  const turns: { key: MovedKey; hasInput: boolean }[] = [];
  const steers = new Map<string, MovedKey>();
  const items: NonNullable<Awaited<ReturnType<typeof movedItem>>>[] = [];
  const goals: MovedKey[] = [];

  for (let pos = 0; pos < reader.size;) {
    const f = await reader.field(pos, reader.size);
    pos = f.end;

    if (f.number === 5 && f.wire === WireType.Varint) {
      const r = new BinaryReader(await reader.bytes(f.start, f.length));
      r.tag();

      if (BigInt(r.uint64()) > cutoff) return [];
    }

    if (![2, 3, 40, 60].includes(f.number) || f.wire !== WireType.LengthDelimited) continue;
    const outer = await fields(reader, f.start, f.end);

    if (f.number === 3) {
      const item = await movedItem(reader, f, outer);

      if (item) items.push(item);
      continue;
    }

    const id = await label(reader, outer.get(1));

    if (!id) continue;
    const size = { start: f.start, length: f.length };

    if (f.number === 2) {
      if (outer.get(823)?.length || outer.get(160)?.length || (await label(reader, outer.get(3))) === "queued")
        continue;

      if (messagesOnly && (await label(reader, outer.get(4))) === "advisor_review") continue;
      const hasInput = [5, 18, 110, 240].some((n) => outer.get(n)?.length);
      turns.push({ key: { ...size, id, turn: id, kind: "input", category: "input" }, hasInput });
    } else if (f.number === 40 && (await label(reader, outer.get(5))) === "delivered") {
      steers.set(id, { ...size, id, turn: await label(reader, outer.get(3)), kind: "steer", category: "steer" });
    } else if (f.number === 60) goals.push({ ...size, id, turn: "", kind: "goal", category: "goal" });
  }

  const keys: MovedKey[] = [];
  const byTurn = Map.groupBy(items, (i) => i.key.turn);
  const messages = Map.groupBy([...steers.values()], (s) => s.turn);

  for (const { key, hasInput } of turns) {
    if (hasInput) keys.push(key);

    for (const item of byTurn.get(key.turn) ?? []) {
      const steer = steers.get(item.client);

      if (steer?.turn === key.turn) {
        keys.push({ ...steer, itemId: item.key.id });
        steers.delete(steer.id);
      } else if (!hasInput || item.key.category !== "user_message") keys.push(item.key);
    }

    for (const s of messages.get(key.turn) ?? []) if (steers.has(s.id)) keys.push(s);
    keys.push({ ...key, kind: "end", category: "end" });
  }

  for (const item of byTurn.get("") ?? []) keys.push(item.key);

  return keys.concat(goals);
}
