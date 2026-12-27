/**
 * Geohash Utilities
 *
 * Provides geohash encoding/decoding and spatial utilities using the standard
 * ngeohash library for core operations, plus custom utilities for overlap checking,
 * directory paths and the cells between two geohashes.
 *
 * Geohashes are a hierarchical spatial indexing system that divides the world
 * into a grid of cells. Each additional character narrows the area by ~1/32.
 *
 * Precision guide:
 * - 4 chars: ~39km x 19km (used for tile indexing)
 * - 5 chars: ~5km x 5km
 * - 6 chars: ~1.2km x 0.6km
 */

import ngeohash from 'ngeohash';
import { interpolateGreatCircle } from './GreatCircle.js';
import { haversineDistance } from './Haversine.js';

/**
 * Encode latitude/longitude to a geohash string.
 */
export function encodeGeohash(lat: number, lng: number, precision = 9): string {
  return ngeohash.encode(lat, lng, precision);
}

/**
 * Decode a geohash to latitude/longitude center with error bounds.
 */
export function decodeGeohash(hash: string): {
  lat: number;
  lng: number;
  latErr: number;
  lngErr: number;
} {
  const result = ngeohash.decode(hash);
  return {
    lat: result.latitude,
    lng: result.longitude,
    latErr: result.error.latitude,
    lngErr: result.error.longitude,
  };
}

/**
 * Get the 8 neighboring geohash cells, clockwise from north. They wrap at the
 * antimeridian. A cell at a pole has none beyond the pole, so it has 5.
 */
export function getNeighbors(hash: string): string[] {
  // ngeohash folds the row beyond a pole back onto the cell's own row.
  return [...new Set(ngeohash.neighbors(hash))].filter((neighbor) => neighbor !== hash);
}

/**
 * Get a 3x3 grid of geohash4 cells (center + 8 neighbors).
 * Useful for expanding a query to the cells adjacent to a center cell, so a
 * point near a cell boundary still matches its neighbors' contents.
 *
 * @param geohash4 - Center geohash4 cell
 * @returns Array of 9 geohash4 cells (center first, then neighbors), or 6 at a pole
 *
 * @example
 * getGeohash4Neighbors('c23n')
 * // => ['c23n', 'c23p', 'c23r', 'c23q', 'c23m', 'c23j', 'c22v', 'c22y', 'c22z']
 */
export function getGeohash4Neighbors(geohash4: string): string[] {
  if (geohash4.length !== 4) return [];
  const neighbors = getNeighbors(geohash4);
  return [geohash4, ...neighbors];
}

/**
 * Get the prefix of a geohash at a given precision.
 * Simple helper for extracting geohash prefixes for directory organization.
 */
export function getGeohashPrefix(geohash: string, precision: number): string {
  return geohash.slice(0, precision);
}

/**
 * Convert a geohash prefix to a hierarchical path.
 *
 * Examples:
 *   "9mud" -> "9/m/u/d"
 *   "9q8y" -> "9/q/8/y"
 *   "c24k" -> "c/2/4/k"
 *
 * This is used for organizing files in hierarchical directories to avoid
 * thousands of folders in a single directory, which causes filesystem
 * performance issues.
 */
export function geohashToHierarchicalPath(geohash4: string): string {
  if (geohash4.length !== 4) return '';
  const [c1, c2, c3, c4] = geohash4.split('');
  return `${c1}/${c2}/${c3}/${c4}`;
}

/** Whether two cells of one precision are the same or share an edge. */
function touches(a: string, b: string): boolean {
  if (a === b) return true;
  const cellA = decodeGeohash(a);
  const cellB = decodeGeohash(b);
  const lng = Math.abs(cellA.lng - cellB.lng);
  const columns = Math.round(Math.min(lng, 360 - lng) / (2 * cellA.lngErr));
  const rows = Math.round(Math.abs(cellA.lat - cellB.lat) / (2 * cellA.latErr));
  return rows + columns <= 1;
}

/**
 * Compute all geohash cells along the great-circle path between two geohash cells,
 * in order, at the given precision, excluding `from` and `to`. The path runs from
 * center to center, so it crosses the antimeridian and the poles correctly.
 *
 * The list grows with the distance divided by the cell size: 1,000 km is about
 * 50 cells at precision 4 and 1,600 at precision 6.
 */
export function getGeohashPath(from: string, to: string, precision = 4): string[] {
  if (from === to) return [];

  const start = decodeGeohash(from);
  const end = decodeGeohash(to);
  const cellAt = (fraction: number): string => {
    const { lat, lng } = interpolateGreatCircle(start, end, fraction);
    return encodeGeohash(lat, lng, precision);
  };

  const seen = new Set([from, to]);
  const path: string[] = [];
  const visit = (cell: string): void => {
    if (seen.has(cell)) return;
    seen.add(cell);
    path.push(cell);
  };

  // Two samples per cell height find nearly every cell. Where two samples do not
  // touch (a clipped corner, or the narrow cells near a pole), halve between them.
  const between = (t0: number, cell0: string, t1: number, cell1: string, depth: number): void => {
    if (depth === 0 || touches(cell0, cell1)) return;
    const middle = (t0 + t1) / 2;
    const cell = cellAt(middle);
    between(t0, cell0, middle, cell, depth - 1);
    visit(cell);
    between(middle, cell, t1, cell1, depth - 1);
  };

  const cellHeight = 2 * decodeGeohash(cellAt(0)).latErr;
  const distance =
    haversineDistance(start, end) / haversineDistance({ lat: 0, lng: 0 }, { lat: 1, lng: 0 });
  const steps = Math.max(2, Math.ceil((2 * distance) / cellHeight));
  let previous = cellAt(0);
  for (let i = 1; i <= steps; i++) {
    const cell = cellAt(i / steps);
    between((i - 1) / steps, previous, i / steps, cell, 20);
    if (i < steps) visit(cell);
    previous = cell;
  }

  return path;
}

/**
 * Check if a geohash cell overlaps with a bounding box.
 * Custom implementation (not available in ngeohash).
 */
export function geohashOverlapsBounds(
  hash: string,
  bounds: { north: number; south: number; east: number; west: number },
): boolean {
  const { lat, lng, latErr, lngErr } = decodeGeohash(hash);

  const hashNorth = lat + latErr;
  const hashSouth = lat - latErr;
  const hashEast = lng + lngErr;
  const hashWest = lng - lngErr;

  return !(
    hashNorth < bounds.south ||
    hashSouth > bounds.north ||
    hashEast < bounds.west ||
    hashWest > bounds.east
  );
}
