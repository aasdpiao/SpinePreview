/**
 * Generates the built-in demo Spine 3.8 file set:
 *   demo/demo.png   (320x256, premultiplied alpha)
 *   demo/demo.atlas
 *   demo/demo.json
 *   js/demo-assets.js (same assets embedded for file:// usage)
 *
 * Usage: node tools/gen-demo.mjs
 */
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const W = 320;
const H = 256;

/* ------------------------------------------------------------------ */
/* tiny software rasterizer (straight alpha, 0..1)                     */
/* ------------------------------------------------------------------ */

const pixels = new Float32Array(W * H * 4);

function composite(x, y, r, g, b, a) {
  if (a <= 0) return;
  const i = (y * W + x) * 4;
  const da = pixels[i + 3];
  const oa = a + da * (1 - a);
  if (oa <= 0) return;
  pixels[i] = (r * a + pixels[i] * da * (1 - a)) / oa;
  pixels[i + 1] = (g * a + pixels[i + 1] * da * (1 - a)) / oa;
  pixels[i + 2] = (b * a + pixels[i + 2] * da * (1 - a)) / oa;
  pixels[i + 3] = oa;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

/** Draw a shape with 3x3 supersampling. colorFn returns [r,g,b,a] or null. */
function draw(bbox, colorFn) {
  const N = 3;
  const x0 = Math.max(0, Math.floor(bbox[0]));
  const y0 = Math.max(0, Math.floor(bbox[1]));
  const x1 = Math.min(W, Math.ceil(bbox[2]));
  const y1 = Math.min(H, Math.ceil(bbox[3]));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      let ar = 0, ag = 0, ab = 0, aa = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          const px = x + (sx + 0.5) / N;
          const py = y + (sy + 0.5) / N;
          const c = colorFn(px, py);
          if (!c) continue;
          const a = c[3];
          ar += c[0] * a;
          ag += c[1] * a;
          ab += c[2] * a;
          aa += a;
        }
      }
      if (aa <= 0) continue;
      const alpha = aa / (N * N);
      composite(x, y, ar / aa, ag / aa, ab / aa, alpha);
    }
  }
}

function ellipse(cx, cy, rx, ry, colorFn) {
  draw([cx - rx, cy - ry, cx + rx, cy + ry], (x, y) => {
    const dx = (x - cx) / rx;
    const dy = (y - cy) / ry;
    const d = dx * dx + dy * dy;
    if (d > 1) return null;
    return colorFn(x, y, d);
  });
}

function circle(cx, cy, r, color) {
  ellipse(cx, cy, r, r, () => color);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const wx = px - ax, wy = py - ay;
  const c1 = vx * wx + vy * wy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const t = c1 / c2;
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

function strokeCurve(pts, width, color) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x);
    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const pad = width;
  draw([minX - pad, minY - pad, maxX + pad, maxY + pad], (x, y) => {
    let d = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
      d = Math.min(d, distToSegment(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]));
    }
    const cov = clamp01(width / 2 + 0.5 - d);
    if (cov <= 0) return null;
    return [color[0], color[1], color[2], color[3] * cov];
  });
}

function quadPoints(ax, ay, bx, by, cx, cy, steps = 28) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push([
      mt * mt * ax + 2 * mt * t * bx + t * t * cx,
      mt * mt * ay + 2 * mt * t * by + t * t * cy,
    ]);
  }
  return pts;
}

/* ------------------------------------------------------------------ */
/* drawing                                                            */
/* ------------------------------------------------------------------ */

function bodyPalette(night) {
  return night
    ? { top: [0.72, 0.70, 1.0], bottom: [0.30, 0.28, 0.78], rim: [0.55, 0.52, 0.98], blush: [0.75, 0.55, 1.0] }
    : { top: [0.63, 0.95, 0.82], bottom: [0.18, 0.78, 0.62], rim: [0.42, 0.90, 0.74], blush: [1.0, 0.55, 0.63] };
}

function starPalette(night) {
  return night
    ? { top: [0.70, 0.95, 1.0], bottom: [0.20, 0.72, 0.98], glow: [0.45, 0.85, 1.0] }
    : { top: [1.0, 0.92, 0.55], bottom: [1.0, 0.64, 0.10], glow: [1.0, 0.82, 0.30] };
}

