import { describe, it, expect } from 'vitest';
import { BREAST_HEIGHT_M, MtgScale } from '../src/core/types.js';

describe('bootstrap skeleton', () => {
  it('exposes the frozen contract constants', () => {
    expect(BREAST_HEIGHT_M).toBe(1.3);
    expect(MtgScale.Plant).toBe(1);
    expect(MtgScale.Internode).toBe(4);
  });
});
