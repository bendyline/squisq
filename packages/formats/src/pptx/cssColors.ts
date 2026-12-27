/**
 * CSS colour values as DrawingML can write them: six hex digits and an alpha
 * in thousandths of a percent. An author's fill, stroke or theme colour may be
 * any CSS colour, because the player hands it to the browser as written.
 */

import { oklchToHex } from '@bendyline/squisq/schemas';

export interface ParsedColor {
  hex: string;
  alpha: number;
}

const OPAQUE = 100000;

/** The CSS named colours, as `name hex` pairs. */
const NAMED_COLORS: ReadonlyMap<string, string> = new Map(
  (
    'aliceblue f0f8ff;antiquewhite faebd7;aqua 00ffff;aquamarine 7fffd4;azure f0ffff;' +
    'beige f5f5dc;bisque ffe4c4;black 000000;blanchedalmond ffebcd;blue 0000ff;' +
    'blueviolet 8a2be2;brown a52a2a;burlywood deb887;cadetblue 5f9ea0;chartreuse 7fff00;' +
    'chocolate d2691e;coral ff7f50;cornflowerblue 6495ed;cornsilk fff8dc;crimson dc143c;' +
    'cyan 00ffff;darkblue 00008b;darkcyan 008b8b;darkgoldenrod b8860b;darkgray a9a9a9;' +
    'darkgreen 006400;darkgrey a9a9a9;darkkhaki bdb76b;darkmagenta 8b008b;' +
    'darkolivegreen 556b2f;darkorange ff8c00;darkorchid 9932cc;darkred 8b0000;' +
    'darksalmon e9967a;darkseagreen 8fbc8f;darkslateblue 483d8b;darkslategray 2f4f4f;' +
    'darkslategrey 2f4f4f;darkturquoise 00ced1;darkviolet 9400d3;deeppink ff1493;' +
    'deepskyblue 00bfff;dimgray 696969;dimgrey 696969;dodgerblue 1e90ff;firebrick b22222;' +
    'floralwhite fffaf0;forestgreen 228b22;fuchsia ff00ff;gainsboro dcdcdc;ghostwhite f8f8ff;' +
    'gold ffd700;goldenrod daa520;gray 808080;green 008000;greenyellow adff2f;grey 808080;' +
    'honeydew f0fff0;hotpink ff69b4;indianred cd5c5c;indigo 4b0082;ivory fffff0;khaki f0e68c;' +
    'lavender e6e6fa;lavenderblush fff0f5;lawngreen 7cfc00;lemonchiffon fffacd;' +
    'lightblue add8e6;lightcoral f08080;lightcyan e0ffff;lightgoldenrodyellow fafad2;' +
    'lightgray d3d3d3;lightgreen 90ee90;lightgrey d3d3d3;lightpink ffb6c1;lightsalmon ffa07a;' +
    'lightseagreen 20b2aa;lightskyblue 87cefa;lightslategray 778899;lightslategrey 778899;' +
    'lightsteelblue b0c4de;lightyellow ffffe0;lime 00ff00;limegreen 32cd32;linen faf0e6;' +
    'magenta ff00ff;maroon 800000;mediumaquamarine 66cdaa;mediumblue 0000cd;' +
    'mediumorchid ba55d3;mediumpurple 9370db;mediumseagreen 3cb371;mediumslateblue 7b68ee;' +
    'mediumspringgreen 00fa9a;mediumturquoise 48d1cc;mediumvioletred c71585;' +
    'midnightblue 191970;mintcream f5fffa;mistyrose ffe4e1;moccasin ffe4b5;navajowhite ffdead;' +
    'navy 000080;oldlace fdf5e6;olive 808000;olivedrab 6b8e23;orange ffa500;orangered ff4500;' +
    'orchid da70d6;palegoldenrod eee8aa;palegreen 98fb98;paleturquoise afeeee;' +
    'palevioletred db7093;papayawhip ffefd5;peachpuff ffdab9;peru cd853f;pink ffc0cb;' +
    'plum dda0dd;powderblue b0e0e6;purple 800080;rebeccapurple 663399;red ff0000;' +
    'rosybrown bc8f8f;royalblue 4169e1;saddlebrown 8b4513;salmon fa8072;sandybrown f4a460;' +
    'seagreen 2e8b57;seashell fff5ee;sienna a0522d;silver c0c0c0;skyblue 87ceeb;' +
    'slateblue 6a5acd;slategray 708090;slategrey 708090;snow fffafa;springgreen 00ff7f;' +
    'steelblue 4682b4;tan d2b48c;teal 008080;thistle d8bfd8;tomato ff6347;turquoise 40e0d0;' +
    'violet ee82ee;wheat f5deb3;white ffffff;whitesmoke f5f5f5;yellow ffff00;yellowgreen 9acd32'
  )
    .split(';')
    .map((pair): [string, string] => {
      const [name, hex] = pair.split(' ');
      return [name!, hex!];
    }),
);

