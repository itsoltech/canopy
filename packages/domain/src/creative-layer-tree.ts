import type { CreativeLayer } from "./creative-preview.ts";

/**
 * A layer is visible if it has zero collapsed ancestors. Each fold adds one to
 * a contiguous range in source order. Keep the minimum and its frequency so
 * reopening a parent preserves nested folds, even across streamed batches.
 * Uniform spans need no children. The recursion follows log2(size), never the
 * nesting depth of the user's composition.
 */
class Coverage {
  #minimum = 0;
  #frequency: number;
  #pending = 0;
  #children: [Coverage, Coverage] | undefined;

  constructor(readonly size: number) {
    this.#frequency = size;
  }

  get visible(): number {
    return this.#minimum === 0 ? this.#frequency : 0;
  }

  grow(): Coverage {
    const next = new Coverage(this.size * 2);

    if (this.visible !== this.size) next.#merge(this, new Coverage(this.size));

    return next;
  }

  #merge(left: Coverage, right: Coverage) {
    this.#minimum = Math.min(left.#minimum, right.#minimum);
    this.#frequency =
      (left.#minimum === this.#minimum ? left.#frequency : 0) +
      (right.#minimum === this.#minimum ? right.#frequency : 0);
    this.#children = this.#frequency === this.size ? undefined : [left, right];
  }

  #shift(delta: number) {
    this.#minimum += delta;

    if (this.#children) this.#pending += delta;
  }

  #split(): [Coverage, Coverage] {
    const children: [Coverage, Coverage] = this.#children ?? [new Coverage(this.size / 2), new Coverage(this.size / 2)];
    const delta = this.#children ? this.#pending : this.#minimum;

    if (delta) {
      children[0].#shift(delta);
      children[1].#shift(delta);
      this.#pending = 0;
    }

    return children;
  }

  add(from: number, to: number, delta: number): void {
    if (from >= to || !delta) return;

    if (from === 0 && to === this.size) {
      this.#shift(delta);

      return;
    }

    const [left, right] = this.#split();
    const half = left.size;

    if (from < half) left.add(from, Math.min(to, half), delta);

    if (to > half) right.add(Math.max(0, from - half), to - half, delta);

    this.#merge(left, right);
  }

  at(row: number): number {
    if (!this.#children) return row;
    const [left, right] = this.#split();

    return row < left.visible ? left.at(row) : left.size + right.at(row - left.visible);
  }

  row(index: number): number {
    if (!this.visible) return -1;

    if (!this.#children) return index;
    const [left, right] = this.#split();

    if (index < left.size) return left.row(index);
    const row = right.row(index - left.size);

    return row < 0 ? -1 : left.visible + row;
  }
}

/** All indices are source indices. Only at() takes a visible row. */
export class CreativeLayerTree {
  #layers: readonly CreativeLayer[] = [];
  #parents: number[] = [];
  #ends: number[] = [];
  #levels: number[] = [];
  #positions: number[] = [];
  // Slot 0 counts roots. Slot i + 1 counts the direct children of layer i.
  #sizes = [0];
  #folded = new Set<number>();
  #openFolds = 0;
  #coverage = new Coverage(1);

  get length(): number {
    return this.#parents.length - (this.#coverage.size - this.#coverage.visible);
  }

  #reset(layers: readonly CreativeLayer[]) {
    this.#layers = layers;
    this.#parents = [];
    this.#ends = [];
    this.#levels = [];
    this.#positions = [];
    this.#sizes = [0];
    this.#folded.clear();
    this.#openFolds = 0;
    this.#coverage = new Coverage(1);
  }

  sync(layers: readonly CreativeLayer[], count: number): void {
    const end = Math.min(layers.length, Math.max(0, Math.floor(count)));

    if (layers !== this.#layers || end < this.#parents.length) this.#reset(layers);

    while (this.#coverage.size < end) this.#coverage = this.#coverage.grow();

    // The last row's parent chain is the open path. Pop it once per layer,
    // attaching depth jumps to the nearest shallower row in the filtered render.
    let run = this.#parents.length;

    for (let i = run; i < end; i++) {
      const depth = layers[i]?.depth ?? 0;
      let parent = i - 1;

      while (parent >= 0 && (layers[parent]?.depth ?? 0) >= depth) {
        this.#ends[parent] = i;

        if (this.#openFolds && this.#folded.has(parent)) {
          this.#coverage.add(run, i, this.#openFolds);
          run = i;
          this.#openFolds--;
        }

        parent = this.parent(parent);
      }

      const position = (this.#sizes[parent + 1] ?? 0) + 1;
      this.#sizes[parent + 1] = position;
      this.#sizes.push(0);
      this.#positions.push(position);
      this.#levels.push(this.level(parent) + 1);
      this.#parents.push(parent);
      this.#ends.push(0);
    }

    this.#coverage.add(run, end, this.#openFolds);
  }

  at(row: number): number {
    return Number.isInteger(row) && row >= 0 && row < this.length ? this.#coverage.at(row) : -1;
  }

  row(index: number): number {
    return Number.isInteger(index) && index >= 0 && index < this.#parents.length ? this.#coverage.row(index) : -1;
  }

  parent(index: number): number {
    return this.#parents[index] ?? -1;
  }

  level(index: number): number {
    return this.#levels[index] ?? 0;
  }

  position(index: number): number {
    return this.#positions[index] ?? 0;
  }

  siblings(index: number): number {
    return this.#sizes[this.parent(index) + 1] ?? 0;
  }

  expandable(index: number): boolean {
    return index >= 0 && (this.#sizes[index + 1] ?? 0) > 0;
  }

  collapsed(index: number): boolean {
    return this.#folded.has(index);
  }

  toggle(index: number): void {
    if (!this.expandable(index)) return;

    const delta = this.#folded.delete(index) ? -1 : 1;
    const end = this.#ends[index];

    if (delta > 0) this.#folded.add(index);

    if (!end) this.#openFolds += delta;
    this.#coverage.add(index + 1, end || this.#parents.length, delta);
  }
}
