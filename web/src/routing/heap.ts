/** Binary min-heap keyed by a numeric priority. Ties keep insertion order. */

export class MinHeap<T> {
  private readonly items: { key: number; value: T; order: number }[] = [];
  private order = 0;

  get size(): number {
    return this.items.length;
  }

  push(key: number, value: T): void {
    this.items.push({ key, value, order: this.order++ });
    this.siftUp(this.items.length - 1);
  }

  pop(): { key: number; value: T } | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop();
    if (last && items.length > 0) {
      items[0] = last;
      this.siftDown(0);
    }
    return { key: top.key, value: top.value };
  }

  private less(a: number, b: number): boolean {
    const left = this.items[a];
    const right = this.items[b];
    if (left.key !== right.key) return left.key < right.key;
    return left.order < right.order;
  }

  private siftUp(index: number): void {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!this.less(i, parent)) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  private siftDown(index: number): void {
    const items = this.items;
    let i = index;
    for (;;) {
      const left = i * 2 + 1;
      const right = left + 1;
      let best = i;
      if (left < items.length && this.less(left, best)) best = left;
      if (right < items.length && this.less(right, best)) best = right;
      if (best === i) break;
      this.swap(i, best);
      i = best;
    }
  }

  private swap(a: number, b: number): void {
    const items = this.items;
    const tmp = items[a];
    items[a] = items[b];
    items[b] = tmp;
  }
}
