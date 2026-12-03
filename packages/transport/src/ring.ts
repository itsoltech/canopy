/** Single-ended FIFO. Vacated slots release their entries even while the ring stays full. */
export class Ring<T> {
  #slots: (T | undefined)[] = [];
  #head = 0;
  #length = 0;

  get length(): number {
    return this.#length;
  }

  at(index: number): T | undefined {
    return this.#slots[(this.#head + index) % this.#slots.length];
  }

  push(value: T): void {
    if (this.#length === this.#slots.length) {
      const slots: (T | undefined)[] = [];
      slots.length = Math.max(8, this.#length * 2);

      for (let i = 0; i < this.#length; i++) slots[i] = this.at(i);
      this.#head = 0;
      this.#slots = slots;
    }

    this.#slots[(this.#head + this.#length++) % this.#slots.length] = value;
  }

  removeHead(): T {
    // SAFETY: the channel only dequeues a nonempty ring.
    const value = this.#slots[this.#head]!;
    this.#slots[this.#head] = undefined;
    this.#head = (this.#head + 1) % this.#slots.length;
    this.#length--;

    return value;
  }

  truncate(length: number): void {
    if (!length) {
      this.#slots = [];
      this.#head = 0;
    } else {
      for (let i = length; i < this.#length; i++) this.#slots[(this.#head + i) % this.#slots.length] = undefined;
    }

    this.#length = length;
  }
}