function drawBody(ox, oy, night) {
  const pal = bodyPalette(night);
  const cx = ox + 80;
  const cy = oy + 82;

  // soft shadow under the blob
  ellipse(cx, oy + 141, 50, 9, (x, y, d) => {
    const a = 0.22 * (1 - smoothstep(0.35, 1, d));
    return [0.06, 0.10, 0.12, a];
  });

  // main blob
  ellipse(cx, cy, 63, 58, (x, y, d) => {
    const t = clamp01((y - (cy - 58)) / 116);
    let r = lerp(pal.top[0], pal.bottom[0], t);
    let g = lerp(pal.top[1], pal.bottom[1], t);
    let b = lerp(pal.top[2], pal.bottom[2], t);
    // rim light on the lower-right
    const rim = smoothstep(0.72, 1.0, d) * 0.28;
    r = lerp(r, pal.rim[0], rim);
    g = lerp(g, pal.rim[1], rim);
    b = lerp(b, pal.rim[2], rim);
    // top-left sheen
    const hx = (x - (cx - 24)) / 34;
    const hy = (y - (cy - 30)) / 22;
    const sheen = Math.exp(-(hx * hx + hy * hy) * 2.2) * 0.32;
    r = lerp(r, 1, sheen);
    g = lerp(g, 1, sheen);
    b = lerp(b, 1, sheen);
    return [r, g, b, 1];
  });

  // blush
  ellipse(cx - 39, cy + 15, 10, 5.5, () => [pal.blush[0], pal.blush[1], pal.blush[2], 0.32]);
  ellipse(cx + 39, cy + 15, 10, 5.5, () => [pal.blush[0], pal.blush[1], pal.blush[2], 0.32]);

  // eyes
  const eyeColor = night ? [0.95, 0.90, 0.45, 1] : [0.13, 0.19, 0.28, 1];
  circle(cx - 22, cy - 2, 7.4, eyeColor);
  circle(cx + 22, cy - 2, 7.4, eyeColor);
  circle(cx - 19.5, cy - 4.8, 2.3, [1, 1, 1, 0.9]);
  circle(cx + 24.5, cy - 4.8, 2.3, [1, 1, 1, 0.9]);

  // smile
  strokeCurve(
    quadPoints(cx - 12, cy + 14, cx, cy + 23, cx + 12, cy + 14),
    3.0,
    night ? [0.95, 0.90, 0.45, 0.95] : [0.13, 0.19, 0.28, 0.9],
  );
}

function starPoints(cx, cy, outer, inner, rot = -Math.PI / 2) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = rot + (i * Math.PI) / 5;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return pts;
}

