/**
 * Map Tile Utilities
 *
 * Functions for fetching and composing map tiles from free/open-source providers.
 * Converts lat/lng to tile coordinates and composites multiple tiles into a
 * single image for SVG embedding.
 *
 * Supported Providers (all free with attribution):
 * - terrain: OpenTopoMap (CC-BY-SA)
 * - road: OpenStreetMap (ODbL)
 * - satellite: ESRI World Imagery (free with attribution)
 * - toner: Stadia/Stamen Toner (free tier)
 * - watercolor: Stadia/Stamen Watercolor (free tier)
 *
 * PRIVACY: composing a map necessarily contacts a third party — a tile request
 * discloses the viewer's IP and the coordinates being viewed to the provider
 * above. It is therefore governed by the caller's `ResourcePolicy`:
 * `LOCAL_ONLY_RESOURCE_POLICY` (or an `allowedHosts` list that omits the
 * provider) blocks composition instead of leaking, and `staticSrc` remains the
 * way to render a map with zero remote requests.
 */

import type { MapTileStyle, MapMarker } from '@bendyline/squisq/schemas';
import {
  isResourceUrlAllowed,
  ResourcePolicyError,
  type ResourcePolicy,
} from '@bendyline/squisq/markdown';

export interface TileProvider {
  /** URL template with {z}, {x}, {y} placeholders */
  url: string;
  /** Attribution text (required for display) */
  attribution: string;
  /** Maximum zoom level */
  maxZoom: number;
}

/** Every provider above serves tiles of this size (pixels). */
const TILE_SIZE = 256;

/**
 * Free tile providers for each map style.
 * All require attribution to be displayed.
 */
export const TILE_PROVIDERS: Record<MapTileStyle, TileProvider> = {
  terrain: {
    url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: 'Map: OpenTopoMap (CC-BY-SA)',
    maxZoom: 17,
  },
  road: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '© OpenStreetMap contributors',
    maxZoom: 19,
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Imagery: Esri, Maxar, Earthstar',
    maxZoom: 18,
  },
  toner: {
    url: 'https://tiles.stadiamaps.com/tiles/stamen_toner/{z}/{x}/{y}.png',
    attribution: 'Map: Stadia Maps, Stamen Design',
    maxZoom: 20,
  },
  watercolor: {
    url: 'https://tiles.stadiamaps.com/tiles/stamen_watercolor/{z}/{x}/{y}.jpg',
    attribution: 'Map: Stadia Maps, Stamen Design',
    maxZoom: 16,
  },
};

/**
 * Convert latitude/longitude to tile coordinates at a given zoom level.
 * Uses Web Mercator projection (EPSG:3857).
 */
export function latLngToTile(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lng + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { x, y };
}

/**
 * Get the pixel offset within a tile for a given lat/lng.
 */
export function getPixelOffset(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const n = Math.pow(2, zoom);
  const xTile = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yTile = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  return {
    x: (xTile - Math.floor(xTile)) * TILE_SIZE,
    y: (yTile - Math.floor(yTile)) * TILE_SIZE,
  };
}

/**
 * Calculate which tiles are needed to cover a viewport centered on lat/lng.
 * The map continues past the 180th meridian, so a column can appear twice in a
 * view wider than the world; there is nothing beyond the top and bottom rows.
 */
export function getTilesForViewport(
  centerLat: number,
  centerLng: number,
  zoom: number,
  viewportWidth: number,
  viewportHeight: number,
): Array<{ x: number; y: number; screenX: number; screenY: number }> {
  const centerTile = latLngToTile(centerLat, centerLng, zoom);
  const pixelOffset = getPixelOffset(centerLat, centerLng, zoom);

  const worldTiles = Math.pow(2, zoom);

  // Screen position of the center tile
  const centerScreenX = viewportWidth / 2 - pixelOffset.x;
  const centerScreenY = viewportHeight / 2 - pixelOffset.y;

  // First and last tile offsets from the center tile that reach into the view
  const firstX = -Math.ceil(centerScreenX / TILE_SIZE);
  const lastX = Math.ceil((viewportWidth - centerScreenX) / TILE_SIZE) - 1;
  const firstY = Math.max(-Math.ceil(centerScreenY / TILE_SIZE), -centerTile.y);
  const lastY = Math.min(
    Math.ceil((viewportHeight - centerScreenY) / TILE_SIZE) - 1,
    worldTiles - 1 - centerTile.y,
  );

  const tiles: Array<{ x: number; y: number; screenX: number; screenY: number }> = [];

  for (let dy = firstY; dy <= lastY; dy++) {
    for (let dx = firstX; dx <= lastX; dx++) {
      tiles.push({
        x: (((centerTile.x + dx) % worldTiles) + worldTiles) % worldTiles,
        y: centerTile.y + dy,
        screenX: centerScreenX + dx * TILE_SIZE,
        screenY: centerScreenY + dy * TILE_SIZE,
      });
    }
  }

  return tiles;
}

