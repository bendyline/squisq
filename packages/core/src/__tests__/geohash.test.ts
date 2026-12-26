import { describe, it, expect } from 'vitest';
import {
  encodeGeohash,
  decodeGeohash,
  getNeighbors,
  getGeohash4Neighbors,
  getGeohashPrefix,
  geohashToHierarchicalPath,
  getGeohashPath,
  geohashOverlapsBounds,
} from '../spatial/Geohash';
import { sampleGreatCircle } from '../spatial/GreatCircle';

describe('encodeGeohash / decodeGeohash round-trip', () => {
  it('encodes and decodes Seattle', () => {
    const lat = 47.6062;
    const lng = -122.3321;
    const hash = encodeGeohash(lat, lng, 6);
    expect(hash).toHaveLength(6);

    const decoded = decodeGeohash(hash);
    expect(decoded.lat).toBeCloseTo(lat, 1);
    expect(decoded.lng).toBeCloseTo(lng, 1);
  });

  it('encodes and decodes equator/prime meridian', () => {
    const hash = encodeGeohash(0, 0, 4);
    expect(hash).toHaveLength(4);
    const decoded = decodeGeohash(hash);
    expect(decoded.lat).toBeCloseTo(0, 0);
    expect(decoded.lng).toBeCloseTo(0, 0);
  });

  it('defaults to precision 9', () => {
    const hash = encodeGeohash(47.6, -122.3);
    expect(hash).toHaveLength(9);
  });
});

describe('getNeighbors', () => {
  it('returns 8 neighbors', () => {
    expect(getNeighbors('c23n')).toEqual(
      ['c23p', 'c23r', 'c23q', 'c23m', 'c23j', 'c22v', 'c22y', 'c22z'], // clockwise from north
    );
  });

  it.each(['zzzz', 'bpbp', '0000', 'upbp'])('gives a cell at a pole fewer: %s', (hash) => {
    const neighbors = getNeighbors(hash);
    expect(new Set(neighbors).size).toBe(neighbors.length);
    expect(neighbors).toHaveLength(5);
    expect(neighbors).not.toContain(hash);
    expect(getGeohash4Neighbors(hash)).toEqual([hash, ...neighbors]);
  });
});

describe('getGeohash4Neighbors', () => {
  it('returns center + 8 neighbors (9 total)', () => {
    expect(getGeohash4Neighbors('c23n')).toEqual(['c23n', ...getNeighbors('c23n')]);
  });

  it('returns empty array for non-4-char input', () => {
    expect(getGeohash4Neighbors('c2')).toEqual([]);
    expect(getGeohash4Neighbors('c23nn')).toEqual([]);
  });
});

describe('getGeohashPrefix', () => {
  it('extracts prefix', () => {
    expect(getGeohashPrefix('c23nxy', 4)).toBe('c23n');
    expect(getGeohashPrefix('c23nxy', 2)).toBe('c2');
  });
});

describe('geohashToHierarchicalPath', () => {
  it('converts 4-char geohash to path', () => {
    expect(geohashToHierarchicalPath('c23n')).toBe('c/2/3/n');
    expect(geohashToHierarchicalPath('9q8y')).toBe('9/q/8/y');
  });

  it('returns empty string for non-4-char input', () => {
    expect(geohashToHierarchicalPath('c2')).toBe('');
    expect(geohashToHierarchicalPath('c23nn')).toBe('');
  });
});

describe('getGeohashPath', () => {
  it('returns empty for same cell', () => {
    expect(getGeohashPath('c23n', 'c23n')).toEqual([]);
  });

  it('returns intermediate cells between two geohashes', () => {
    const path = getGeohashPath('c23n', 'c24k');
    expect(path.length).toBeGreaterThan(0);
    path.forEach((h) => {
      expect(h).toHaveLength(4);
      expect(h).not.toBe('c23n');
      expect(h).not.toBe('c24k');
    });
  });

  it.each([
    ['c23nb', 'c23wz', 5, 20],
    ['c23nbc', 'c23nv9', 6, 16],
    ['c23nbc', 'c23ng3', 6, 9],
    ['unpp', 'uqnp', 4, 25],
    ['c23n', 'dr5r', 4, 177],
    // Across the antimeridian, over a pole, and between opposite cells.
    ['xbpb', '80h0', 4, 1],
    ['upzz', 'bpbp', 4, 1],
    ['s000', '2pbp', 4, 500],
    ['f27b', 'nrez', 4, 500],
  ])('misses no cell from %s to %s at precision %i', (from, to, precision, atLeast) => {
    const path = getGeohashPath(from, to, precision);
    expect(path.length).toBeGreaterThanOrEqual(atLeast);
    expect(new Set(path).size).toBe(path.length);
    const found = new Set([from, to, ...path]);
    const missed = sampleGreatCircle(decodeGeohash(from), decodeGeohash(to), 20_000)
      .map(({ lat, lng }) => encodeGeohash(lat, lng, precision))
      .filter((cell) => !found.has(cell));
    expect(missed).toEqual([]);
  });
});

describe('geohashOverlapsBounds', () => {
  it('detects overlap', () => {
    // Seattle area: c23n
    const bounds = { north: 48, south: 47, east: -122, west: -123 };
    const hash = encodeGeohash(47.6, -122.3, 4);
    expect(geohashOverlapsBounds(hash, bounds)).toBe(true);
  });

  it('detects non-overlap', () => {
    // Tokyo area bounds
    const bounds = { north: 36, south: 35, east: 140, west: 139 };
    // Seattle geohash
    const hash = encodeGeohash(47.6, -122.3, 4);
    expect(geohashOverlapsBounds(hash, bounds)).toBe(false);
  });
});