function pointInPolygon(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], yi = poly[i][1];
    const xj = poly[j][0], yj = poly[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function drawStar(ox, oy, night) {
  const pal = starPalette(night);
  const cx = ox + 32;
  const cy = oy + 32;

  // glow
  ellipse(cx, cy, 30, 30, (x, y, d) => {
    const a = 0.28 * (1 - smoothstep(0.15, 1, d));
    return [pal.glow[0], pal.glow[1], pal.glow[2], a];
  });

  const outer = 25;
  const inner = 11.5;
  const poly = starPoints(cx, cy, outer, inner);
  draw([cx - outer, cy - outer, cx + outer, cy + outer], (x, y) => {
    if (!pointInPolygon(x, y, poly)) return null;
    const t = clamp01((y - (cy - outer)) / (outer * 2));
    let r = lerp(pal.top[0], pal.bottom[0], t);
    let g = lerp(pal.top[1], pal.bottom[1], t);
    let b = lerp(pal.top[2], pal.bottom[2], t);
    // center highlight
    const d = Math.hypot(x - cx, y - cy) / outer;
    const hl = Math.exp(-d * d * 3.5) * 0.35;
    r = lerp(r, 1, hl);
    g = lerp(g, 1, hl);
    b = lerp(b, 1, hl);
    return [r, g, b, 1];
  });

  // sparkle
  circle(cx - 7, cy - 8, 2.2, [1, 1, 1, 0.85]);
}

/* ------------------------------------------------------------------ */
/* compose the atlas page                                             */
/* ------------------------------------------------------------------ */

drawBody(0, 0, false);      // body       @ (0,0)    160x160
drawBody(160, 0, true);     // body_night @ (160,0)  160x160
drawStar(0, 160, false);    // star       @ (0,160)  64x64
drawStar(64, 160, true);    // star_night @ (64,160) 64x64

/* ------------------------------------------------------------------ */
/* PNG encoding (RGBA8, premultiplied alpha)                          */
/* ------------------------------------------------------------------ */

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

const raw = Buffer.alloc((W * 4 + 1) * H);
let p = 0;
for (let y = 0; y < H; y++) {
  raw[p++] = 0; // filter: none
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const a = pixels[i + 3];
    // premultiply for the PNG (Spine default)
    raw[p++] = Math.round(clamp01(pixels[i]) * a * 255);
    raw[p++] = Math.round(clamp01(pixels[i + 1]) * a * 255);
    raw[p++] = Math.round(clamp01(pixels[i + 2]) * a * 255);
    raw[p++] = Math.round(clamp01(a) * 255);
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;   // bit depth
ihdr[9] = 6;   // color type RGBA
ihdr[10] = 0;  // compression
ihdr[11] = 0;  // filter
ihdr[12] = 0;  // interlace

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

/* ------------------------------------------------------------------ */
/* atlas + skeleton                                                   */
/* ------------------------------------------------------------------ */

const atlas = `demo.png
size: 320,256
format: RGBA8888
filter: Linear,Linear
repeat: none
body
  rotate: false
  xy: 0, 0
  size: 160, 160
  orig: 160, 160
  offset: 0, 0
  index: -1
body_night
  rotate: false
  xy: 160, 0
  size: 160, 160
  orig: 160, 160
  offset: 0, 0
  index: -1
star
  rotate: false
  xy: 0, 160
  size: 64, 64
  orig: 64, 64
  offset: 0, 0
  index: -1
star_night
  rotate: false
  xy: 64, 160
  size: 64, 64
  orig: 64, 64
  offset: 0, 0
  index: -1
`;

const skeleton = {
  skeleton: {
    hash: "spine-preview-demo",
    spine: "3.8.99",
    x: -120,
    y: -120,
    width: 240,
    height: 240,
  },
  bones: [
    { name: "root" },
    { name: "body", parent: "root" },
    { name: "starOrbit", parent: "body" },
    { name: "star", parent: "starOrbit", x: 74, y: 58 },
  ],
  slots: [
    { name: "body", bone: "body", attachment: "body" },
    { name: "star", bone: "star", attachment: "star" },
  ],
  // Spine 3.8 uses an array of { name, attachments } (3.7 used an object map).
  skins: [
    {
      name: "default",
      attachments: {
        body: { body: { path: "body", x: 0, y: 0, width: 160, height: 160 } },
        star: { star: { path: "star", x: 0, y: 0, width: 64, height: 64 } },
      },
    },
    {
      name: "night",
      attachments: {
        body: { body: { path: "body_night", x: 0, y: 0, width: 160, height: 160 } },
        star: { star: { path: "star_night", x: 0, y: 0, width: 64, height: 64 } },
      },
    },
  ],
  animations: {
    idle: {
      bones: {
        body: {
          scale: [
            { time: 0, x: 1, y: 1 },
            { time: 1, x: 1.035, y: 0.975 },
            { time: 2, x: 1, y: 1 },
          ],
        },
        starOrbit: {
          rotate: [
            { time: 0, angle: 0 },
            { time: 1, angle: 9 },
            { time: 2, angle: 0 },
          ],
        },
        star: {
          rotate: [
            { time: 0, angle: 0 },
            { time: 0.7, angle: -18 },
            { time: 1.4, angle: 10 },
            { time: 2, angle: 0 },
          ],
        },
      },
    },
    bounce: {
      bones: {
        body: {
          translate: [
            { time: 0, x: 0, y: 0 },
            { time: 0.35, x: 0, y: -34 },
            { time: 0.7, x: 0, y: 0 },
          ],
          scale: [
            { time: 0, x: 1, y: 1 },
            { time: 0.1, x: 0.95, y: 1.05 },
            { time: 0.35, x: 1.02, y: 0.98 },
            { time: 0.58, x: 0.96, y: 1.04 },
            { time: 0.7, x: 1, y: 1 },
          ],
        },
        starOrbit: {
          rotate: [
            { time: 0, angle: 0 },
            { time: 0.35, angle: -20 },
            { time: 0.7, angle: 0 },
          ],
        },
        star: {
          rotate: [
            { time: 0, angle: 0 },
            { time: 0.35, angle: 42 },
            { time: 0.7, angle: 0 },
          ],
        },
      },
    },
    spin: {
      bones: {
        starOrbit: {
          rotate: [
            { time: 0, angle: 0 },
            { time: 1.6, angle: 360 },
          ],
        },
        star: {
          rotate: [
            { time: 0, angle: 0 },
            { time: 1.6, angle: 360 },
          ],
        },
        body: {
          scale: [
            { time: 0, x: 1, y: 1 },
            { time: 0.8, x: 1.02, y: 0.98 },
            { time: 1.6, x: 1, y: 1 },
          ],
        },
      },
    },
  },
};

const jsonText = JSON.stringify(skeleton, null, 2);

/* ------------------------------------------------------------------ */
/* write files                                                        */
/* ------------------------------------------------------------------ */

mkdirSync(join(ROOT, "demo"), { recursive: true });
mkdirSync(join(ROOT, "js"), { recursive: true });
writeFileSync(join(ROOT, "demo", "demo.png"), png);
writeFileSync(join(ROOT, "demo", "demo.atlas"), atlas, "utf8");
writeFileSync(join(ROOT, "demo", "demo.json"), jsonText, "utf8");

const b64 = png.toString("base64");
const js = `/* generated by tools/gen-demo.mjs — do not edit by hand */
window.SPINE_DEMO = {
  json: ${JSON.stringify(jsonText)},
  atlas: ${JSON.stringify(atlas)},
  pngBase64: ${JSON.stringify(b64)}
};
`;
writeFileSync(join(ROOT, "js", "demo-assets.js"), js, "utf8");

console.log(`demo.png: ${png.length} bytes`);
console.log(`demo.atlas: ${atlas.length} bytes`);
console.log(`demo.json: ${jsonText.length} bytes`);
console.log(`demo-assets.js: ${js.length} bytes`);
