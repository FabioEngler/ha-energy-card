import { describe, expect, it } from 'vitest';
import { balanceColumns, columnsFor } from './columns';
describe('columns', () => {
  it('keeps the tallest column short and the order intact', () => {
    // Solar plants, today, separate meter, consumers.
    expect(balanceColumns([190, 255, 135, 495], 3, 525)).toEqual([[0, 0], [0, 3], [3, 4]]);
    expect(balanceColumns([190, 255, 135, 495], 2, 525)).toEqual([[0, 1], [1, 4]]);
    expect(balanceColumns([190, 255, 135, 495], 1, 525)).toEqual([[0, 4]]);
  });
  it('never creates an empty column', () => {
    expect(balanceColumns([], 3, 500)).toEqual([[0, 0]]);
    expect(balanceColumns([900], 3, 500)).toEqual([[0, 0], [0, 1]]);
    expect(balanceColumns([100, 100], 3, 500)).toEqual([[0, 0], [0, 1], [1, 2]]);
  });
  it('switches with a margin for scrollbars', () => {
    expect([699, 700, 999, 1000].map(width => columnsFor(width, 1))).toEqual([1, 2, 2, 3]);
    expect([1000, 970, 969].map(width => columnsFor(width, 3))).toEqual([3, 3, 2]);
    expect([700, 670, 669].map(width => columnsFor(width, 2))).toEqual([2, 2, 1]);
  });
});