/** Read a CSS colour, or null when `value` is not one of the notations below. */
export function readCssColor(value: string): ParsedColor | null {
  const text = value.trim().toLowerCase();
  if (text === 'transparent') return { hex: '000000', alpha: 0 };
  const named = NAMED_COLORS.get(text);
  if (named) return { hex: named.toUpperCase(), alpha: OPAQUE };

  const digits = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (digits) {
    const full = digits.length < 6 ? digits.replace(/./g, '$&$&') : digits;
    const alpha = full.length === 8 ? Number.parseInt(full.slice(6), 16) / 255 : 1;
    return { hex: full.slice(0, 6).toUpperCase(), alpha: Math.round(alpha * OPAQUE) };
  }

  const call = /^(rgb|hsl|hwb|oklch|oklab)a?\(([^()]*)\)$/.exec(text);
  if (!call) return null;
  // `rgb(1, 2, 3, 0.5)` and `rgb(1 2 3 / 50%)` alike.
  const parts = call[2]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  /** One component, where a percentage is of `whole`. */
  const number = (index: number, whole: number): number => {
    const match = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(%?)$/.exec(parts[index]!);
    if (parts[index] === 'none') return 0;
    return match ? (match[2] ? (Number(match[1]) / 100) * whole : Number(match[1])) : Number.NaN;
  };
  const degrees = (index: number): number => {
    const match = /^(.*\d)(deg|grad|rad|turn)$/.exec(parts[index]!);
    const perUnit = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };
    if (!match) return number(index, Number.NaN);
    return Number(match[1]) * perUnit[match[2] as keyof typeof perUnit];
  };

  const alpha = parts.length === 4 ? number(3, 1) : 1;
  let hex: string | null;
  switch (call[1]) {
    case 'rgb':
      hex = rgbHex([number(0, 255), number(1, 255), number(2, 255)]);
      break;
    case 'hsl':
      hex = rgbHex(hslToRgb(degrees(0), unit(number(1, 100) / 100), unit(number(2, 100) / 100)));
      break;
    case 'hwb': {
      const white = unit(number(1, 100) / 100);
      const black = unit(number(2, 100) / 100);
      const sum = Math.max(1, white + black);
      hex = rgbHex(
        hslToRgb(degrees(0), 1, 0.5).map(
          (channel) => channel * (1 - (white + black) / sum) + (255 * white) / sum,
        ),
      );
      break;
    }
    default: {
      const lightness = number(0, 1);
      const a = number(1, 0.4);
      const b = call[1] === 'oklab' ? number(2, 0.4) : degrees(2);
      const known = Number.isFinite(lightness + a + b);
      hex = !known
        ? null
        : (call[1] === 'oklab'
            ? oklchToHex(lightness, Math.hypot(a, b), (Math.atan2(b, a) * 180) / Math.PI)
            : oklchToHex(lightness, a, b)
          )
            .slice(1)
            .toUpperCase();
    }
  }
  return hex && Number.isFinite(alpha) ? { hex, alpha: Math.round(unit(alpha) * OPAQUE) } : null;
}

function unit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** Channels 0–255 as six hex digits, or null when one could not be read. */
function rgbHex(channels: readonly number[]): string | null {
  if (!channels.every(Number.isFinite)) return null;
  return channels
    .map((channel) =>
      Math.max(0, Math.min(255, Math.round(channel)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase();
}

/** Hue in degrees, saturation and lightness 0–1, as channels 0–255. */
function hslToRgb(hue: number, saturation: number, lightness: number): number[] {
  const reach = saturation * Math.min(lightness, 1 - lightness);
  return [0, 8, 4].map((offset) => {
    const k = (((offset + hue / 30) % 12) + 12) % 12;
    return 255 * (lightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  });
}
