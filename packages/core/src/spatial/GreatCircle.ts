/**
 * Great-circle paths on a spherical Earth.
 *
 * `interpolateGreatCircle` and `sampleGreatCircle` walk the shortest path between two
 * coordinates (spherical linear interpolation), which stays true over long and high-latitude
 * routes where a straight lat/lng line distorts badly: use them to sample points along a route,
 * for example to find places near it. `destinationPoint` goes the other way: from a coordinate
 * along a compass bearing for a distance, for example to project a moving position ahead of
 * itself. The sphere is the same one `haversineDistance` uses (mean radius 6,371 km), so the
 * two agree.
 */

import type { Coordinates } from '../schemas/Types.js';

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

/** Mean Earth radius in meters (the sphere `haversineDistance` uses). */
const EARTH_RADIUS_METERS = 6_371_000;

type Vector = readonly [number, number, number];

function toVector({ lat, lng }: Coordinates): Vector {
  const ring = Math.cos(lat * DEG2RAD);
  return [ring * Math.cos(lng * DEG2RAD), ring * Math.sin(lng * DEG2RAD), Math.sin(lat * DEG2RAD)];
}

/**
 * Interpolate a point a `fraction` (0..1) of the way along the great-circle path from `from`
 * to `to`. At fraction 0 returns `from`; at 1 returns `to`. Every great circle through a point
 * reaches the point opposite it; between two such points the path leaves eastward.
 */
export function interpolateGreatCircle(
  from: Coordinates,
  to: Coordinates,
  fraction: number,
): Coordinates {
  const p = toVector(from);
  const q = toVector(to);

  // Angular distance between the points, exact at every size.
  const delta =
    2 *
    Math.atan2(
      Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]),
      Math.hypot(p[0] + q[0], p[1] + q[1], p[2] + q[2]),
    );

  // Coincident points (or numerically tiny): nothing to interpolate.
  if (delta === 0) return { lat: from.lat, lng: from.lng };

  const opposite = Math.sin(delta) < 1e-9;
  const lon = from.lng * DEG2RAD;
  const toward: Vector = opposite ? [-Math.sin(lon), Math.cos(lon), 0] : q;
  const A = opposite
    ? Math.cos(fraction * Math.PI)
    : Math.sin((1 - fraction) * delta) / Math.sin(delta);
  const B = opposite ? Math.sin(fraction * Math.PI) : Math.sin(fraction * delta) / Math.sin(delta);

  const [x, y, z] = p.map((value, axis) => A * value + B * toward[axis]);
  return {
    lat: Math.atan2(z, Math.sqrt(x * x + y * y)) * RAD2DEG,
    lng: Math.atan2(y, x) * RAD2DEG,
  };
}

/**
 * Sample `samples` evenly spaced points (both endpoints included) along the great-circle path.
 * `samples` is clamped to at least 2.
 */
export function sampleGreatCircle(
  from: Coordinates,
  to: Coordinates,
  samples: number,
): Coordinates[] {
  const n = Math.max(2, Math.floor(samples));
  const points: Coordinates[] = [];
  for (let i = 0; i < n; i++) {
    points.push(interpolateGreatCircle(from, to, i / (n - 1)));
  }
  return points;
}

/**
 * The point `distanceMeters` from `from` along the great circle that starts at compass bearing
 * `bearingDeg` (0 north, 90 east). Longitude is normalized to [-180, 180).
 */
export function destinationPoint(
  from: Coordinates,
  bearingDeg: number,
  distanceMeters: number,
): Coordinates {
  const delta = distanceMeters / EARTH_RADIUS_METERS;
  const theta = bearingDeg * DEG2RAD;
  const lat1 = from.lat * DEG2RAD;
  const lon1 = from.lng * DEG2RAD;
  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(delta) + Math.cos(lat1) * Math.sin(delta) * Math.cos(theta),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(theta) * Math.sin(delta) * Math.cos(lat1),
      Math.cos(delta) - Math.sin(lat1) * Math.sin(lat2),
    );
  const lng = ((((lon2 * RAD2DEG + 180) % 360) + 360) % 360) - 180;
  return { lat: lat2 * RAD2DEG, lng };
}
