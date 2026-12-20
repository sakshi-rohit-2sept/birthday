/* =====================================================================
   DRONE SHOW
   ---------------------------------------------------------------------
   A night sky, a city skyline, and a few thousand little glowing drones
   that lift off, swirl into a turning globe, and then fly into the shape
   of the photo's face, with a name written in drones underneath and
   fireworks going off around it.

   Everything is drawn on one <canvas> with plain JavaScript. No libraries,
   no network, no uploads - the photo is read straight out of photo.js.

   The file is laid out in the same order as the show itself:
     0. maths helpers
     1. reading the photo (background removal, face finding, exposure)
     2. turning the photo into drones
     3. the name, written in a single-stroke drone font
     4. the layout + the globe
     5. the skyline
     6. fireworks
     7. firecracker sound
     8. the show clock and the drawing loop
     9. buttons, keyboard, saving, welcome screen
   ===================================================================== */

(function () {
'use strict';

/* =====================================================================
   0. SMALL MATHS HELPERS
   ===================================================================== */

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function lerp(a, b, k) { return a + (b - a) * k; }

/** classic smoothstep, already clamped to 0..1 */
function smoothstep(x) {
  x = clamp(x, 0, 1);
  return x * x * (3 - 2 * x);
}

/** smootherstep: x^3(x(6x-15)+10) - no sudden change in speed at either end */
function smootherstep(x) {
  x = clamp(x, 0, 1);
  return x * x * x * (x * (6 * x - 15) + 10);
}

function rand(a, b) { return a + Math.random() * (b - a); }
function randInt(a, b) { return Math.floor(rand(a, b + 1)); }
function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

/** the n-th percentile (0..1) of a list of numbers - sorts a copy */
function percentile(values, p) {
  if (!values.length) return 0;
  var a = Array.prototype.slice.call(values);
  a.sort(function (x, y) { return x - y; });
  var i = clamp(Math.round((a.length - 1) * p), 0, a.length - 1);
  return a[i];
}

/** brightness 0..1 of an RGB triple (the usual luma weights) */
function luma(r, g, b) { return (0.299 * r + 0.587 * g + 0.114 * b) / 255; }

/* A spatial hash: lets us ask "is there already a drone within d of here?"
   without comparing against every drone we have placed so far. */
function SpatialHash(cell) {
  this.cell = cell;
  this.map = new Map();
}
SpatialHash.prototype._key = function (i, j) { return i * 1000003 + j; };
SpatialHash.prototype.add = function (x, y) {
  var i = Math.floor(x / this.cell), j = Math.floor(y / this.cell);
  var k = this._key(i, j);
  var bucket = this.map.get(k);
  if (!bucket) { bucket = []; this.map.set(k, bucket); }
  bucket.push(x, y);
};
SpatialHash.prototype.has = function (x, y, d) {
  var d2 = d * d;
  var r = Math.ceil(d / this.cell);
  var ci = Math.floor(x / this.cell), cj = Math.floor(y / this.cell);
  for (var i = ci - r; i <= ci + r; i++) {
    for (var j = cj - r; j <= cj + r; j++) {
      var bucket = this.map.get(this._key(i, j));
      if (!bucket) continue;
      for (var n = 0; n < bucket.length; n += 2) {
        var dx = bucket[n] - x, dy = bucket[n + 1] - y;
        if (dx * dx + dy * dy < d2) return true;
      }
    }
  }
  return false;
};


/* =====================================================================
   1. READING THE PHOTO
   ---------------------------------------------------------------------
   All of this runs on a small 360px-wide copy of the picture, which is
   plenty for deciding where to put drones and keeps it fast.
   ===================================================================== */

var AN_W = 360;   // working width for the analysis

/** Draw (part of) an image into an offscreen canvas and hand back its pixels. */
function rasterise(img, sx, sy, sw, sh, outW) {
  var h = Math.max(1, Math.round(outW * sh / sw));
  var c = document.createElement('canvas');
  c.width = outW; c.height = h;
  var g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, sx, sy, sw, sh, 0, 0, outW, h);
  return g.getImageData(0, 0, outW, h);
}

/** k-means over RGB samples. Returns the surviving cluster centres. */
function kmeans(samples, k, iters) {
  var n = samples.length / 3;
  if (n === 0) return [];
  k = Math.min(k, n);
  var cx = new Float64Array(k * 3);
  // spread the starting centres evenly through the sample list
  for (var i = 0; i < k; i++) {
    var s = Math.floor(i * (n - 1) / Math.max(1, k - 1)) * 3;
    cx[i * 3] = samples[s]; cx[i * 3 + 1] = samples[s + 1]; cx[i * 3 + 2] = samples[s + 2];
  }
  var assign = new Int32Array(n);
  var sum = new Float64Array(k * 3), cnt = new Int32Array(k);
  for (var it = 0; it < iters; it++) {
    sum.fill(0); cnt.fill(0);
    for (var p = 0; p < n; p++) {
      var r = samples[p * 3], g = samples[p * 3 + 1], b = samples[p * 3 + 2];
      var best = 0, bd = Infinity;
      for (var c = 0; c < k; c++) {
        var dr = r - cx[c * 3], dg = g - cx[c * 3 + 1], db = b - cx[c * 3 + 2];
        var d = dr * dr + dg * dg + db * db;
        if (d < bd) { bd = d; best = c; }
      }
      assign[p] = best;
      sum[best * 3] += r; sum[best * 3 + 1] += g; sum[best * 3 + 2] += b;
      cnt[best]++;
    }
    for (var c2 = 0; c2 < k; c2++) {
      if (cnt[c2] > 0) {
        cx[c2 * 3] = sum[c2 * 3] / cnt[c2];
        cx[c2 * 3 + 1] = sum[c2 * 3 + 1] / cnt[c2];
        cx[c2 * 3 + 2] = sum[c2 * 3 + 2] / cnt[c2];
      }
    }
  }
  // drop clusters that hold less than 10% of the samples - they are noise
  var out = [];
  for (var c3 = 0; c3 < k; c3++) {
    if (cnt[c3] >= n * 0.10) out.push([cx[c3 * 3], cx[c3 * 3 + 1], cx[c3 * 3 + 2]]);
  }
  if (!out.length) out.push([cx[0], cx[1], cx[2]]);
  return out;
}

/**
 * Morphological "closing" of a 1/0 mask: grow it by r pixels, then shrink it
 * back by r. The net effect is that holes narrower than 2r are filled in,
 * while the outline stays where it was.
 */
function closeMask(mask, W, H, r) {
  function pass(src, grow) {
    var tmp = new Uint8Array(W * H), out = new Uint8Array(W * H);
    // horizontal
    for (var y = 0; y < H; y++) {
      for (var x = 0; x < W; x++) {
        var v = grow ? 0 : 1;
        for (var k = -r; k <= r; k++) {
          var xx = x + k; if (xx < 0 || xx >= W) { if (!grow) v = 0; continue; }
          var s = src[y * W + xx];
          if (grow) { if (s) { v = 1; break; } } else { if (!s) { v = 0; break; } }
        }
        tmp[y * W + x] = v;
      }
    }
    // vertical
    for (var x2 = 0; x2 < W; x2++) {
      for (var y2 = 0; y2 < H; y2++) {
        var v2 = grow ? 0 : 1;
        for (var k2 = -r; k2 <= r; k2++) {
          var yy = y2 + k2; if (yy < 0 || yy >= H) { if (!grow) v2 = 0; continue; }
          var s2 = tmp[yy * W + x2];
          if (grow) { if (s2) { v2 = 1; break; } } else { if (!s2) { v2 = 0; break; } }
        }
        out[y2 * W + x2] = v2;
      }
    }
    return out;
  }
  return pass(pass(mask, true), false);
}

/**
 * Fill every hole in a mask that is fully enclosed by it - a fold of dark
 * fabric or a shadow that happened to match the background's own colours,
 * say. Flood-fill the zeros in from the image's own four edges; whatever
 * zero that flood never reaches is walled in on every side by the body, so
 * it is safe to fill no matter how big it is. Unlike a fixed-radius closing,
 * this can never nibble at the real outline, because any pixel the flood
 * CAN reach from outside is left exactly as it was.
 */
function fillEnclosedHoles(mask, W, H) {
  var N = W * H;
  var reached = new Uint8Array(N);
  var stack = [];
  function seed(p) { if (!mask[p] && !reached[p]) { reached[p] = 1; stack.push(p); } }
  for (var x = 0; x < W; x++) { seed(x); seed((H - 1) * W + x); }
  for (var y = 0; y < H; y++) { seed(y * W); seed(y * W + W - 1); }
  while (stack.length) {
    var p = stack.pop();
    var py = (p / W) | 0, px = p - py * W;
    if (px > 0) step(p - 1, px - 1, py);
    if (px < W - 1) step(p + 1, px + 1, py);
    if (py > 0) step(p - W, px, py - 1);
    if (py < H - 1) step(p + W, px, py + 1);
  }
  function step(q) { if (!mask[q] && !reached[q]) { reached[q] = 1; stack.push(q); } }
  var out = new Uint8Array(N);
  for (var i = 0; i < N; i++) out[i] = (mask[i] || !reached[i]) ? 1 : 0;
  return out;
}

/** The YCbCr skin test - works for light and dark skin alike. */
function isSkinPixel(r, g, b) {
  var Y = 0.299 * r + 0.587 * g + 0.114 * b;
  var Cb = 128 - 0.1687 * r - 0.3313 * g + 0.5 * b;
  var Cr = 128 + 0.5 * r - 0.4187 * g - 0.0813 * b;
  return Y > 30 && Cr > 136 && Cr < 178 && Cb > 80 && Cb < 132 && r > b;
}

/**
 * Work out, for every pixel, how far it is from the background's colours.
 * The background's colours are learnt from the top rows and the outer
 * columns of the upper part of the photo (people usually touch the bottom).
 */
function backgroundDistance(px, W, H) {
  var samples = [];
  var yLimit = Math.floor(H * 0.62);
  for (var y = 0; y < 3 && y < H; y++) {
    for (var x = 0; x < W; x++) {
      var i = (y * W + x) * 4;
      samples.push(px[i], px[i + 1], px[i + 2]);
    }
  }
  for (var y2 = 0; y2 < yLimit; y2++) {
    for (var c = 0; c < 3; c++) {
      var i1 = (y2 * W + c) * 4;
      var i2 = (y2 * W + (W - 1 - c)) * 4;
      samples.push(px[i1], px[i1 + 1], px[i1 + 2]);
      samples.push(px[i2], px[i2 + 1], px[i2 + 2]);
    }
  }
  var clusters = kmeans(samples, 4, 10);

  var dist = new Float32Array(W * H);
  for (var p = 0; p < W * H; p++) {
    var i = p * 4, r = px[i], g = px[i + 1], b = px[i + 2];
    var best = Infinity;
    for (var c2 = 0; c2 < clusters.length; c2++) {
      var dr = r - clusters[c2][0], dg = g - clusters[c2][1], db = b - clusters[c2][2];
      var d = dr * dr + dg * dg + db * db;
      if (d < best) best = d;
    }
    dist[p] = Math.sqrt(best);
  }

  // how varied the background itself is - sets how forgiving we can be
  var sampleDist = [];
  for (var s = 0; s < samples.length; s += 3) {
    var best2 = Infinity;
    for (var c3 = 0; c3 < clusters.length; c3++) {
      var dr2 = samples[s] - clusters[c3][0];
      var dg2 = samples[s + 1] - clusters[c3][1];
      var db2 = samples[s + 2] - clusters[c3][2];
      var d2 = dr2 * dr2 + dg2 * dg2 + db2 * db2;
      if (d2 < best2) best2 = d2;
    }
    sampleDist.push(Math.sqrt(best2));
  }
  var spread = percentile(sampleDist, 0.85);
  return { dist: dist, tol: clamp(spread * 1.6 + 16, 24, 72) };
}

/**
 * Flood-fill the background in from all four borders, refusing to step
 * inside a "protected" oval so we never eat into the person's face.
 * Returns a subject mask (1 = person).
 */
function separateSubject(px, W, H, bg, oval) {
  var N = W * H;
  var isBg = new Uint8Array(N);
  var stack = [];

  function qualifies(p) {
    if (px[p * 4 + 3] < 128) return true;              // transparent = background
    return bg.dist[p] < bg.tol;
  }
  function protectedAt(x, y) {
    if (!oval) return false;
    var dx = (x - oval.cx) / oval.rx, dy = (y - oval.cy) / oval.ry;
    return dx * dx + dy * dy <= 1;
  }

  for (var x = 0; x < W; x++) {
    var top = x, bot = (H - 1) * W + x;
    if (qualifies(top) && !protectedAt(x, 0)) { isBg[top] = 1; stack.push(top); }
    if (qualifies(bot) && !protectedAt(x, H - 1)) { isBg[bot] = 1; stack.push(bot); }
  }
  for (var y = 0; y < H; y++) {
    var l = y * W, r = y * W + W - 1;
    if (qualifies(l) && !protectedAt(0, y)) { isBg[l] = 1; stack.push(l); }
    if (qualifies(r) && !protectedAt(W - 1, y)) { isBg[r] = 1; stack.push(r); }
  }

  while (stack.length) {
    var p = stack.pop();
    var py = (p / W) | 0, pxx = p - py * W;
    // four neighbours
    if (pxx > 0) step(p - 1, pxx - 1, py);
    if (pxx < W - 1) step(p + 1, pxx + 1, py);
    if (py > 0) step(p - W, pxx, py - 1);
    if (py < H - 1) step(p + W, pxx, py + 1);
  }
  function step(q, qx, qy) {
    if (isBg[q]) return;
    if (protectedAt(qx, qy)) return;
    if (!qualifies(q)) return;
    isBg[q] = 1; stack.push(q);
  }

  var subject = new Uint8Array(N);
  for (var i = 0; i < N; i++) subject[i] = (isBg[i] || px[i * 4 + 3] < 128) ? 0 : 1;
  return subject;
}

/** Keep only the biggest connected island in a mask. Returns {mask, area}. */
function largestPiece(mask, W, H) {
  var N = W * H;
  var seen = new Uint8Array(N);
  var best = null, bestSize = 0;
  var stack = [];
  for (var s = 0; s < N; s++) {
    if (!mask[s] || seen[s]) continue;
    var members = [];
    stack.length = 0; stack.push(s); seen[s] = 1;
    while (stack.length) {
      var p = stack.pop();
      members.push(p);
      var y = (p / W) | 0, x = p - y * W;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
      if (x < W - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (y > 0 && mask[p - W] && !seen[p - W]) { seen[p - W] = 1; stack.push(p - W); }
      if (y < H - 1 && mask[p + W] && !seen[p + W]) { seen[p + W] = 1; stack.push(p + W); }
    }
    if (members.length > bestSize) { bestSize = members.length; best = members; }
  }
  var out = new Uint8Array(N);
  if (best) for (var i = 0; i < best.length; i++) out[best[i]] = 1;
  return { mask: out, area: bestSize };
}

/**
 * Throw away little islands in a mask. These are the scraps of background
 * that survive inside the fallback oval - a bit of wall seen through hair,
 * say - and if we keep them they show up as stray drones floating beside
 * the portrait.
 */
function removeSmallPieces(mask, W, H, minArea) {
  var N = W * H;
  var out = new Uint8Array(N), seen = new Uint8Array(N), stack = [];
  for (var s = 0; s < N; s++) {
    if (!mask[s] || seen[s]) continue;
    var members = [];
    stack.length = 0; stack.push(s); seen[s] = 1;
    while (stack.length) {
      var p = stack.pop();
      members.push(p);
      var y = (p / W) | 0, x = p - y * W;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
      if (x < W - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (y > 0 && mask[p - W] && !seen[p - W]) { seen[p - W] = 1; stack.push(p - W); }
      if (y < H - 1 && mask[p + W] && !seen[p + W]) { seen[p + W] = 1; stack.push(p + W); }
    }
    if (members.length >= minArea) {
      for (var i = 0; i < members.length; i++) out[members[i]] = 1;
    }
  }
  return out;
}

/**
 * A soft head-and-shoulders oval around the face. This is what we use when
 * the photo's background simply cannot be told apart from the person - for
 * instance dark hair in front of a dark, busy wall. It still draws the real
 * hair and clothes, it just decides the outline itself.
 */
function fallbackSubject(W, H, face, bg, px) {
  var fcx = face.x + face.w / 2, fcy = face.y + face.h / 2;
  var fw = face.w, fh = face.h;

  // the head: a little bigger than the face, so the hair is inside it
  var head = { cx: fcx, cy: fcy - fh * 0.06, rx: fw * 0.95, ry: fh * 0.98 };
  // the shoulders: a wide, shallow oval hanging below the chin
  var sh = { cx: fcx, cy: fcy + fh * 1.50, rx: fw * 1.90, ry: fh * 1.40 };

  // How far inside the two ovals a point is: 1 well inside, 0 outside.
  // Used both as the shape and as a soft fade at its edge.
  function inside(x, y) {
    var a = (x - head.cx) / head.rx, b = (y - head.cy) / head.ry;
    var c = (x - sh.cx) / sh.rx, d = (y - sh.cy) / sh.ry;
    var best = Math.min(Math.sqrt(a * a + b * b), Math.sqrt(c * c + d * d));
    return 1 - best;              // >0 inside, 0 on the boundary
  }

  /* Keep dark face and hair pixels inside the head. Below the head, use
     the stricter background check so the shoulder oval stays soft. */
  var strict = bg.tol * 0.55;
  var mask = new Uint8Array(W * H);
  for (var y2 = 0; y2 < H; y2++) {
    for (var x2 = 0; x2 < W; x2++) {
      var p = y2 * W + x2;
      var depth = inside(x2, y2);
      if (depth <= 0) continue;
      var hdx = (x2 - head.cx) / head.rx, hdy = (y2 - head.cy) / head.ry;
      var headInterior = hdx * hdx + hdy * hdy < 0.61;
      /* Only BRIGHT background is carved away - a wall, a window, a lit
         wall hanging. Dark pixels are kept whatever their colour, because
         dark hair against a dark room is indistinguishable from the room by
         colour alone, and carving it loses the whole head of hair. What is
         genuinely black never lights a drone anyway: the brightness floor
         when the drones are placed takes care of it. */
      var i2 = p * 4;
      var bright = (px[i2] * 0.299 + px[i2 + 1] * 0.587 + px[i2 + 2] * 0.114) / 255;
      if (!headInterior && bg.dist[p] < strict && bright > 0.33) continue;
      mask[p] = 1;
    }
  }
  // Dark fabric folds or a patterned top can accidentally match one of
  // the background's own colours, punching tiny holes in the body. A
  // morphological closing (grow then shrink) seals any gap narrower than
  // a couple of pixels without moving the real outline.
  /* Only fill what is genuinely walled in. A radius-based closing was
     tempting here, but it rounds the shape into blocky steps that read as
     rectangular bites out of the portrait - far worse than the holes it
     fixes. Shading that the halftone can show as dim dots is not a hole. */
  var closed = fillEnclosedHoles(mask, W, H);
  return { mask: removeSmallPieces(closed, W, H, W * H * 0.014), inside: inside };
}

/**
 * Find the face inside the subject: skin blobs, scored, best one wins.
 * Returns {x, y, w, h} - the face box - or null.
 */
function findFace(px, W, H, subject) {
  var N = W * H;

  // is the photo essentially colourless? (then the skin test is useless)
  var chromaSum = 0;
  for (var p0 = 0; p0 < N; p0++) {
    var i0 = p0 * 4;
    var mx = Math.max(px[i0], px[i0 + 1], px[i0 + 2]);
    var mn = Math.min(px[i0], px[i0 + 1], px[i0 + 2]);
    chromaSum += mx - mn;
  }
  var greyish = (chromaSum / N) < 16;

  // the top of the subject - used later to prefer blobs near the head
  var subTop = H, subBottom = 0, subCount = 0;
  for (var p1 = 0; p1 < N; p1++) {
    if (!subject[p1]) continue;
    subCount++;
    var y1 = (p1 / W) | 0;
    if (y1 < subTop) subTop = y1;
    if (y1 > subBottom) subBottom = y1;
  }
  if (!subCount) return null;
  var subH = Math.max(1, subBottom - subTop);

  var cand = new Uint8Array(N);
  if (!greyish) {
    // skin pixels, then only the brighter ones (this drops brown hair)
    var skinL = [];
    for (var p2 = 0; p2 < N; p2++) {
      if (!subject[p2]) continue;
      var i2 = p2 * 4;
      if (isSkinPixel(px[i2], px[i2 + 1], px[i2 + 2])) {
        cand[p2] = 1;
        skinL.push(luma(px[i2], px[i2 + 1], px[i2 + 2]));
      }
    }
    var cut = percentile(skinL, 0.90) * 0.55;
    for (var p3 = 0; p3 < N; p3++) {
      if (!cand[p3]) continue;
      var i3 = p3 * 4;
      if (luma(px[i3], px[i3 + 1], px[i3 + 2]) <= cut) cand[p3] = 0;
    }
  } else {
    // black-and-white photo: use the bright pixels of the upper part instead
    var upper = subTop + subH * 0.70;
    var ls = [];
    for (var p4 = 0; p4 < N; p4++) {
      if (!subject[p4]) continue;
      if (((p4 / W) | 0) > upper) continue;
      var i4 = p4 * 4;
      ls.push(luma(px[i4], px[i4 + 1], px[i4 + 2]));
    }
    var cut2 = percentile(ls, 0.62);
    for (var p5 = 0; p5 < N; p5++) {
      if (!subject[p5]) continue;
      if (((p5 / W) | 0) > upper) continue;
      var i5 = p5 * 4;
      if (luma(px[i5], px[i5 + 1], px[i5 + 2]) > cut2) cand[p5] = 1;
    }
  }

  /* Close the small holes first. Eyes, brows, a bindi and nostrils are all
     NOT skin, and they cut the face into separate pieces - so without this
     the "best blob" can end up being just a cheek. */
  cand = closeMask(cand, W, H, Math.max(2, Math.round(W / 90)));

  // connected blobs of the candidate mask
  var minSize = Math.max(30, N * 0.0004);
  var seen = new Uint8Array(N);
  var stack = [];
  var bestScore = 0, bestBlob = null;
  for (var s = 0; s < N; s++) {
    if (!cand[s] || seen[s]) continue;
    var members = [];
    stack.length = 0; stack.push(s); seen[s] = 1;
    var minX = W, maxX = 0, minY = H, maxY = 0;
    while (stack.length) {
      var p = stack.pop();
      members.push(p);
      var y = (p / W) | 0, x = p - y * W;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x > 0 && cand[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
      if (x < W - 1 && cand[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
      if (y > 0 && cand[p - W] && !seen[p - W]) { seen[p - W] = 1; stack.push(p - W); }
      if (y < H - 1 && cand[p + W] && !seen[p + W]) { seen[p + W] = 1; stack.push(p + W); }
    }
    if (members.length < minSize) continue;

    var bw = maxX - minX + 1, bh = maxY - minY + 1;
    var aspect = bh / bw;
    var fill = members.length / (bw * bh);
    var shape = (aspect >= 0.7 && aspect <= 3 ? 1 : 0.35) *
                (fill > 0.4 ? 1 : (fill > 0.25 ? 0.6 : 0.3));
    var blobCx = (minX + maxX) / 2;
    var centrality = 1 - 0.75 * Math.abs(blobCx - W / 2) / (W / 2);
    var topCloseness = clamp(1 - (minY - subTop) / subH, 0.05, 1);

    /* Work the face box out now, from the TOP 45% of the blob's rows -
       before the blob widens out into a neck, shoulders or a hand resting
       on the chin. A portrait's skin is usually ONE big blob running from
       the forehead right down into the clothes, so the box, not the blob,
       is what we judge for size and for touching the edge. */
    var box = faceBoxFromBlob(members, minY, maxY, W, H);
    if (!box) continue;
    if (box.w < W * 0.06) continue;          // far too small to be a face

    var boxTouchesEdge = (box.x <= 0 || box.y <= 0 || box.x + box.w >= W - 1);
    var tooBig = (box.w * box.h) > N * 0.25 || box.w > W * 0.60;

    var score = Math.sqrt(members.length) * shape * centrality * topCloseness;
    if (boxTouchesEdge) score *= 0.12;
    if (tooBig) score *= 0.1;

    if (score > bestScore) { bestScore = score; bestBlob = box; }
  }
  return bestBlob;
}

/**
 * In a histogram, find the stretch around its tallest bar where the bars
 * stay above `frac` of the peak. That is the "main body" of the thing,
 * with stray outliers on either side ignored.
 */
function runAroundPeak(counts, n, frac) {
  var peak = 0, at = -1;
  for (var i = 0; i < n; i++) if (counts[i] > peak) { peak = counts[i]; at = i; }
  if (at < 0 || peak === 0) return null;
  var cut = peak * frac;
  var lo = at, hi = at;
  while (lo > 0 && counts[lo - 1] >= cut) lo--;
  while (hi < n - 1 && counts[hi + 1] >= cut) hi++;
  return { lo: lo, hi: hi };
}

/** The face box implied by the top 45% of a skin blob's rows. */
function faceBoxFromBlob(members, minY, maxY, W, H) {
  var blobH = maxY - minY + 1;
  var topCut = minY + Math.max(1, Math.round(blobH * 0.45));

  // mark which pixels of the blob sit in the rows we are allowed to look at
  var band = new Uint8Array(W * H);
  for (var m = 0; m < members.length; m++) {
    var pp = members[m];
    if (((pp / W) | 0) < topCut) band[pp] = 1;
  }

  /* Width from a COLUMN histogram, not from how far apart the leftmost and
     rightmost pixels of each row are. Columns that only catch a stray patch
     of skin-coloured wall score low and drop out, so the box stays on the
     face instead of being dragged sideways.

     We do it two or three times over: a portrait's skin often runs from the
     forehead all the way down into the clothes, and the chest is wider than
     the face, so once we have a rough width we narrow the band to about one
     face height and measure again. */
  var rowCut = topCut, faceW = 0, faceCx = W / 2, cols = null;
  for (var pass = 0; pass < 3; pass++) {
    var colCount = new Int32Array(W);
    for (var y = Math.max(0, minY); y < Math.min(H, rowCut); y++) {
      for (var x = 0; x < W; x++) if (band[y * W + x]) colCount[x]++;
    }
    cols = runAroundPeak(colCount, W, 0.25);
    if (!cols) return null;
    faceW = Math.max(6, cols.hi - cols.lo + 1);
    faceCx = (cols.lo + cols.hi) / 2;
    var next = minY + Math.max(8, Math.round(faceW * 1.45));
    if (next >= rowCut) break;        // already tight enough
    rowCut = Math.max(minY + 8, Math.min(topCut, next));
  }

  // the top of the head, measured only inside those columns
  var rowCount = new Int32Array(H);
  for (var y2 = Math.max(0, minY); y2 < Math.min(H, rowCut); y2++) {
    for (var x2 = cols.lo; x2 <= cols.hi; x2++) if (band[y2 * W + x2]) rowCount[y2]++;
  }
  var rows = runAroundPeak(rowCount, H, 0.25);
  var faceTop = (rows ? rows.lo : minY) - faceW * 0.08;

  return { x: faceCx - faceW / 2, y: faceTop, w: faceW, h: faceW * 1.32 };
}

/** Does this face box sit where a portrait's face could actually be? */
function plausibleFace(f, W, H) {
  var cx = (f.x + f.w / 2) / W, top = f.y / H, w = f.w / W;
  return cx > 0.20 && cx < 0.80 && top > -0.05 && top < 0.55 && w > 0.10 && w < 0.58;
}

/**
 * Build a fast "average brightness in a square window" lookup, using an
 * integral image, so asking for a window costs the same whatever its size.
 */
function makeLocalAvg(L, W, H) {
  var integ = new Float64Array((W + 1) * (H + 1));
  for (var y = 0; y < H; y++) {
    var rowSum = 0;
    for (var x = 0; x < W; x++) {
      rowSum += L[y * W + x];
      integ[(y + 1) * (W + 1) + (x + 1)] = integ[y * (W + 1) + (x + 1)] + rowSum;
    }
  }
  return function (cx, cy, half) {
    var x0 = clamp(cx - half, 0, W - 1) | 0, x1 = clamp(cx + half, 0, W - 1) | 0;
    var y0 = clamp(cy - half, 0, H - 1) | 0, y1 = clamp(cy + half, 0, H - 1) | 0;
    var area = (x1 - x0 + 1) * (y1 - y0 + 1);
    var s = integ[(y1 + 1) * (W + 1) + (x1 + 1)]
          - integ[y0 * (W + 1) + (x1 + 1)]
          - integ[(y1 + 1) * (W + 1) + x0]
          + integ[y0 * (W + 1) + x0];
    return s / area;
  };
}

/** The whole photo pipeline. Returns everything the drone builder needs. */
function analysePhoto(img) {
  var sx = 0, sy = 0, sw = img.naturalWidth || img.width, sh = img.naturalHeight || img.height;

  var pass = buildPass(img, sx, sy, sw, sh);

  // (c) Small person? Crop in around the face and look again, once.
  if (pass.face && !pass.fallback) {
    var fh = pass.face.h / pass.H, fw = pass.face.w / pass.W;
    if (fh < 0.24 && fw < 0.26) {
      var k = sw / pass.W;  // analysis px -> original px
      var cw = pass.face.w * 3.6 * k;
      var ch = pass.face.h * 3.3 * k;
      var cx = (pass.face.x + pass.face.w / 2) * k - cw / 2;
      var cy = (pass.face.y - pass.face.h * 0.75) * k;
      cx = clamp(cx, 0, Math.max(0, sw - 1));
      cy = clamp(cy, 0, Math.max(0, sh - 1));
      cw = Math.min(cw, sw - cx);
      ch = Math.min(ch, sh - cy);
      if (cw > 20 && ch > 20) {
        var cropped = buildPass(img, sx + cx, sy + cy, cw, ch);
        if (cropped.face) pass = cropped;
      }
    }
  }
  return finishPass(pass);
}

/** One pass of background removal + face finding over a region of the photo. */
function buildPass(img, sx, sy, sw, sh) {
  var data = rasterise(img, sx, sy, sw, sh, AN_W);
  var W = data.width, H = data.height, px = data.data;

  var bg = backgroundDistance(px, W, H);

  // first pass: protect a generic oval where a head usually is
  var firstOval = { cx: W * 0.50, cy: H * 0.42, rx: W * 0.13, ry: H * 0.18 };
  var subject = separateSubject(px, W, H, bg, firstOval);
  var piece = largestPiece(subject, W, H);
  var frac = piece.area / (W * H);
  var ok = (frac >= 0.05 && frac <= 0.92);
  if (ok) subject = piece.mask;

  // Look for the face in whatever we trust: the cut-out if it worked,
  // otherwise the whole picture.
  var face = ok ? findFace(px, W, H, subject) : null;

  /* A cut-out barely bigger than the face itself means the flood fill ate
     the hair and the body - which happens with dark hair against a dark,
     busy background. Treat that as "can't separate" too. */
  if (ok && (!face || piece.area < face.w * face.h * 2.2)) ok = false;

  /* The cut-out was not trustworthy, so neither was the face we found in
     it. Look again - this time over everything that does not simply match
     the background's own colours, judged pixel by pixel with a strict
     tolerance. That keeps dark hair but drops a skin-coloured wall. */
  if (!ok) {
    var notBg = new Uint8Array(W * H);
    var strictFind = bg.tol * 0.55;
    for (var q = 0; q < W * H; q++) notBg[q] = bg.dist[q] >= strictFind ? 1 : 0;
    face = findFace(px, W, H, notBg) || face;
  }

  /* Last line of defence. Nobody frames a portrait with the face off in a
     corner or down by their feet, so a box that lands there means the
     search was fooled - by a bright wall, say. Rather than build the show
     around a wall, fall back to a plain, centred head-and-shoulders. */
  if (!face || !plausibleFace(face, W, H)) {
    var fw = W * 0.34;
    face = { x: W * 0.5 - fw / 2, y: H * 0.14, w: fw, h: fw * 1.32 };
    ok = false;
  }

  var softness = null;
  if (ok) {
    // final pass: redo the cut-out, this time protecting the real face
    var faceOval = {
      cx: face.x + face.w / 2, cy: face.y + face.h / 2,
      rx: face.w / 2 * 1.06 * 1.2, ry: face.h / 2 * 1.06 * 1.2
    };
    var piece2 = largestPiece(separateSubject(px, W, H, bg, faceOval), W, H);
    var frac2 = piece2.area / (W * H);
    if (frac2 >= 0.05 && frac2 <= 0.92 && piece2.area >= piece.area) subject = piece2.mask;
  } else {
    var fb = fallbackSubject(W, H, face, bg, px);
    subject = fb.mask;
    softness = fb.inside;
  }

  /* Which pixels count as background when we draw the outline. With a real
     cut-out that is simply "not the person"; with the fallback oval it is
     only what matches the background's colours, so the made-up oval edge
     never gets drawn as a hard silhouette. */
  var bgMask = new Uint8Array(W * H);
  var strict = bg.tol * 0.55;
  for (var i = 0; i < W * H; i++) {
    bgMask[i] = ok ? (subject[i] ? 0 : 1) : (bg.dist[i] < strict ? 1 : 0);
  }

  return {
    px: px, W: W, H: H, subject: subject, bgMask: bgMask,
    face: face, fallback: !ok, softness: softness
  };
}

/** Exposure correction, skin map and bust shape - the last steps of reading. */
function finishPass(pass) {
  var px = pass.px, W = pass.W, H = pass.H, subject = pass.subject, face = pass.face;
  var N = W * H;

  var faceOval = {
    cx: face.x + face.w / 2, cy: face.y + face.h / 2,
    rx: face.w / 2 * 1.06, ry: face.h / 2 * 1.06
  };
  function inFaceOval(x, y) {
    var dx = (x - faceOval.cx) / faceOval.rx, dy = (y - faceOval.cy) / faceOval.ry;
    return dx * dx + dy * dy <= 1;
  }

  /* (d) Exposure: stretch the subject's brightness, then bend it with a
     gamma so the face lands at a comfortable 0.66. Scaling R, G and B by
     the same factor keeps the colours - only the brightness moves. */
  var subjL = [], faceL = [];
  for (var p = 0; p < N; p++) {
    if (!subject[p]) continue;
    var i = p * 4;
    var L = luma(px[i], px[i + 1], px[i + 2]);
    subjL.push(L);
    var y = (p / W) | 0, x = p - y * W;
    if (inFaceOval(x, y)) faceL.push(L);
  }
  var lo = percentile(subjL, 0.02), hi = percentile(subjL, 0.985);
  if (hi - lo < 0.04) { lo = 0; hi = 1; }

  var faceMid = clamp((percentile(faceL.length ? faceL : subjL, 0.60) - lo) / (hi - lo), 0.02, 0.98);
  var gamma = Math.log(0.66) / Math.log(faceMid);
  gamma = clamp(gamma, 0.35, 3.2);

  var outR = new Float32Array(N), outG = new Float32Array(N), outB = new Float32Array(N);
  var outL = new Float32Array(N);
  for (var p2 = 0; p2 < N; p2++) {
    var i2 = p2 * 4;
    var r = px[i2], g = px[i2 + 1], b = px[i2 + 2];
    var oldL = luma(r, g, b);
    if (subject[p2]) {
      var stretched = clamp((oldL - lo) / (hi - lo), 0, 1);
      var newL = Math.pow(stretched, gamma);
      var k = oldL > 0.004 ? newL / oldL : newL / 0.004;
      outR[p2] = clamp(r * k, 0, 255);
      outG[p2] = clamp(g * k, 0, 255);
      outB[p2] = clamp(b * k, 0, 255);
      outL[p2] = newL;
    } else {
      outR[p2] = r; outG[p2] = g; outB[p2] = b; outL[p2] = oldL;
    }
  }

  /* Even out the light across the face.
     ------------------------------------------------------------------
     A face lit hard from one side is half bright and half deep shadow.
     The exposure step above moves the WHOLE picture at once, so it can't
     help: the shadow stays below every "this is dark" threshold, and the
     whole shaded cheek turns into one enormous gap that swallows the eye,
     the brow and the corner of the mouth with it.

     So: work out how brightly each part of the face is lit by taking a
     deliberately coarse local average - a window about a third of a face
     wide, far too big to notice an eye or a lip - and divide it out. The
     slow swing from lit side to shadow side flattens, while everything
     SMALLER than that window (eyes, brows, nostrils, the line of a smile)
     keeps exactly the contrast it had. The gaps then land on features
     instead of on the lighting. R, G and B all move by the same factor,
     so skin tone is untouched. */
  var bigHalf = Math.max(6, Math.round(face.w * 0.30));
  var litAt = makeLocalAvg(outL, W, H);

  // how brightly the face is lit on the whole: what we flatten towards
  var litSamples = [];
  for (var ly = Math.max(0, Math.floor(faceOval.cy - faceOval.ry));
       ly <= Math.min(H - 1, faceOval.cy + faceOval.ry); ly += 2) {
    for (var lx = Math.max(0, Math.floor(faceOval.cx - faceOval.rx));
         lx <= Math.min(W - 1, faceOval.cx + faceOval.rx); lx += 2) {
      if (inFaceOval(lx, ly)) litSamples.push(litAt(lx, ly, bigHalf));
    }
  }
  var litTarget = percentile(litSamples, 0.55);

  if (litTarget > 0.02) {
    // a bit wider than the face oval, fading out at its edge so there is
    // no visible seam where the correction stops
    var frx = faceOval.rx * 1.45, fry = faceOval.ry * 1.45;
    var fx0 = Math.max(0, Math.floor(faceOval.cx - frx));
    var fx1 = Math.min(W - 1, Math.ceil(faceOval.cx + frx));
    var fy0 = Math.max(0, Math.floor(faceOval.cy - fry));
    var fy1 = Math.min(H - 1, Math.ceil(faceOval.cy + fry));

    for (var fy = fy0; fy <= fy1; fy++) {
      for (var fx = fx0; fx <= fx1; fx++) {
        var ddx = (fx - faceOval.cx) / frx, ddy = (fy - faceOval.cy) / fry;
        var dd = Math.sqrt(ddx * ddx + ddy * ddy);
        if (dd >= 1) continue;
        var fp = fy * W + fx;
        if (!subject[fp]) continue;
        var feather = smoothstep((1 - dd) / 0.30);
        var gain = clamp(litTarget / Math.max(0.03, litAt(fx, fy, bigHalf)), 0.72, 2.6);
        gain = 1 + (gain - 1) * feather;
        if (gain === 1) continue;
        outR[fp] = clamp(outR[fp] * gain, 0, 255);
        outG[fp] = clamp(outG[fp] * gain, 0, 255);
        outB[fp] = clamp(outB[fp] * gain, 0, 255);
        outL[fp] = clamp(outL[fp] * gain, 0, 1);
      }
    }
  }

  /* (e) Skin map: close to the face's own average colour, and not too dark. */
  var fr = 0, fg = 0, fb = 0, fl = 0, fn = 0;
  for (var y2 = Math.floor(faceOval.cy - faceOval.ry * 0.5); y2 <= faceOval.cy + faceOval.ry * 0.5; y2++) {
    if (y2 < 0 || y2 >= H) continue;
    for (var x2 = Math.floor(faceOval.cx - faceOval.rx * 0.5); x2 <= faceOval.cx + faceOval.rx * 0.5; x2++) {
      if (x2 < 0 || x2 >= W) continue;
      var q = y2 * W + x2;
      fr += outR[q]; fg += outG[q]; fb += outB[q]; fl += outL[q]; fn++;
    }
  }
  if (!fn) { fn = 1; fr = 190; fg = 150; fb = 130; fl = 0.6; }
  fr /= fn; fg /= fn; fb /= fn; fl /= fn;
  var FACE_L = Math.max(0.3, fl);

  var skin = new Uint8Array(N);
  var skinR = 0, skinG = 0, skinB = 0, skinN = 0;
  /* Skin lives on the face, the neck and sometimes a hand - never down on
     the chest. Without this limit a pink or beige top counts as skin and
     gets the flat skin grid, instead of being drawn as clothing lines. */
  var skinFloor = face.y + face.h * 2.1;
  for (var p3 = 0; p3 < N; p3++) {
    if (!subject[p3]) continue;
    if (((p3 / W) | 0) > skinFloor) continue;
    var dr = outR[p3] - fr, dg = outG[p3] - fg, db = outB[p3] - fb;
    if (Math.sqrt(dr * dr + dg * dg + db * db) < 62 && outL[p3] > 0.6 * fl) {
      skin[p3] = 1;
      skinR += outR[p3]; skinG += outG[p3]; skinB += outB[p3]; skinN++;
    }
  }
  if (!skinN) { skinN = 1; skinR = fr; skinG = fg; skinB = fb; }

  /* (f) Bust shape: round off the photo's straight bottom edge so the
     drones end in shoulders instead of a ruler-straight line. */
  var bust = new Uint8Array(N);
  var halfW = W / 2;
  for (var p4 = 0; p4 < N; p4++) {
    if (!subject[p4]) continue;
    var yy = (p4 / W) | 0, xx = p4 - yy * W;
    var dx = (xx - faceOval.cx) / halfW;
    if (yy < H * 0.985 - H * 0.06 * dx * dx) bust[p4] = 1;
  }

  // A blurred brightness copy + its gradient: used to draw hair as lines.
  var blur = new Float32Array(N);
  for (var y4 = 0; y4 < H; y4++) {
    for (var x4 = 0; x4 < W; x4++) {
      var sum = 0, cn = 0;
      for (var dy = -1; dy <= 1; dy++) {
        var yy2 = y4 + dy; if (yy2 < 0 || yy2 >= H) continue;
        for (var dx2 = -1; dx2 <= 1; dx2++) {
          var xx2 = x4 + dx2; if (xx2 < 0 || xx2 >= W) continue;
          sum += outL[yy2 * W + xx2]; cn++;
        }
      }
      blur[y4 * W + x4] = sum / cn;
    }
  }
  var grad = new Float32Array(N);
  var gradX = new Float32Array(N), gradY = new Float32Array(N);
  for (var y5 = 1; y5 < H - 1; y5++) {
    for (var x5 = 1; x5 < W - 1; x5++) {
      var q2 = y5 * W + x5;
      var gx = blur[q2 + 1] - blur[q2 - 1];
      var gy = blur[q2 + W] - blur[q2 - W];
      grad[q2] = Math.sqrt(gx * gx + gy * gy);
      gradX[q2] = gx; gradY[q2] = gy;
    }
  }

  // Local brightness averages, rebuilt now that the face has been evened out.
  var localAvg = makeLocalAvg(outL, W, H);

  return {
    W: W, H: H,
    R: outR, G: outG, B: outB, L: outL,
    subject: subject, bgMask: pass.bgMask, softness: pass.softness,
    bust: bust, skin: skin, grad: grad, gradX: gradX, gradY: gradY,
    face: face, faceOval: faceOval, inFaceOval: inFaceOval,
    FACE_L: FACE_L,
    skinAvg: [skinR / skinN, skinG / skinN, skinB / skinN],
    localAvg: localAvg
  };
}


/* =====================================================================
   2. TURNING THE PHOTO INTO DRONES
   ===================================================================== */

/**
 * The colour of one drone, taken straight from the photo.
 *
 * Thousands of dots at this density work like a halftone print: it is the
 * dots TOGETHER that have to look like the picture, so each one stays close
 * to the real colour. We lift the mid-tones a little and add a touch of
 * saturation, and that is all. Dark stays dark on purpose - the eyes, the
 * brows, the parting of the hair and the line of the mouth are all drawn by
 * dots going dark and dropping out, not by any rule about where a face is.
 */
var RAMP = [
  [0.00,  58,  38,  38],   // deep mauve - the last light before a dot drops out
  [0.25, 140,  80,  76],
  [0.50, 216, 132, 124],   // salmon
  [0.75, 250, 190, 180],
  [1.00, 255, 242, 236]    // cream white
];

/** Read a colour off the rose ramp at 0..1. */
function rampColour(t) {
  t = clamp(t, 0, 1);
  for (var i = 1; i < RAMP.length; i++) {
    if (t <= RAMP[i][0]) {
      var a = RAMP[i - 1], b = RAMP[i];
      var k = (t - a[0]) / (b[0] - a[0]);
      return [lerp(a[1], b[1], k), lerp(a[2], b[2], k), lerp(a[3], b[3], k)];
    }
  }
  var last = RAMP[RAMP.length - 1];
  return [last[1], last[2], last[3]];
}

/**
 * The colour of one drone.
 *
 * Not the photo's own colour: how BRIGHT the photo is there, read off a
 * single warm ramp that runs from a deep mauve through salmon to cream.
 * That is what holds the picture together as one piece of light instead of
 * a photograph chopped into dots - skin, hair and cloth all in the same
 * family, with only the depth of each dot telling them apart. A little of
 * the photo's own hue is mixed back at the end so the lips still read red.
 *
 * `lift` is for everything that is not skin. Real hair and cloth sit so far
 * down the ramp that they would come out nearly black; lifting them into
 * its upper half is what makes hair read as pale rose strands.
 */
function droneColour(r, g, b, lift, refL) {
  /* Stretch the range across the whole ramp, measured against the level of
     whatever part of the picture this is: the face's own level for skin,
     the hair's own level for hair. Judging near-black hair by the face's
     brightness is what flattens it - every strand lands at the bottom of
     the ramp and the whole head comes out one dead tone. Against its own
     level, a lit strand and the shadow beside it sit a long way apart. */
  var lo = refL * 0.50, hi = refL * 1.25;
  var t = clamp((luma(r, g, b) - lo) / (hi - lo), 0, 1);

  /* Hair and cloth then ride in the ramp's bright half. In the reference
     they are pale rose, and what marks them out as hair rather than skin is
     that so many of their dots are missing, not that they are darker. */
  if (lift) t = 0.38 + t * 0.60;

  var c = rampColour(t);

  var m = (r + g + b) / 3 || 1;
  var mix = 0.22;
  return [
    clamp(lerp(c[0], c[0] * (r / m), mix), 0, 255),
    clamp(lerp(c[1], c[1] * (g / m), mix), 0, 255),
    clamp(lerp(c[2], c[2] * (b / m), mix), 0, 255)
  ];
}


/**
 * The two fill colours a drone is drawn with, worked out once when it is
 * built rather than on every frame - at this many drones, assembling colour
 * strings sixty times a second would cost more than the drawing does.
 *
 * The bright core is scaled by how bright the drone itself is: a dim strand
 * of hair must not end up with a white dot in the middle of it.
 */
function droneShades(r, g, b) {
  return 'rgb(' + (r | 0) + ',' + (g | 0) + ',' + (b | 0) + ')';
}

/** Average colour and some statistics over a square patch of the photo. */
function samplePatch(A, cx, cy, rad) {
  var W = A.W, H = A.H;
  var x0 = clamp(Math.round(cx - rad), 0, W - 1), x1 = clamp(Math.round(cx + rad), 0, W - 1);
  var y0 = clamp(Math.round(cy - rad), 0, H - 1), y1 = clamp(Math.round(cy + rad), 0, H - 1);
  var r = 0, g = 0, b = 0, L = 0, n = 0;
  var darkN = 0, whiteN = 0, skinN = 0, total = 0;
  var darkCut = A.FACE_L * 0.38;
  for (var y = y0; y <= y1; y++) {
    for (var x = x0; x <= x1; x++) {
      var p = y * W + x;
      total++;
      if (A.L[p] < darkCut) darkN++;
      if (A.L[p] > A.FACE_L * 1.08) whiteN++;
      if (A.skin[p]) skinN++;
      r += A.R[p]; g += A.G[p]; b += A.B[p]; L += A.L[p]; n++;
    }
  }
  if (!n) n = 1;
  if (!total) total = 1;
  return {
    r: r / n, g: g / n, b: b / n, L: L / n,
    darkFrac: darkN / total, whiteFrac: whiteN / total, skinFrac: skinN / total
  };
}

/**
 * Place the drones over the portrait.
 *
 * One even grid across the WHOLE figure - face, hair, clothes alike - with
 * every point coloured from the photo underneath it, and points that fall
 * on something genuinely dark simply left out. That is how a real drone
 * portrait is flown, and it is what makes the picture read: no rule decides
 * where an eye is, the eye appears because those drones are dark.
 *
 * Returns drones in photo-pixel coordinates.
 */
function buildPortraitDrones(A, scale) {
  if (A.referenceDrones) return buildReferenceDrones(A, scale);
  var W = A.W, H = A.H;
  var drones = [];

  // how much of the picture we have to cover, in pixels on the screen
  var bustArea = 0;
  for (var p = 0; p < W * H; p++) if (A.bust[p]) bustArea++;
  var areaScreen = bustArea * scale * scale;

  /* Spacing comes from the area and a budget of drones, so the grid is just
     as fine on a phone as on a laptop and the frame cost stays predictable
     either way. Coarse on purpose: the dots have to be big enough to read
     as separate lamps with black between them, which is what makes this a
     halftone rather than a wash. */
  var budget = clamp(Math.round(areaScreen / 26), 1800, 6000);
  var sp = Math.max(4.5, Math.sqrt(areaScreen / budget));
  var spp = sp / scale;                              // spacing in photo pixels
  var rad = Math.max(1, Math.round(spp * 0.5));      // colour is averaged over a cell

  var hash = new SpatialHash(Math.max(2, spp));
  function place(x, y, minD) {
    if (hash.has(x, y, minD)) return false;
    hash.add(x, y);
    return true;
  }

  /* Below this a point is left dark rather than flown. The gaps ARE the
     picture: the eyes, the brows, the line of the mouth and the lacy
     partings in the hair are all drawn by dots dropping out, not by any
     rule that knows where a face is. The face keeps the lowest threshold,
     since only true shadow should open a hole in skin; hair is judged
     harder, which is what gives it its airy, strand-like look. */
  /* Off the face, every dot is measured against its OWN surroundings
     rather than against one number for the whole figure. Black hair sits
     near 0.13 and a pink kurta near 0.64 in this photo; one shared level
     cannot serve both - it either erases the hair or flattens the cloth.
     Against the local level, a lit strand still stands clear of the shadow
     beside it, and the same rule gives the cloth its folds. */
  var localHalf = Math.max(3, Math.round(spp * 2.2));
  function localLevel(x, y) { return Math.max(0.03, A.localAvg(x, y, localHalf)); }

  var darkFace = A.FACE_L * 0.42;   // only true shadow opens a hole in skin
  var darkLocal = 0.72;             // off the face, the darker share drops out
  var darkFloor = 0.055;            // and nothing near black ever flies at all

  /* ---- 1. The grid: every part of the figure, on the same lattice ----
     A plain square lattice, exactly aligned, left deliberately regular -
     the visible rows and columns are what make this read as a flown grid
     of lamps rather than a spray of dots. */
  for (var gy = 0; gy < H; gy += spp) {
    for (var gx = 0; gx < W; gx += spp) {
      var ix = Math.round(gx), iy = Math.round(gy);
      if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue;
      if (!A.bust[iy * W + ix]) continue;

      var ps = samplePatch(A, ix, iy, rad);
      var onFace = A.inFaceOval(ix, iy);
      var onSkin = A.skin[iy * W + ix] || onFace;

      var ref = onSkin ? A.FACE_L : localLevel(ix, iy);
      if (ps.L < (onSkin ? darkFace : Math.max(darkFloor, ref * darkLocal))) {
        /* Too dark to fly. In the eye band the very darkest points get a
           drone that stays switched off, and lights up only as the eyelid
           coming down, so the blink still reads. */
        if (onFace && isEyeZone(A, ix, iy) && ps.darkFrac > 0.85 && place(ix, iy, 0.72 * spp)) {
          var dEye = makeDrone(A, ix, iy, A.skinAvg.slice(), true, false);
          dEye.eyelid = true;
          drones.push(dEye);
        }
        continue;
      }

      if (!place(ix, iy, 0.72 * spp)) continue;

      var d = makeDrone(A, ix, iy, droneColour(ps.r, ps.g, ps.b, !onSkin, ref), onSkin, !onSkin);
      // an eye drone: on the eye band, with both dark and white in its patch
      if (isEyeZone(A, ix, iy) && ps.darkFrac > 0.12 && ps.whiteFrac > 0.05) d.eye = true;
      drones.push(d);
    }
  }

  /* ---- 2. Silhouette: tidy up the real edge against the sky ----
     Run AFTER the grid, and only into gaps, so the lattice stays regular
     and we just firm up the outline where the grid happens to fall short. */
  for (var y1 = 0; y1 < H; y1++) {
    for (var x1 = 0; x1 < W; x1++) {
      var q = y1 * W + x1;
      if (!A.bust[q]) continue;
      var isEdge =
        (x1 > 0 && A.bgMask[q - 1]) ||
        (x1 < W - 1 && A.bgMask[q + 1]) ||
        (y1 > 0 && A.bgMask[q - W]) ||
        (y1 < H - 1 && A.bgMask[q + W]);
      if (!isEdge) continue;
      if (!place(x1, y1, 0.90 * spp)) continue;

      // step inward before taking the colour, so we never pick up the bright
      // rim of light that sits right on the outline
      var nx = 0, ny = 0;
      for (var dy = -2; dy <= 2; dy++) {
        for (var dx = -2; dx <= 2; dx++) {
          var xx = x1 + dx, yy = y1 + dy;
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
          if (A.subject[yy * W + xx]) { nx += dx; ny += dy; }
        }
      }
      var len = Math.sqrt(nx * nx + ny * ny) || 1;
      var ps2 = samplePatch(A, x1 + (nx / len) * 2.2 * rad, y1 + (ny / len) * 2.2 * rad, rad);
      var onFace2 = A.inFaceOval(x1, y1);
      var onSkin2 = ps2.skinFrac > 0.5 || onFace2;
      var ref2 = onSkin2 ? A.FACE_L : localLevel(x1, y1);
      if (ps2.L < (onSkin2 ? darkFace * 0.75 : Math.max(darkFloor, ref2 * darkLocal) * 0.75)) continue;
      drones.push(makeDrone(A, x1, y1, droneColour(ps2.r, ps2.g, ps2.b, !onSkin2, ref2), onSkin2, !onSkin2));
    }
  }

  return { drones: drones, sp: sp, spp: spp, rad: rad };
}

/** Fly the reference portrait as separate vector lights. */
function buildReferenceDrones(A, scale) {
  var source = A.referenceDrones, drones = [];
  var xScale = A.W / 1512, yScale = A.H / 2688;
  for (var i = 0; i < source.length; i++) {
    var dot = source[i], x = dot[0] * xScale, y = dot[1] * yScale;
    var face = A.inFaceOval(x, y);
    drones.push({
      px: x, py: y,
      cr: dot[2], cg: dot[3], cb: dot[4],
      col: droneShades(dot[2], dot[3], dot[4]),
      face: face, skin: face, hair: !face, name: false,
      eye: false, eyelid: false, fade: 1
    });
  }
  return { drones: drones, sp: Math.max(5, 22 * xScale * scale) };
}

/** Is this spot in the band where eyes live? (upper 12-50% of the face box) */
function isEyeZone(A, x, y) {
  var f = A.face;
  if (x < f.x || x > f.x + f.w) return false;
  var rel = (y - f.y) / f.h;
  return rel > 0.12 && rel < 0.50;
}

/** Build one drone record in photo-pixel space. */
function makeDrone(A, x, y, col, isSkin, isHair) {
  var H = A.H;
  // the bottom of the portrait dissolves away instead of ending in a line
  var fade = 0.12 + 0.88 * smoothstep((H * 0.985 - y) / (H * 0.2));
  // with the made-up head-and-shoulders oval, soften its edge too, so the
  // outline never reads as a drawn circle
  if (A.softness) fade *= 0.25 + 0.75 * smoothstep(A.softness(x, y) / 0.10);
  var shade = droneShades(col[0], col[1], col[2]);
  return {
    px: x, py: y,
    cr: col[0], cg: col[1], cb: col[2],
    col: shade,
    face: isSkin && A.inFaceOval(x, y),
    skin: isSkin,
    hair: isHair,
    name: false,
    eye: false,
    eyelid: false,
    fade: fade
  };
}


/* =====================================================================
   3. THE NAME, IN A SINGLE-STROKE DRONE FONT
   ---------------------------------------------------------------------
   Every letter is a few polylines in a 4 x 6 box. We walk along each
   stroke dropping a drone every so often - exactly how a real drone show
   writes a word. (Filling a font and sampling it on a grid looks like an
   LED sign, which is the thing we are trying NOT to look like.)
   ===================================================================== */

var O_ = [[1,0],[3,0],[4,1],[4,5],[3,6],[1,6],[0,5],[0,1],[1,0]];
var P_ = [[0,6],[0,0],[3,0],[4,1],[4,2],[3,3],[0,3]];

var GLYPHS = {
  'A': [[[0,6],[2,0],[4,6]], [[0.7,4],[3.3,4]]],
  'B': [[[0,6],[0,0],[3,0],[4,1],[4,2],[3,3],[0,3]], [[3,3],[4,4],[4,5],[3,6],[0,6]]],
  'C': [[[4,1],[3,0],[1,0],[0,1],[0,5],[1,6],[3,6],[4,5]]],
  'D': [[[0,0],[0,6],[2.5,6],[4,4.5],[4,1.5],[2.5,0],[0,0]]],
  'E': [[[4,0],[0,0],[0,6],[4,6]], [[0,3],[3,3]]],
  'F': [[[4,0],[0,0],[0,6]], [[0,3],[3,3]]],
  'G': [[[4,1],[3,0],[1,0],[0,1],[0,5],[1,6],[3,6],[4,5],[4,3.5],[2.5,3.5]]],
  'H': [[[0,0],[0,6]], [[4,0],[4,6]], [[0,3],[4,3]]],
  'I': [[[1,0],[3,0]], [[2,0],[2,6]], [[1,6],[3,6]]],
  'J': [[[4,0],[4,5],[3,6],[1,6],[0,5]]],
  'K': [[[0,0],[0,6]], [[4,0],[0,3.5]], [[1.3,2.6],[4,6]]],
  'L': [[[0,0],[0,6],[4,6]]],
  'M': [[[0,6],[0,0],[2,3],[4,0],[4,6]]],
  'N': [[[0,6],[0,0],[4,6],[4,0]]],
  'O': [O_],
  'P': [P_],
  'Q': [O_, [[2.5,4.5],[4,6]]],
  'R': [P_, [[2,3],[4,6]]],
  'S': [[[4,1],[3,0],[1,0],[0,1],[0,2],[1,3],[3,3],[4,4],[4,5],[3,6],[1,6],[0,5]]],
  'T': [[[0,0],[4,0]], [[2,0],[2,6]]],
  'U': [[[0,0],[0,5],[1,6],[3,6],[4,5],[4,0]]],
  'V': [[[0,0],[2,6],[4,0]]],
  'W': [[[0,0],[1,6],[2,3],[3,6],[4,0]]],
  'X': [[[0,0],[4,6]], [[4,0],[0,6]]],
  'Y': [[[0,0],[2,3],[4,0]], [[2,3],[2,6]]],
  'Z': [[[0,0],[4,0],[0,6],[4,6]]],
  '0': [O_],
  '1': [[[1,1],[2,0],[2,6]], [[1,6],[3,6]]],
  '2': [[[0,1],[1,0],[3,0],[4,1],[4,2],[0,6],[4,6]]],
  '3': [[[0,1],[1,0],[3,0],[4,1],[4,2],[3,3],[1.5,3]], [[3,3],[4,4],[4,5],[3,6],[1,6],[0,5]]],
  '4': [[[3,6],[3,0],[0,4],[4,4]]],
  '5': [[[4,0],[0,0],[0,3],[3,3],[4,4],[4,5],[3,6],[0,6]]],
  '6': [[[4,0.5],[3,0],[1,0],[0,1],[0,5],[1,6],[3,6],[4,5],[4,4],[3,3],[0,3]]],
  '7': [[[0,0],[4,0],[1.5,6]]],
  '8': [[[1,3],[0,2],[0,1],[1,0],[3,0],[4,1],[4,2],[3,3],[1,3],[0,4],[0,5],[1,6],[3,6],[4,5],[4,4],[3,3]]],
  '9': [[[4,3],[1,3],[0,2],[0,1],[1,0],[3,0],[4,1],[4,5],[3,6],[1,6]]],
  '-': [[[1,3],[3,3]]],
  '!': [[[2,0],[2,4.2]], [[2,6],[2,6]]],
  '.': [[[2,6],[2,6]]],
  '\u2665': [[[2,6],[0,3],[0,1],[1,0],[2,1],[3,0],[4,1],[4,3],[2,6]]]
};

/** Tidy the name: uppercase, hearts normalised, 24 characters at most. */
function normaliseName(s) {
  if (!s) return '';
  s = String(s)
    .replace(/\uFE0F|\uFE0E/g, '')                          // emoji variation marks
    .replace(/[\u2764\u2665\u{1F49B}-\u{1F49F}\u{1F496}\u{1F497}\u{1F498}\u{1F49A}\u{2763}]/gu, '\u2665')
    .toUpperCase();
  var out = '';
  for (var i = 0; i < s.length && out.length < 24; i++) {
    var ch = s[i];
    if (ch === ' ' || GLYPHS[ch]) out += ch;
  }
  return out.trim();
}

/**
 * Lay the name out in drones. Returns drone records in SCREEN coordinates,
 * because the name is sized from the screen, not from the photo.
 */
function buildNameDrones(name, cxScreen, topScreen, textH, maxWidth) {
  var out = [];
  if (!name) return out;

  var chars = name.split('');
  var unit = textH / 6;                        // 1 font unit
  function widthFor(u) {
    var w = 0;
    for (var i = 0; i < chars.length; i++) w += (chars[i] === ' ' ? 2.6 : 4) * u + 1.6 * u;
    return w - 1.6 * u;
  }
  // shrink to fit 82% of the screen width
  var w0 = widthFor(unit);
  if (w0 > maxWidth) unit *= maxWidth / w0;
  var totalW = widthFor(unit);

  var step = 0.78 * unit;                      // one drone every 0.78 units
  var hash = new SpatialHash(Math.max(2, step));
  var penX = cxScreen - totalW / 2;

  for (var ci = 0; ci < chars.length; ci++) {
    var ch = chars[ci];
    if (ch === ' ') { penX += 2.6 * unit + 1.6 * unit; continue; }
    var strokes = GLYPHS[ch];
    for (var si = 0; si < strokes.length; si++) {
      var pts = strokes[si];
      if (pts.length === 1 || (pts.length === 2 && pts[0][0] === pts[1][0] && pts[0][1] === pts[1][1])) {
        addDot(penX + pts[0][0] * unit, topScreen + pts[0][1] * unit);
        continue;
      }
      var carry = 0;
      for (var k = 0; k < pts.length - 1; k++) {
        var ax = penX + pts[k][0] * unit, ay = topScreen + pts[k][1] * unit;
        var bx = penX + pts[k + 1][0] * unit, by = topScreen + pts[k + 1][1] * unit;
        var segLen = Math.hypot(bx - ax, by - ay);
        if (segLen < 0.0001) { addDot(ax, ay); continue; }
        var d = carry;
        while (d <= segLen) {
          var f = d / segLen;
          addDot(ax + (bx - ax) * f, ay + (by - ay) * f);
          d += step;
        }
        carry = d - segLen;
      }
      // always finish the stroke so corners never look clipped
      addDot(penX + pts[pts.length - 1][0] * unit, topScreen + pts[pts.length - 1][1] * unit);
    }
    penX += 4 * unit + 1.6 * unit;
  }

  function addDot(x, y) {
    if (hash.has(x, y, 0.7 * step)) return;    // drop near-duplicates
    hash.add(x, y);
    var nameShade = droneShades(255, 196, 140);
    out.push({
      sx: x, sy: y,
      cr: 255, cg: 196, cb: 140,
      col: nameShade,
      face: false, skin: false, hair: false, name: true,
      eye: false, eyelid: false, fade: 1
    });
  }
  return out;
}


/* =====================================================================
   4. LAYOUT, LAUNCH SPOTS AND THE GLOBE
   ===================================================================== */

/**
 * Put the whole show together for the current window size:
 * where the portrait sits, where the name sits, where each drone starts
 * from behind the skyline, and where it sits on the globe.
 */
function buildShow(A, name, W, H) {
  var horizon = H * 0.965;

  var textH = name ? Math.min(H * 0.06, W * 0.1) : 0;
  var gap = name ? H * 0.02 : 0;
  var room = horizon - H * (W > H ? 0.14 : 0.11);

  var scale = Math.min(W * 0.9 / A.W, (room - textH - gap) / A.H);
  scale = Math.max(scale, 0.02);

  var portraitW = A.W * scale, portraitH = A.H * scale;
  var spare = room - portraitH - gap - textH;
  var top = (W > H) ? (spare - H * 0.04) : (spare * 0.45);
  top = Math.max(top, H * 0.025);
  var left = (W - portraitW) / 2;

  var built = buildPortraitDrones(A, scale);
  var drones = built.drones;

  // photo pixels -> screen pixels
  for (var i = 0; i < drones.length; i++) {
    drones[i].sx = left + drones[i].px * scale;
    drones[i].sy = top + drones[i].py * scale;
  }

  // the name, written underneath
  var nameTop = top + portraitH + gap;
  var nameDrones = buildNameDrones(name, W / 2, nameTop, textH, W * 0.82);
  drones = drones.concat(nameDrones);

  // --- things the "alive" wiggle needs to know, worked out once ---
  var faceCxS = left + A.faceOval.cx * scale;
  var faceCyS = top + A.faceOval.cy * scale;
  var faceRxS = A.faceOval.rx * scale, faceRyS = A.faceOval.ry * scale;
  var headTopS = top + (A.face.y) * scale;
  for (var d = 0; d < drones.length; d++) {
    var dr = drones[d];
    dr.swayW = 0;
    if (!dr.name && !dr.face && dr.hair) {
      var downFrac = clamp((dr.sy - headTopS) / Math.max(1, portraitH * 0.75), 0, 1);
      var ex = (dr.sx - faceCxS) / faceRxS, ey = (dr.sy - faceCyS) / faceRyS;
      var outside = Math.sqrt(ex * ex + ey * ey);
      dr.swayW = downFrac * smoothstep((outside - 1) / 0.45);
      dr.side = dr.sx < faceCxS ? -1 : 1;
    }
    dr.stagger = Math.random() * 0.22;
  }

  // --- launch spots behind the skyline, ordered left to right ---
  var order = drones.slice().sort(function (a, b) { return a.sx - b.sx; });
  var rows = 10, cols = Math.ceil(order.length / rows);
  for (var k = 0; k < order.length; k++) {
    var col = Math.floor(k / rows), rw = k % rows;
    order[k].lx = W * 0.06 + (cols > 1 ? col / (cols - 1) : 0.5) * W * 0.88;
    order[k].ly = H * 0.975 + rw * H * 0.0016;
  }

  // --- globe: a Fibonacci sphere, matched to the picture ---
  assignGlobe(drones);

  // the globe hangs where the portrait + name block is
  var blockTop = top, blockBottom = nameTop + textH;
  var blockH = blockBottom - blockTop;
  var globe = {
    cx: W / 2,
    cy: blockTop + blockH * 0.47,
    r: 0.4 * Math.min(portraitW, blockH)
  };

  // box the fireworks must stay out of, so nothing ever covers the face
  var pad = Math.min(W, H) * 0.10;
  var keepOut = {
    x0: left - pad, x1: left + portraitW + pad,
    y0: top - pad, y1: blockBottom + pad
  };

  return {
    drones: drones, sp: built.sp, globe: globe, keepOut: keepOut,
    horizon: horizon, scale: scale, left: left, top: top,
    portraitW: portraitW, portraitH: portraitH,
    faceCx: faceCxS, faceCy: faceCyS,
    faceBottom: top + (A.face.y + A.face.h) * scale,
    skinAvg: A.skinAvg
  };
}

/**
 * Give every drone a point on a Fibonacci sphere, chosen so that drones
 * that sit high in the picture also sit high on the globe, and left stays
 * left. Without this the globe-to-face move looks like random confetti.
 */
function assignGlobe(drones) {
  var N = drones.length;
  if (!N) return;

  // evenly spread points on a sphere, already ordered top to bottom
  var pts = new Array(N);
  var golden = Math.PI * (3 - Math.sqrt(5));
  for (var i = 0; i < N; i++) {
    var y = 1 - (i / Math.max(1, N - 1)) * 2;
    var r = Math.sqrt(Math.max(0, 1 - y * y));
    var th = golden * i;
    pts[i] = { x: Math.cos(th) * r, y: -y, z: Math.sin(th) * r };
  }

  var byY = drones.slice().sort(function (a, b) { return a.sy - b.sy; });
  var bands = Math.max(1, Math.round(Math.sqrt(N) / 1.4));
  var per = Math.ceil(N / bands);

  for (var b = 0; b < bands; b++) {
    var lo = b * per, hi = Math.min(N, lo + per);
    if (lo >= hi) break;
    var dBand = byY.slice(lo, hi).sort(function (a, b2) { return a.sx - b2.sx; });
    var pBand = pts.slice(lo, hi).sort(function (a, b2) { return a.x - b2.x; });
    for (var k = 0; k < dBand.length; k++) {
      dBand[k].gx = pBand[k].x; dBand[k].gy = pBand[k].y; dBand[k].gz = pBand[k].z;
    }
  }
}


/* =====================================================================
   5. THE SKYLINE
   ---------------------------------------------------------------------
   Drawn once into an offscreen canvas and then stamped on top of every
   frame, so the drones really do rise from behind the buildings.
   ===================================================================== */

function buildSkyline(W, H) {
  var c = document.createElement('canvas');
  c.width = W; c.height = H;
  var g = c.getContext('2d');

  var base = H * 0.965;

  // the city's own glow, sitting behind the buildings
  var glow = g.createLinearGradient(0, H * 0.80, 0, base);
  glow.addColorStop(0, 'rgba(70,35,90,0)');
  glow.addColorStop(1, 'rgba(90,45,80,0.45)');
  g.fillStyle = glow;
  g.fillRect(0, H * 0.80, W, base - H * 0.80);

  var widthScale = clamp(W / 1100, 0.45, 1);
  var x = 0;
  while (x < W) {
    var bw = (18 + Math.random() * 55) * widthScale;
    var rr = Math.random();
    var bh = H * (0.03 + rr * rr * (W > H ? 0.10 : 0.07));
    var bx = x, by = base - bh;

    g.fillStyle = '#030306';
    g.fillRect(bx, by, bw + 1, bh);

    // a few buildings get a slim antenna
    if (Math.random() < 0.12) {
      g.fillRect(bx + bw * 0.5 - 1, by - H * 0.025, 2, H * 0.025);
    }

    // lit windows on a 6 x 7 grid
    for (var wy = by + 4; wy < base - 4; wy += 7) {
      for (var wx = bx + 3; wx < bx + bw - 3; wx += 6) {
        if (Math.random() < 0.06) {
          var gch = Math.round(190 + Math.random() * 50);
          var a = (0.25 + Math.random() * 0.35).toFixed(2);
          g.fillStyle = 'rgba(255,' + gch + ',120,' + a + ')';
          g.fillRect(wx, wy, 2, 2);
        }
      }
    }
    x += bw;
  }

  // solid ground below the base line
  g.fillStyle = '#000';
  g.fillRect(0, base, W, H - base);

  return c;
}


/* =====================================================================
   6. FIREWORKS
   ===================================================================== */

var PALETTE = [[0,30],[45,55],[120,160],[190,210],[280,320],[330,350]];

function Fireworks() {
  this.rockets = [];
  this.sparks = [];
  this.flashes = [];
  this.nextLaunch = 0.6;
}

/** Pick a burst spot that is not on top of the portrait. */
Fireworks.prototype.pickTarget = function (W, H, keepOut, horizon) {
  var tx = 0, ty = 0;
  for (var tries = 0; tries < 30; tries++) {
    tx = rand(W * 0.04, W * 0.96);
    ty = rand(horizon * 0.08, horizon * 0.80);
    if (!keepOut) return { x: tx, y: ty };
    if (tx < keepOut.x0 || tx > keepOut.x1 || ty < keepOut.y0 || ty > keepOut.y1) {
      return { x: tx, y: ty };
    }
  }
  // last resort: shove it out to whichever side has more room
  tx = (Math.random() < 0.5) ? rand(W * 0.04, Math.max(W * 0.05, keepOut.x0))
                             : rand(Math.min(W * 0.95, keepOut.x1), W * 0.96);
  return { x: clamp(tx, W * 0.04, W * 0.96), y: ty };
};

Fireworks.prototype.launch = function (W, H, keepOut, horizon, audio) {
  var t = this.pickTarget(W, H, keepOut, horizon);
  var flight = rand(0.9, 1.5);
  this.rockets.push({
    x0: t.x + rand(-W * 0.04, W * 0.04), y0: horizon,
    x: t.x, y: t.y, tx: t.x, ty: t.y,
    age: 0, life: flight
  });
  if (audio) audio.launch(t.x / W, flight);
};

Fireworks.prototype.burst = function (x, y, W, H, audio, silent) {
  var count = randInt(110, 190);
  var speed = Math.min(W, H) * rand(0.20, 0.32);
  var isRing = Math.random() < 0.30;
  var isWillow = Math.random() < 0.18;
  var hue = pick(PALETTE);
  var h = rand(hue[0], hue[1]);
  var col = isWillow ? [255, 200, 120] : hslToRgb(h, 1, 0.64);
  var life = isWillow ? rand(2.6, 3.6) : rand(1.3, 2.2);
  var drag = isWillow ? 1.6 : 1.1;

  for (var i = 0; i < count; i++) {
    var a = Math.random() * Math.PI * 2;
    var z = Math.random() * 2 - 1;                     // spread it over a sphere
    var rr = Math.sqrt(Math.max(0, 1 - z * z));
    var sp = isRing ? speed : speed * (0.35 + Math.random() * 0.65);
    this.sparks.push({
      x: x, y: y,
      vx: Math.cos(a) * rr * sp, vy: Math.sin(a) * rr * sp * 0.92 + z * sp * 0.25,
      age: 0, life: life * rand(0.75, 1.1), drag: drag,
      r: col[0], g: col[1], b: col[2],
      willow: isWillow
    });
  }
  this.flashes.push({ x: x, y: y, age: 0, r: 0.32 * Math.min(W, H) });
  if (audio && !silent) audio.burst(x / W, y / H, isWillow);
};

Fireworks.prototype.step = function (dt, W, H, keepOut, audio, showT, noLaunch) {
  var g = H * 0.09;

  if (!noLaunch) {
    this.nextLaunch -= dt;
    if (this.nextLaunch <= 0) {
      var busy = (showT > 6 && showT < 20);
      this.launch(W, H, keepOut, H * 0.965, audio);
      if (busy && Math.random() < 0.35) this.launch(W, H, keepOut, H * 0.965, audio);
      this.nextLaunch = busy ? rand(0.3, 0.8) : rand(0.9, 2.2);
    }
  }

  for (var i = this.rockets.length - 1; i >= 0; i--) {
    var r = this.rockets[i];
    r.age += dt;
    if (r.age >= r.life) {
      this.burst(r.tx, r.ty, W, H, audio);
      this.rockets.splice(i, 1);
    }
  }

  for (var s = this.sparks.length - 1; s >= 0; s--) {
    var p = this.sparks[s];
    p.age += dt;
    if (p.age >= p.life) { this.sparks.splice(s, 1); continue; }
    var k = Math.exp(-p.drag * dt);
    p.vx *= k; p.vy *= k;
    p.vy += g * dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
  }

  for (var f = this.flashes.length - 1; f >= 0; f--) {
    this.flashes[f].age += dt;
    if (this.flashes[f].age > 0.6) this.flashes.splice(f, 1);
  }
};

Fireworks.prototype.draw = function (ctx, W, H) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';

  // the soft flash of light at each burst
  for (var f = 0; f < this.flashes.length; f++) {
    var fl = this.flashes[f];
    var a = 0.22 * (1 - fl.age / 0.6);
    if (a <= 0) continue;
    var grd = ctx.createRadialGradient(fl.x, fl.y, 0, fl.x, fl.y, fl.r);
    grd.addColorStop(0, 'rgba(255,240,210,' + a.toFixed(3) + ')');
    grd.addColorStop(1, 'rgba(255,240,210,0)');
    ctx.fillStyle = grd;
    ctx.fillRect(fl.x - fl.r, fl.y - fl.r, fl.r * 2, fl.r * 2);
  }

  // the rising rockets, as short streaks
  ctx.lineWidth = 2;
  ctx.lineCap = 'round';
  ctx.strokeStyle = 'rgba(255,220,180,0.8)';
  ctx.beginPath();
  for (var i = 0; i < this.rockets.length; i++) {
    var r = this.rockets[i];
    var u = r.age / r.life;
    var e = 1 - Math.pow(1 - u, 2.2);                 // ease-out: fast, then slowing
    var x = lerp(r.x0, r.tx, e), y = lerp(r.y0, r.ty, e);
    var px = lerp(r.x0, r.tx, Math.max(0, e - 0.05));
    var py = lerp(r.y0, r.ty, Math.max(0, e - 0.05));
    ctx.moveTo(px, py); ctx.lineTo(x, y);
  }
  ctx.stroke();

  // the sparks
  ctx.lineWidth = 1.8;
  for (var s = 0; s < this.sparks.length; s++) {
    var p = this.sparks[s];
    var u2 = p.age / p.life;
    var a2 = Math.pow(1 - u2, 1.5);
    if (u2 > 0.6) a2 *= (0.6 + 0.4 * Math.sin(40 * p.age));   // the crackle
    if (a2 <= 0.01) continue;
    ctx.strokeStyle = 'rgba(' + (p.r | 0) + ',' + (p.g | 0) + ',' + (p.b | 0) + ',' + a2.toFixed(3) + ')';
    ctx.beginPath();
    ctx.moveTo(p.x - p.vx * 0.07, p.y - p.vy * 0.07);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
  ctx.restore();
};

function hslToRgb(h, s, l) {
  h = ((h % 360) + 360) % 360 / 360;
  var r, g, b;
  if (s === 0) { r = g = b = l; }
  else {
    var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    var p = 2 * l - q;
    r = hue2rgb(p, q, h + 1 / 3); g = hue2rgb(p, q, h); b = hue2rgb(p, q, h - 1 / 3);
  }
  return [r * 255, g * 255, b * 255];
}
function hue2rgb(p, q, t) {
  if (t < 0) t += 1; if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}


/* =====================================================================
   7. FIRECRACKER SOUND
   ---------------------------------------------------------------------
   Everything is made from scratch with the Web Audio API: a sine wave for
   the thump, filtered white noise for the rumble, the crack and the
   crackle. No sound files, so nothing to download.
   ===================================================================== */

function Audio_() {
  this.ctx = null;
  this.on = false;
  this.noise = null;
  this.musicTimer = null;
  this.musicNext = 0;
  this.musicIndex = 0;
}

Audio_.prototype.init = function () {
  if (this.ctx) return;
  var AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  this.ctx = new AC();

  this.comp = this.ctx.createDynamicsCompressor();
  this.comp.threshold.value = -16;
  this.comp.ratio.value = 6;

  this.master = this.ctx.createGain();
  this.master.gain.value = 0.7;
  this.master.connect(this.comp);
  this.comp.connect(this.ctx.destination);

  // two seconds of white noise, reused for every hiss, rumble and crack
  var len = this.ctx.sampleRate * 2;
  var buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
  var ch = buf.getChannelData(0);
  for (var i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  this.noise = buf;
};

Audio_.prototype.setOn = function (on) {
  this.on = on;
  if (on) {
    this.init();
    if (this.master) this.master.gain.setTargetAtTime(0.7, this.ctx.currentTime, 0.015);
    this.startBirthday();
    if (this.ctx && this.ctx.state === 'suspended') return this.ctx.resume();
  } else if (this.master) {
    this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.015);
  }
};

/** Schedule the birthday melody ahead, and repeat it while the page is open. */
Audio_.prototype.startBirthday = function () {
  if (!this.ctx || this.musicTimer) return;
  var melody = [
    [392,.5],[392,.5],[440,1],[392,1],[523,1],[494,2],
    [392,.5],[392,.5],[440,1],[392,1],[587,1],[523,2],
    [392,.5],[392,.5],[784,1],[659,1],[523,1],[494,1],[440,2],
    [698,.5],[698,.5],[659,1],[523,1],[587,1],[523,2]
  ];
  var self = this;
  this.musicNext = this.ctx.currentTime + 0.1;
  this.musicTimer = setInterval(function () {
    if (!self.on || self.ctx.state !== 'running') return;
    self.musicNext = Math.max(self.musicNext, self.ctx.currentTime + 0.05);
    while (self.musicNext < self.ctx.currentTime + 2.0) {
      var note = melody[self.musicIndex], duration = note[1] * 0.43;
      var osc = self.ctx.createOscillator(), gain = self.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = note[0];
      gain.gain.setValueAtTime(0.0001, self.musicNext);
      gain.gain.linearRampToValueAtTime(0.15, self.musicNext + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, self.musicNext + duration * 0.9);
      osc.connect(gain); gain.connect(self.master);
      osc.start(self.musicNext); osc.stop(self.musicNext + duration);
      self.musicNext += duration;
      self.musicIndex = (self.musicIndex + 1) % melody.length;
      if (!self.musicIndex) self.musicNext += 0.6;
    }
  }, 150);
};

/** A panner placed by how far left or right the firework is. */
Audio_.prototype._pan = function (xFrac) {
  var p;
  if (this.ctx.createStereoPanner) {
    p = this.ctx.createStereoPanner();
    p.pan.value = clamp(xFrac * 2 - 1, -1, 1);
  } else {
    p = this.ctx.createGain();   // old browsers: no panning, just pass through
  }
  p.connect(this.master);
  return p;
};

Audio_.prototype._noiseSource = function () {
  var s = this.ctx.createBufferSource();
  s.buffer = this.noise;
  s.loop = true;
  return s;
};

/** The whistle and hiss of a rocket going up. */
Audio_.prototype.launch = function (xFrac, flight) {
  if (!this.on || !this.ctx) return;
  var t = this.ctx.currentTime;
  var pan = this._pan(xFrac);

  if (Math.random() < 0.55) {
    var osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(rand(700, 1000), t);
    osc.frequency.exponentialRampToValueAtTime(rand(1800, 2700), t + flight);
    var g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.035, t + 0.12);
    g.gain.exponentialRampToValueAtTime(0.0001, t + flight);
    osc.connect(g); g.connect(pan);
    osc.start(t); osc.stop(t + flight + 0.05);
  }

  var n = this._noiseSource();
  var bp = this.ctx.createBiquadFilter();
  bp.type = 'bandpass'; bp.Q.value = 1.2;
  bp.frequency.setValueAtTime(2500, t);
  bp.frequency.exponentialRampToValueAtTime(5000, t + flight);
  var ng = this.ctx.createGain();
  ng.gain.setValueAtTime(0.0001, t);
  ng.gain.exponentialRampToValueAtTime(0.05, t + 0.15);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + flight);
  n.connect(bp); bp.connect(ng); ng.connect(pan);
  n.start(t); n.stop(t + flight + 0.05);
};

/** The bang: a thump, a rumble, a crack, and often a run of crackles. */
Audio_.prototype.burst = function (xFrac, yFrac, willow) {
  if (!this.on || !this.ctx) return;
  // higher in the sky reads as farther away: later and quieter
  var far = clamp(1 - yFrac, 0, 1);
  var delay = 0.04 + far * 0.18;
  var vol = 1 - far * 0.45;
  var t = this.ctx.currentTime + delay;
  var pan = this._pan(xFrac);

  // low thump
  var osc = this.ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(95, t);
  osc.frequency.exponentialRampToValueAtTime(38, t + 0.45);
  var og = this.ctx.createGain();
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(0.5 * vol, t + 0.012);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
  osc.connect(og); og.connect(pan);
  osc.start(t); osc.stop(t + 0.55);

  // rolling rumble
  var rumbleLen = rand(1.2, 2.0);
  var n = this._noiseSource();
  var lp = this.ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(1200, t);
  lp.frequency.exponentialRampToValueAtTime(160, t + rumbleLen);
  var ng = this.ctx.createGain();
  ng.gain.setValueAtTime(0.0001, t);
  ng.gain.exponentialRampToValueAtTime(0.32 * vol, t + 0.02);
  ng.gain.exponentialRampToValueAtTime(0.0001, t + rumbleLen);
  n.connect(lp); lp.connect(ng); ng.connect(pan);
  n.start(t); n.stop(t + rumbleLen + 0.05);

  // the sharp crack right at the front
  var n2 = this._noiseSource();
  var hp = this.ctx.createBiquadFilter();
  hp.type = 'highpass'; hp.frequency.value = 1800;
  var g2 = this.ctx.createGain();
  g2.gain.setValueAtTime(0.35 * vol, t);
  g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
  n2.connect(hp); hp.connect(g2); g2.connect(pan);
  n2.start(t); n2.stop(t + 0.14);

  // the crackling tail
  if (willow || Math.random() < 0.35) {
    var pops = randInt(26, 56);
    var start = t + (willow ? 1.4 : 0.8);
    for (var i = 0; i < pops; i++) {
      var pt = start + Math.random() * 1.1;
      var dur = rand(0.012, 0.032);
      var np = this._noiseSource();
      var hp2 = this.ctx.createBiquadFilter();
      hp2.type = 'highpass'; hp2.frequency.value = rand(2500, 5000);
      var gp = this.ctx.createGain();
      gp.gain.setValueAtTime(rand(0.04, 0.12) * vol, pt);
      gp.gain.exponentialRampToValueAtTime(0.0001, pt + dur);
      np.connect(hp2); hp2.connect(gp); gp.connect(pan);
      np.start(pt); np.stop(pt + dur + 0.02);
    }
  }
};


/* =====================================================================
   8. THE SHOW CLOCK AND THE DRAWING LOOP
   ===================================================================== */

var LOOP = 27;             // the whole show is 27 seconds and then repeats

// the timeline, in seconds
var T_LIGHTS = 1.2;        // lights come on at the launch spots
var T_LIFT_END = 4;        // in the globe
var T_SPIN_END = 4.8;      // the globe has turned
var T_FACE = 8.3;          // the portrait is fully formed
var T_HOLD_END = 19.3;     // the portrait starts breaking up
var T_BACK_GLOBE = 22.8;   // back in the globe
var T_LAND = 26.2;         // back behind the skyline

var canvas, ctx, W = 0, H = 0, DPR = 1;
var analysis = null, show = null, skyline = null;
var fireworks = new Fireworks();
var audio = new Audio_();
var showName = '';
var startTime = 0, lastFrame = 0, clock = 0;
var needRebuild = false;
var paused = false;   // only used by the DroneShow console helper

/** Where the globe has turned to at time t - exactly one turn each time. */
function globeAngle(t) {
  return Math.PI * 2 * (smootherstep((t - 1.5) / 6.5) + smootherstep((t - 19.6) / 6.5));
}

/** A drone's place on the globe, in screen coordinates, plus its brightness. */
function globePos(dr, ang, out) {
  var g = show.globe;
  var ca = Math.cos(ang), sa = Math.sin(ang);
  var x = dr.gx * ca + dr.gz * sa;
  var z = -dr.gx * sa + dr.gz * ca;
  var persp = 1 / (1.6 - z * 0.5);
  out.x = g.cx + x * g.r * persp * 1.25;
  out.y = g.cy + dr.gy * g.r * persp * 1.25;
  out.b = 0.35 + 0.65 * (z + 1) / 2;         // the far side is dimmer
  return out;
}

/** The eased progress of one drone through a phase, with its own stagger. */
function phaseQ(t, t0, t1, d) {
  var u = (t - t0) / (t1 - t0);
  return smootherstep(clamp((u - d) / (1 - d), 0, 1));
}

/** How strongly the "alive" wiggles apply - zero at the edges of the hold. */
function aliveWeight(t) {
  return smoothstep((t - T_FACE) / 0.6) * smoothstep((T_HOLD_END - t) / 0.6);
}

/** The blink: 0 = eyes open, 1 = fully shut. Runs on its own 15.5s cycle. */
function blinkAmount(absT) {
  var times = [1.2, 5.1, 5.45, 9.6, 13.4];
  var m = absT % 15.5;
  var best = 0;
  for (var i = 0; i < times.length; i++) {
    var u = (m - times[i]) / 0.26;
    if (u >= 0 && u <= 1) best = Math.max(best, Math.pow(Math.sin(Math.PI * u), 0.7));
  }
  return best;
}

/** The drone's resting place in the portrait, including breathing and sway. */
function portraitPos(dr, t, absT, out) {
  var w = aliveWeight(t);
  var x = dr.sx, y = dr.sy;

  if (w > 0 && !dr.name) {
    // breathing: a gentle swell about the bottom of the face, plus a lift
    var s = 1 + 0.007 * Math.sin(2 * Math.PI * t / 4.8) * w;
    var ax = show.faceCx, ay = show.faceBottom;
    x = ax + (x - ax) * s;
    y = ay + (y - ay) * s - show.portraitH * 0.003 * w;

    // hair sway
    if (dr.swayW > 0) {
      var sw = dr.swayW * w;
      x += sw * (3.4 * Math.sin(1.1 * absT - dr.sy * 0.011) + Math.sin(2.3 * absT + dr.sy * 0.03))
         + sw * dr.side * 1.1 * Math.sin(0.55 * absT - dr.sy * 0.0055);
      y += sw * 0.6 * Math.sin(1.1 * absT - dr.sy * 0.011 + 1.3);
    }
  }
  out.x = x; out.y = y;
  return out;
}

var _g = { x: 0, y: 0, b: 1 }, _p = { x: 0, y: 0 };

/** Draw one frame of the show at show-time t. */
function drawFrame(t, absT, context) {
  var c = context || ctx;

  // sky - repainted every frame, so no trails
  var sky = c.createLinearGradient(0, 0, 0, H * 0.965);
  sky.addColorStop(0, '#010207');
  sky.addColorStop(1, '#0a0b1a');
  c.fillStyle = sky;
  c.fillRect(0, 0, W, H);

  fireworks.draw(c, W, H);

  if (show) {
    var ang = globeAngle(t);
    var blink = blinkAmount(absT);
    var skinCol = show.skinAvg;
    // the dot is about two thirds of the gap between drones, so the grid
    // reads as a solid picture up close and as dots from a distance
    /* Clearly smaller than the gap between them, so black shows through
       between every pair - that open screen is what makes a halftone read
       as a halftone instead of a solid wash. Flat colour, no bright core:
       a drone seen from this far is one small even light. */
    var R = Math.max(1.2, show.sp * 0.26);

    c.globalCompositeOperation = 'source-over';
    var ds = show.drones;
    for (var i = 0; i < ds.length; i++) {
      var dr = ds[i];
      var x, y, a, bright = 1;

      // --- lights on, at the launch spots ---
      if (t < T_LIGHTS) {
        x = dr.lx; y = dr.ly;
        a = 0.5 * smootherstep(clamp((t - dr.stagger * 2.5) / 0.5, 0, 1));
      }
      // --- lift off into the globe ---
      else if (t < T_LIFT_END) {
        var q = phaseQ(t, T_LIGHTS, T_LIFT_END, dr.stagger);
        globePos(dr, ang, _g);
        x = lerp(dr.lx, _g.x, q); y = lerp(dr.ly, _g.y, q);
        a = lerp(0.5, _g.b, q);
      }
      // --- the globe turns ---
      else if (t < T_SPIN_END) {
        globePos(dr, ang, _g);
        x = _g.x; y = _g.y; a = _g.b;
      }
      // --- globe into the face ---
      else if (t < T_FACE) {
        var q2 = phaseQ(t, T_SPIN_END, T_FACE, dr.stagger);
        globePos(dr, ang, _g);
        portraitPos(dr, t, absT, _p);
        x = lerp(_g.x, _p.x, q2); y = lerp(_g.y, _p.y, q2);
        a = lerp(_g.b, 1, q2);
      }
      // --- hold the portrait ---
      else if (t < T_HOLD_END) {
        portraitPos(dr, t, absT, _p);
        x = _p.x; y = _p.y; a = 1;
      }
      // --- portrait back into the globe ---
      else if (t < T_BACK_GLOBE) {
        var q3 = phaseQ(t, T_HOLD_END, T_BACK_GLOBE, dr.stagger);
        globePos(dr, ang, _g);
        portraitPos(dr, t, absT, _p);
        x = lerp(_p.x, _g.x, q3); y = lerp(_p.y, _g.y, q3);
        a = lerp(1, _g.b, q3);
      }
      // --- globe back down behind the skyline ---
      else if (t < T_LAND) {
        var q4 = phaseQ(t, T_BACK_GLOBE, T_LAND, dr.stagger);
        globePos(dr, ang, _g);
        x = lerp(_g.x, dr.lx, q4); y = lerp(_g.y, dr.ly, q4);
        a = lerp(_g.b, 0.5, q4);
      }
      // --- landed ---
      else {
        x = dr.lx; y = dr.ly; a = 0.5;
      }

      // the lights go out over the last second
      if (t > 26) a *= clamp(1 - (t - 26), 0, 1);

      a *= dr.fade;

      var body = dr.col;

      // blinking - the only time a drone's colour changes, so the only time
      // we build colour strings while drawing
      if (blink > 0 && (dr.eye || dr.eyelid)) {
        if (dr.eyelid) a *= blink;             // hidden drone, lights up as the lid
        body = droneShades(lerp(dr.cr, skinCol[0], blink),
                           lerp(dr.cg, skinCol[1], blink),
                           lerp(dr.cb, skinCol[2], blink));
      } else if (dr.eyelid) {
        continue;                              // hidden the rest of the time
      }

      if (a <= 0.012) continue;

      c.globalAlpha = a;
      c.fillStyle = body;
      c.beginPath();
      c.arc(x, y, R, 0, 6.28318);
      c.fill();
    }
    c.globalAlpha = 1;
  }

  // the skyline sits in front of everything
  if (skyline) c.drawImage(skyline, 0, 0, W, H);
}

function frame(now) {
  requestAnimationFrame(frame);
  if (paused) { lastFrame = now; return; }
  if (!lastFrame) lastFrame = now;
  var dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  clock += dt;

  if (needRebuild) { needRebuild = false; rebuild(); }

  var t = ((now - startTime) / 1000) % LOOP;
  fireworks.step(dt, W, H, show ? show.keepOut : null, audio, t);
  drawFrame(t, clock);

}


/* =====================================================================
   9. SETTING UP: SIZE, PHOTO, BUTTONS, SAVING
   ===================================================================== */

function resize() {
  DPR = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth;
  H = window.innerHeight;
  canvas.width = Math.round(W * DPR);
  canvas.height = Math.round(H * DPR);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx = canvas.getContext('2d');
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  skyline = buildSkyline(W, H);
  needRebuild = true;
}

function rebuild() {
  if (analysis) show = buildShow(analysis, showName, W, H);
}

/** Read a photo and build the show around it. */
function loadPhoto(src) {
  var img = new Image();
  img.onload = function () {
    try {
      analysis = analysePhoto(img);
      if (src === window.PHOTO_SRC && window.REFERENCE_DRONES) {
        analysis.referenceDrones = window.REFERENCE_DRONES;
      }
    } catch (err) {
      console.error('Could not read the photo:', err);
      analysis = null;
    }
    if (analysis) {
      document.getElementById('welcome').hidden = true;
      rebuild();
      restart();
    }
  };
  img.onerror = function () { console.warn('That photo could not be loaded.'); };
  if (/^https?:/i.test(src)) img.crossOrigin = 'anonymous';
  img.src = src;
}

function restart() {
  startTime = performance.now();
  lastFrame = 0;
}

/** Save a picture of the full drone view, whatever moment is on screen. */
function saveImage() {
  if (!show) return;

  // remember the live show so we can put it back exactly as it was
  var liveRockets = fireworks.rockets, liveSparks = fireworks.sparks, liveFlashes = fireworks.flashes;
  fireworks.rockets = []; fireworks.sparks = []; fireworks.flashes = [];

  // a ring of six fresh bursts around the portrait, already opened up
  var k = show.keepOut;
  var cx = (k.x0 + k.x1) / 2, cy = (k.y0 + k.y1) / 2;
  var rx = Math.min((k.x1 - k.x0) / 2 + Math.min(W, H) * 0.08, W * 0.38);
  var ry = Math.min((k.y1 - k.y0) / 2 + Math.min(W, H) * 0.06, H * 0.34);
  for (var i = 0; i < 6; i++) {
    var a = -Math.PI / 2 + i * Math.PI / 3 + 0.35;
    var bx = clamp(cx + Math.cos(a) * rx, W * 0.08, W * 0.92);
    var by = clamp(cy + Math.sin(a) * ry, H * 0.10, H * 0.74);
    /* Keeping it on screen can push a burst back over the portrait, which
       is the one thing fireworks must never do. When the ring does not fit
       around the portrait - a tall, narrow window, say - fall back to the
       same spot-picker the live show uses, which hunts for free sky. */
    if (bx > k.x0 && bx < k.x1 && by > k.y0 && by < k.y1) {
      var spot = fireworks.pickTarget(W, H, k, show.horizon);
      bx = spot.x; by = spot.y;
    }
    fireworks.burst(bx, by, W, H, null, true);
  }
  // let them all open together, then draw - 0.55s in they are at their best
  fireworks.step(0.55, W, H, null, null, 0, true);

  var out = document.createElement('canvas');
  out.width = canvas.width; out.height = canvas.height;
  var g = out.getContext('2d');
  g.setTransform(DPR, 0, 0, DPR, 0, 0);
  drawFrame(14, 0, g);                      // 14s = the portrait held, eyes open

  var link = document.createElement('a');
  var safe = (showName || 'portrait').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  link.download = (safe || 'portrait') + '-drone-show.png';
  link.href = out.toDataURL('image/png');
  link.click();

  fireworks.rockets = liveRockets;
  fireworks.sparks = liveSparks;
  fireworks.flashes = liveFlashes;
}

function syncSoundButton() {
  var button = document.getElementById('sound-toggle');
  var playing = !!(audio.on && audio.ctx && audio.ctx.state === 'running');
  var label = playing ? 'Mute sound' : 'Play sound';
  button.setAttribute('aria-label', label);
  button.setAttribute('data-muted', String(!playing));
  document.getElementById('sound-label').textContent = label;
  button.querySelector('.sound-icon').textContent = playing ? '♫' : '♪';
}

function setSound(on) {
  var resumed = audio.setOn(on);
  syncSoundButton();
  if (resumed && resumed.then) resumed.then(syncSoundButton).catch(syncSoundButton);
  setTimeout(syncSoundButton, 350);
}

function setName(n) {
  showName = normaliseName(n);
  localStorage.setItem('droneshow-name', showName);
  rebuild();
}

function init() {
  canvas = document.getElementById('stage');
  var params = new URLSearchParams(location.search);

  showName = normaliseName(
    params.get('name') !== null ? params.get('name') : 'Happy Birthday Sakshi'
  );

  resize();
  window.addEventListener('resize', resize);

  // the photo: address bar wins, then the embedded one
  var src = params.get('photo') || window.PHOTO_SRC || '';
  if (src) loadPhoto(src);
  else document.getElementById('welcome').hidden = false;

  // --- buttons ---
  var file = document.getElementById('file');
  file.addEventListener('change', function () {
    if (!file.files || !file.files[0]) return;
    var fr = new FileReader();
    fr.onload = function () { loadPhoto(fr.result); };
    fr.readAsDataURL(file.files[0]);        // stays on this computer
  });
  document.getElementById('sound-toggle').onclick = function () {
    var playing = !!(audio.on && audio.ctx && audio.ctx.state === 'running');
    setSound(!playing);
  };

  document.getElementById('welcome-pick').onclick = function () {
    var n = document.getElementById('welcome-name').value;
    if (n) setName(n);
    file.click();
  };
  document.getElementById('welcome-name').value = showName;

  // --- drag and drop a photo anywhere ---
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    e.preventDefault();
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    var fr = new FileReader();
    fr.onload = function () { loadPhoto(fr.result); };
    fr.readAsDataURL(f);
  });

  // --- keyboard ---
  window.addEventListener('keydown', function (e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    var k = e.key.toLowerCase();
    if (k === 'u') file.click();
    else if (k === 'n') {
      var n = prompt('Name to write in drones (leave empty for none):', showName);
      if (n !== null) setName(n);
    }
    else if (k === 'r') restart();
    else if (k === 's') saveImage();
  });

  // --- clicking the sky jumps to the reveal ---
  canvas.addEventListener('click', function () {
    startTime = performance.now() - T_SPIN_END * 1000;
    if (audio.on && audio.ctx && audio.ctx.state !== 'running') setSound(true);
  });

  setSound(true);
  startTime = performance.now();
  requestAnimationFrame(frame);

  // A tiny handle on the show, handy for checking it: in the browser console
  // DroneShow.seek(14) jumps to 14 seconds, DroneShow.show shows the layout.
  window.DroneShow = {
    seek: function (t) { startTime = performance.now() - t * 1000; },
    pause: function (p) { paused = !!p; lastFrame = 0; },
    get show() { return show; },
    get analysis() { return analysis; }
  };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

})();