export function buildTileUrl(provider: TileProvider, x: number, y: number, z: number): string {
  return provider.url.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

async function fetchTileImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load tile: ${url}`));
    img.src = url;
  });
}

export interface ComposeMapOptions {
  center: { lat: number; lng: number };
  zoom: number;
  style: MapTileStyle;
  /** Output width in pixels */
  width: number;
  /** Output height in pixels */
  height: number;
  /** Optional markers to render */
  markers?: MapMarker[];
  /** Show attribution (default: true) */
  showAttribution?: boolean;
  /**
   * Governs whether the tile host may be contacted (see PRIVACY above); a
   * blocking policy rejects with `ResourcePolicyError`.
   * Defaults to the interactive policy, which permits remote hosts.
   */
  policy?: ResourcePolicy;
}

/**
 * Compose map tiles into a single data URL image.
 *
 * This is the main function for generating map images for blocks.
 * It fetches all needed tiles, composites them on a canvas, and
 * returns a data URL that can be used in an SVG <image> element.
 * A missing tile leaves a plain square; rejects when none can be drawn.
 */
export async function composeMapImage(options: ComposeMapOptions): Promise<string> {
  const { center, zoom, style, width, height, markers = [], showAttribution = true } = options;

  const provider = TILE_PROVIDERS[style];
  const clampedZoom = Math.min(zoom, provider.maxZoom);

  // Check the provider against the policy BEFORE any request. Every tile in a
  // compose comes from this one host, so a single up-front check is decisive —
  // and it must fail loudly: the per-tile catch below swallows load errors, so
  // a blocked provider would otherwise render as a plausible-looking blank map
  // WITH attribution, hiding the fact that the policy stopped it.
  const probeUrl = buildTileUrl(provider, 0, 0, clampedZoom);
  if (!isResourceUrlAllowed(probeUrl, options.policy)) {
    throw new ResourcePolicyError(
      'RESOURCE_BLOCKED',
      `Map tiles for style "${style}" are blocked by the resource policy (${provider.url}). ` +
        'Composing a map contacts the tile host; supply the map as `staticSrc` to render ' +
        'it without any remote request.',
    );
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Failed to get canvas context');

  // Fill with a neutral background in case tiles fail to load
  ctx.fillStyle = style === 'toner' ? '#ffffff' : '#e5e7eb';
  ctx.fillRect(0, 0, width, height);

  const tiles = getTilesForViewport(center.lat, center.lng, clampedZoom, width, height);

  let drawnTiles = 0;
  const tilePromises = tiles.map(async (tile) => {
    const url = buildTileUrl(provider, tile.x, tile.y, clampedZoom);
    try {
      const img = await fetchTileImage(url);
      ctx.drawImage(img, tile.screenX, tile.screenY, TILE_SIZE, TILE_SIZE);
      drawnTiles++;
    } catch (err: unknown) {
      // Tile failed to load - leave background color
      console.warn(`Tile load failed: ${url}`, err);
    }
  });

  await Promise.all(tilePromises);

  // An empty panel with the provider's credit on it would pass for a map.
  if (drawnTiles === 0) {
    throw new Error(`No map tile could be loaded for style "${style}" (${provider.url}).`);
  }

  for (const marker of markers) {
    drawMarker(ctx, marker, center, clampedZoom, width, height);
  }

  if (showAttribution) {
    drawAttribution(ctx, provider.attribution, width, height);
  }

  return canvas.toDataURL('image/png');
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  marker: MapMarker,
  center: { lat: number; lng: number },
  zoom: number,
  width: number,
  height: number,
): void {
  // Calculate screen position of marker relative to center
  const centerTile = latLngToTile(center.lat, center.lng, zoom);
  const markerTile = latLngToTile(marker.lat, marker.lng, zoom);

  const centerOffset = getPixelOffset(center.lat, center.lng, zoom);
  const markerOffset = getPixelOffset(marker.lat, marker.lng, zoom);

  // The world repeats sideways: take the copy of the marker nearest the center.
  const worldWidth = Math.pow(2, zoom) * TILE_SIZE;
  const distance = (markerTile.x - centerTile.x) * TILE_SIZE + (markerOffset.x - centerOffset.x);
  const dx = distance - Math.round(distance / worldWidth) * worldWidth;
  const dy = (markerTile.y - centerTile.y) * TILE_SIZE + (markerOffset.y - centerOffset.y);

  const screenX = width / 2 + dx;
  const screenY = height / 2 + dy;

  const color = marker.color || '#ef4444';
  const icon = marker.icon || 'pin';

  ctx.save();

  if (icon === 'pin') {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(screenX, screenY - 12, 8, Math.PI, 0, false);
    ctx.lineTo(screenX, screenY);
    ctx.closePath();
    ctx.fill();

    // White dot in center
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(screenX, screenY - 12, 3, 0, Math.PI * 2);
    ctx.fill();
  } else if (icon === 'circle') {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(screenX, screenY, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  } else if (icon === 'star') {
    ctx.fillStyle = color;
    drawStar(ctx, screenX, screenY, 5, 10, 5);
    ctx.fill();
  }

  if (marker.label) {
    ctx.fillStyle = '#1f2937';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(marker.label, screenX, screenY + 20);
  }

  ctx.restore();
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  spikes: number,
  outerRadius: number,
  innerRadius: number,
): void {
  let rot = (Math.PI / 2) * 3;
  const step = Math.PI / spikes;

  ctx.beginPath();
  ctx.moveTo(cx, cy - outerRadius);

  for (let i = 0; i < spikes; i++) {
    ctx.lineTo(cx + Math.cos(rot) * outerRadius, cy + Math.sin(rot) * outerRadius);
    rot += step;
    ctx.lineTo(cx + Math.cos(rot) * innerRadius, cy + Math.sin(rot) * innerRadius);
    rot += step;
  }

  ctx.lineTo(cx, cy - outerRadius);
  ctx.closePath();
}

function drawAttribution(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  height: number,
): void {
  ctx.save();

  // Semi-transparent background
  ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
  const padding = 4;
  ctx.font = '10px system-ui, sans-serif';
  const textWidth = ctx.measureText(text).width;
  ctx.fillRect(width - textWidth - padding * 2 - 4, height - 16, textWidth + padding * 2, 14);

  ctx.fillStyle = '#374151';
  ctx.textAlign = 'right';
  ctx.fillText(text, width - padding - 4, height - 5);

  ctx.restore();
}
