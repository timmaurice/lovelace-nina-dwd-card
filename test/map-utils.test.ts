import { describe, it, expect } from 'vitest';
import { pinPercent } from '../src/map-utils';
import { MapData } from '../src/map-data';

const MAP: MapData = {
  bounds: { minLat: 50, maxLat: 52, minLon: 8, maxLon: 12 },
  padding: { top: 10, bottom: 20, left: 5, right: 15 },
};

describe('pinPercent', () => {
  it('should put the north-west corner at the top left, inside the padding', () => {
    expect(pinPercent(52, 8, MAP)).toEqual({ x: 5, y: 10 });
  });

  it('should put the south-east corner at the bottom right, inside the padding', () => {
    expect(pinPercent(50, 12, MAP)).toEqual({ x: 85, y: 80 });
  });

  it('should place a point in between in proportion', () => {
    expect(pinPercent(51.5, 9, MAP)).toEqual({ x: 25, y: 27.5 });
  });
});
