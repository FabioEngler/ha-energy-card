/**
 * Distributes sections, in their order, over columns so that the tallest column is as
 * short as possible. The first column already holds the diagram; every other column
 * gets at least one section. Returns the sections of each column as [from, to).
 */
export function balanceColumns(heights: number[], columns: number, first: number): [number, number][] {
  const count = Math.max(1, Math.min(columns, heights.length + 1));
  const sum = (from: number, to: number) => heights.slice(from, to).reduce((a, b) => a + b, 0);
  const fill = (column: number, from: number): { tallest: number; ranges: [number, number][] } => {
    const base = column === 0 ? first : 0;
    const remaining = count - column - 1;
    if (!remaining) return { tallest: base + sum(from, heights.length), ranges: [[from, heights.length]] };
    let best: { tallest: number; ranges: [number, number][] } | undefined;
    for (let to = column === 0 ? from : from + 1; to <= heights.length - remaining; to++) {
      const rest = fill(column + 1, to);
      const tallest = Math.max(base + sum(from, to), rest.tallest);
      if (!best || tallest < best.tallest) best = { tallest, ranges: [[from, to], ...rest.ranges] };
    }
    return best!;
  };
  return fill(0, 0).ranges;
}
/** Column count for a card width. Leaving a layout takes a narrower card than entering it. */
export function columnsFor(width: number, current: number): number {
  // A page scrollbar comes and goes with the card's height; it must not switch the layout back and forth.
  const from = (columns: number, start: number) => width >= (current >= columns ? start - 30 : start);
  return from(3, 1000) ? 3 : from(2, 700) ? 2 : 1;
}
/** Never leaves a single tile alone in its row for the usual two to six tiles. */
export const tileWidth = (count: number) => count === 2 || count === 4 ? '34%' : '26%';
