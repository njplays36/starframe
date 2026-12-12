/* Starframe — animation engine
 * Project model, per-layer frame buffers, drawing primitives, fill,
 * flood-erase, onion skin compositing, GIF encoder, and a small undo stack.
 * No dependencies: runs from a plain file:// page.
 */
(function (global) {
  'use strict';

  const Starframe = {};

  /* ───────────────────────── helpers ───────────────────────── */
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 9);

  function hexToRgb(hex) {
    let h = String(hex || '#000').replace('#', '').trim();
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    const n = parseInt(h.slice(0, 6), 16);
    if (Number.isNaN(n)) return { r: 0, g: 0, b: 0 };
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }
  function rgbToHex(r, g, b) {
    return '#' + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  }
  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  /* ───────────────────────── project ───────────────────────── */
  Starframe.WIDTH = 1280;
  Starframe.HEIGHT = 720;

  Starframe.createProject = function (opts = {}) {
    const w = opts.width || Starframe.WIDTH;
    const h = opts.height || Starframe.HEIGHT;
    const layer = Starframe.createLayer('Layer 1', 1);
    const p = {
      id: uid('proj'),
      name: opts.name || 'Untitled animation',
      width: w,
      height: h,
      fps: opts.fps || 12,
      frames: 1,
      layers: [layer],
      activeLayer: 0,
      frame: 0,
      onion: { on: true, before: 2, after: 1, opacity: 0.3 },
      palette: ['#ffffff', '#ff5c8a', '#ffb84d', '#ffe66d', '#4cc38a', '#4bb8ff', '#6c8cff', '#c77dff',
        '#ff6b6b', '#f1f3f7', '#a7b0bf', '#6f7889', '#2c3242', '#14161b', '#000000', '#8b5e3c'],
      createdAt: Date.now(),
    };
    return p;
  };

  Starframe.createLayer = function (name, frames) {
    const layer = {
      id: uid('layer'),
      name: name || 'Layer',
      visible: true,
      locked: false,
      opacity: 1,
      cels: [],
    };
    for (let i = 0; i < frames; i++) layer.cels.push(Starframe.blankCel(layer));
    return layer;
  };

  Starframe.blankCel = function (layer) {
    const canvas = makeCanvas(Starframe.WIDTH, Starframe.HEIGHT);
    return { id: uid('cel'), canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
  };

  /* Ensure every layer has a cel for every frame. */
  Starframe.syncCels = function (project) {
    project.layers.forEach((layer) => {
      while (layer.cels.length < project.frames) layer.cels.push(Starframe.blankCel(layer));
      while (layer.cels.length > project.frames) layer.cels.pop();
    });
    if (project.activeLayer >= project.layers.length) project.activeLayer = project.layers.length - 1;
    project.frame = clamp(project.frame, 0, project.frames - 1);
  };

  Starframe.celAt = function (project, layerIndex, frame) {
    const layer = project.layers[layerIndex];
    if (!layer) return null;
    return layer.cels[clamp(frame, 0, layer.cels.length - 1)] || null;
  };

  Starframe.activeCel = function (project) {
    return Starframe.celAt(project, project.activeLayer, project.frame);
  };

  /* Deep copy of a cel's pixels into a new cel. */
  Starframe.cloneCel = function (cel) {
    const next = Starframe.blankCel();
    next.ctx.drawImage(cel.canvas, 0, 0);
    return next;
  };

  /* ───────────────────────── drawing primitives ───────────────────────── */

  function strokeOpts(state, size, opacity) {
    return {
      strokeStyle: state.color,
      fillStyle: state.color,
      globalAlpha: opacity == null ? state.opacity : opacity,
      lineWidth: size == null ? state.size : size,
      lineCap: 'round',
      lineJoin: 'round',
      imageSmoothingEnabled: state.smoothing !== false,
    };
  }

  function dot(ctx, x, y, size, opts) {
    ctx.save();
    Object.assign(ctx, opts);
    ctx.beginPath();
    ctx.arc(x, y, Math.max(0.5, size / 2), 0, Math.PI * 2);
    ctx.fillStyle = opts.strokeStyle;
    ctx.fill();
    ctx.restore();
  }

  function line(ctx, a, b, size, opts) {
    ctx.save();
    Object.assign(ctx, opts);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  }

  function ellipsePath(ctx, a, b, opts) {
    const rx = Math.abs(b.x - a.x) / 2;
    const ry = Math.abs(b.y - a.y) / 2;
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(rx, 0.1), Math.max(ry, 0.1), 0, 0, Math.PI * 2);
  }

  function rectPath(ctx, a, b) {
    const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
    ctx.beginPath();
    ctx.rect(x, y, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  }

  function paintPath(ctx, pathFn, state, size, opacity) {
    ctx.save();
    const o = strokeOpts(state, size, opacity);
    ctx.strokeStyle = o.strokeStyle;
    ctx.fillStyle = o.fillStyle;
    ctx.globalAlpha = o.globalAlpha;
    ctx.lineWidth = o.lineWidth;
    ctx.lineCap = o.lineCap;
    ctx.lineJoin = o.lineJoin;
    pathFn(ctx);
    if (state.filled) ctx.fill();
    if (o.lineWidth > 0) ctx.stroke();
    ctx.restore();
  }

  Starframe.drawDot = dot;
  Starframe.drawLine = line;
  Starframe.paintShape = function (ctx, kind, a, b, state, size, opacity) {
    if (kind === 'line') paintPath(ctx, (c) => { c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); }, state, size, opacity);
    else if (kind === 'rect') paintPath(ctx, (c) => rectPath(c, a, b), state, size, opacity);
    else if (kind === 'ellipse') paintPath(ctx, (c) => ellipsePath(c, a, b), state, size, opacity);
  };

  /* ───────────────────────── fill ───────────────────────── */
  /* Scanline flood fill with optional "close gaps" expansion of the region.
   * Operates on the cel's own ImageData, so it respects everything already drawn. */
  Starframe.floodFill = function (cel, sx, sy, hex, opts = {}) {
    const w = cel.canvas.width, h = cel.canvas.height;
    sx = Math.round(sx); sy = Math.round(sy);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) return false;
    const img = cel.ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const tol = opts.tolerance == null ? 32 : opts.tolerance;
    const gap = !!opts.closeGaps;
    const fill = hexToRgb(hex);
    const fa = 255;
    const start = (sy * w + sx) * 4;
    const sr = d[start], sg = d[start + 1], sb = d[start + 2], sa = d[start + 3];

    const tol2 = tol * tol * 3;
    const matches = (i) => {
      const dr = d[i] - sr, dg = d[i + 1] - sg, db = d[i + 2] - sb, da = d[i + 3] - sa;
      return dr * dr + dg * dg + db * db + da * da <= tol2;
    };
    if (Math.abs(sr - fill.r) < 2 && Math.abs(sg - fill.g) < 2 && Math.abs(sb - fill.b) < 2 && sa === fa) return false;

    // mask of pixels that belong to the region
    const mask = new Uint8Array(w * h);
    const stack = [sx, sy];
    mask[sy * w + sx] = 1;
    while (stack.length) {
      const y = stack.pop(), x = stack.pop();
      // walk left
      let lx = x;
      while (lx > 0 && !mask[y * w + lx - 1] && matches(((y * w) + lx - 1) * 4)) { lx--; mask[y * w + lx] = 1; }
      let rx = x;
      while (rx < w - 1 && !mask[y * w + rx + 1] && matches(((y * w) + rx + 1) * 4)) { rx++; mask[y * w + rx] = 1; }
      for (let ny = y - 1; ny <= y + 1; ny += 2) {
        if (ny < 0 || ny >= h) continue;
        for (let nx = lx; nx <= rx; nx++) {
          const idx = ny * w + nx;
          if (!mask[idx] && matches(idx * 4)) {
            mask[idx] = 1;
            stack.push(nx, ny);
          }
        }
      }
    }

    // Close gaps: grow the region under anti-aliased / thin outlines by a couple of px.
    let region = mask;
    if (gap) {
      region = dilate(mask, w, h, 2);
    }

    for (let i = 0, p = 0; i < region.length; i++, p += 4) {
      if (!region[i]) continue;
      d[p] = fill.r; d[p + 1] = fill.g; d[p + 2] = fill.b; d[p + 3] = fa;
    }
    cel.ctx.putImageData(img, 0, 0);
    return true;
  };

  function dilate(mask, w, h, radius) {
    let src = mask;
    for (let r = 0; r < radius; r++) {
      const out = new Uint8Array(src);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (src[i]) continue;
          if ((x > 0 && src[i - 1]) || (x < w - 1 && src[i + 1]) ||
              (y > 0 && src[i - w]) || (y < h - 1 && src[i + w])) out[i] = 1;
        }
      }
      src = out;
    }
    return src;
  }

  /* Erase the connected region of pixels similar to the clicked one. */
  Starframe.floodErase = function (cel, sx, sy, tolerance = 32) {
    const w = cel.canvas.width, h = cel.canvas.height;
    sx = Math.round(sx); sy = Math.round(sy);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) return false;
    const img = cel.ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const start = (sy * w + sx) * 4;
    const sr = d[start], sg = d[start + 1], sb = d[start + 2], sa = d[start + 3];
    if (sa === 0) return false;
    const tol2 = tolerance * tolerance * 3;
    const matches = (i) => {
      const dr = d[i] - sr, dg = d[i + 1] - sg, db = d[i + 2] - sb, da = d[i + 3] - sa;
      return dr * dr + dg * dg + db * db + da * da <= tol2;
    };
    const mask = new Uint8Array(w * h);
    const stack = [sx, sy];
    mask[sy * w + sx] = 1;
    while (stack.length) {
      const y = stack.pop(), x = stack.pop();
      let lx = x;
      while (lx > 0 && !mask[y * w + lx - 1] && matches(((y * w) + lx - 1) * 4)) { lx--; mask[y * w + lx] = 1; }
      let rx = x;
      while (rx < w - 1 && !mask[y * w + rx + 1] && matches(((y * w) + rx + 1) * 4)) { rx++; mask[y * w + rx] = 1; }
      for (let ny = y - 1; ny <= y + 1; ny += 2) {
        if (ny < 0 || ny >= h) continue;
        for (let nx = lx; nx <= rx; nx++) {
          const idx = ny * w + nx;
          if (!mask[idx] && matches(idx * 4)) { mask[idx] = 1; stack.push(nx, ny); }
        }
      }
    }
    for (let i = 0, p = 0; i < mask.length; i++, p += 4) if (mask[i]) d[p + 3] = 0;
    cel.ctx.putImageData(img, 0, 0);
    return true;
  };

  /* ───────────────────────── selection helpers ───────────────────────── */
  /* Bounding box of non-transparent pixels (whole cel). */
  Starframe.contentBounds = function (cel) {
    const w = cel.canvas.width, h = cel.canvas.height;
    const d = cel.ctx.getImageData(0, 0, w, h).data;
    let minX = w, minY = h, maxX = -1, maxY = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] !== 0) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  };

  /* Cut a rect out of a cel into a floating buffer. */
  Starframe.cutRect = function (cel, rect) {
    const buf = makeCanvas(rect.w, rect.h);
    const bctx = buf.getContext('2d');
    bctx.drawImage(cel.canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
    cel.ctx.clearRect(rect.x, rect.y, rect.w, rect.h);
    return { canvas: buf, ctx: bctx, w: rect.w, h: rect.h };
  };

  Starframe.flattenLayerRange = function (project, frame) {
    const out = makeCanvas(project.width, project.height);
    const ctx = out.getContext('2d');
    project.layers.forEach((layer, i) => {
      if (!layer.visible) return;
      const cel = layer.cels[frame];
      if (!cel) return;
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(cel.canvas, 0, 0);
    });
    ctx.globalAlpha = 1;
    return out;
  };

  /* Composite one frame to a fresh canvas, over an optional background colour. */
  Starframe.renderFrame = function (project, frame, bg) {
    const out = makeCanvas(project.width, project.height);
    const ctx = out.getContext('2d', { willReadFrequently: true });
    if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, project.width, project.height); }
    project.layers.forEach((layer) => {
      if (!layer.visible) return;
      const cel = layer.cels[frame];
      if (!cel) return;
      ctx.globalAlpha = layer.opacity;
      ctx.drawImage(cel.canvas, 0, 0);
    });
    ctx.globalAlpha = 1;
    return out;
  };

  /* ───────────────────────── onion skin ───────────────────────── */
  /* Paints ghost frames onto a canvas in the project's colours. */
  Starframe.drawOnion = function (project, ctx, w, h) {
    ctx.clearRect(0, 0, w, h);
    const { on, before, after, opacity } = project.onion;
    if (!on) return;
    const tint = (canvas, color, alpha) => {
      const tmp = makeCanvas(w, h);
      const tctx = tmp.getContext('2d', { willReadFrequently: true });
      tctx.drawImage(canvas, 0, 0);
      tctx.globalCompositeOperation = 'source-in';
      tctx.fillStyle = color;
      tctx.fillRect(0, 0, w, h);
      ctx.globalAlpha = alpha;
      ctx.drawImage(tmp, 0, 0);
      ctx.globalAlpha = 1;
    };
    for (let d = before; d >= 1; d--) {
      const f = project.frame - d;
      if (f < 0) continue;
      const a = opacity * (1 - (d - 1) / (before + 0.35));
      project.layers.forEach((layer) => {
        if (!layer.visible) return;
        const cel = layer.cels[f];
        if (cel) tint(cel.canvas, '#ff5c8a', a);
      });
    }
    for (let d = after; d >= 1; d--) {
      const f = project.frame + d;
      if (f >= project.frames) continue;
      const a = opacity * (1 - (d - 1) / (after + 0.35));
      project.layers.forEach((layer) => {
        if (!layer.visible) return;
        const cel = layer.cels[f];
        if (cel) tint(cel.canvas, '#43d6a0', a);
      });
    }
  };

  /* ───────────────────────── GIF encoder ───────────────────────── */
  /* GIF89a, NeuQuant-style median-cut palette (global, 255 colours). */
  function medianCut(samples, maxColors) {
    // samples: array of [r,g,b]
    let boxes = [samples];
    while (boxes.length < maxColors) {
      // pick the box with the largest range * population
      let best = -1, bestScore = 0, bestAxis = 0;
      boxes.forEach((box, i) => {
        if (box.length < 2) return;
        let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
        for (const p of box) {
          if (p[0] < minR) minR = p[0]; if (p[0] > maxR) maxR = p[0];
          if (p[1] < minG) minG = p[1]; if (p[1] > maxG) maxG = p[1];
          if (p[2] < minB) minB = p[2]; if (p[2] > maxB) maxB = p[2];
        }
        const rR = maxR - minR, rG = maxG - minG, rB = maxB - minB;
        const axis = rR >= rG && rR >= rB ? 0 : rG >= rB ? 1 : 2;
        const score = Math.max(rR, rG, rB) * Math.log(box.length + 1);
        if (score > bestScore) { bestScore = score; best = i; bestAxis = axis; }
      });
      if (best < 0) break;
      const box = boxes[best];
      box.sort((a, b) => a[bestAxis] - b[bestAxis]);
      const mid = box.length >> 1;
      boxes.splice(best, 1, box.slice(0, mid), box.slice(mid));
    }
    return boxes.map((box) => {
      let r = 0, g = 0, b = 0;
      for (const p of box) { r += p[0]; g += p[1]; b += p[2]; }
      const n = box.length || 1;
      return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
    });
  }

  function nearest(palette, cache, r, g, b) {
    const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    let best = 0, bestD = Infinity;
    for (let i = 0; i < palette.length; i++) {
      const p = palette[i];
      const dr = p[0] - r, dg = p[1] - g, db = p[2] - b;
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) { bestD = d; best = i; if (d === 0) break; }
    }
    cache.set(key, best);
    return best;
  }

  Starframe.encodeGIF = function (frames, w, h, delayMs) {
    const out = [];
    const bytes = [];
    const push = (...b) => { for (const v of b) bytes.push(v & 255); };
    const word = (v) => push(v & 255, (v >> 8) & 255);
    const str = (s) => { for (let i = 0; i < s.length; i++) push(s.charCodeAt(i)); };

    // gather samples (subsample for speed)
    const samples = [];
    for (const f of frames) {
      const d = f.getContext('2d').getImageData(0, 0, w, h).data;
      for (let i = 0; i < d.length; i += 4 * 7) samples.push([d[i], d[i + 1], d[i + 2]]);
    }
    if (!samples.length) samples.push([0, 0, 0]);
    const palette = medianCut(samples, 255);
    const paletteLen = 256; // 255 colours + 1 index for transparency
    const transIndex = 255;
    const pal = palette.slice(0, 255);
    while (pal.length < 256) pal.push([0, 0, 0]);

    const cache = new Map();
    const indexed = frames.map((f) => {
      const d = f.getContext('2d').getImageData(0, 0, w, h).data;
      const idx = new Uint8Array(w * h);
      for (let p = 0, i = 0; i < d.length; i += 4, p++) {
        if (d[i + 3] < 128) { idx[p] = transIndex; continue; }
        idx[p] = nearest(pal, cache, d[i], d[i + 1], d[i + 2]);
      }
      return idx;
    });

    // header
    str('GIF89a');
    word(w); word(h);
    push(0xf7); // global color table, 256 entries
    push(0);    // background
    push(0);    // aspect
    for (let i = 0; i < 256; i++) {
      const c = pal[i];
      push(c[0], c[1], c[2]);
    }
    // netscape loop
    push(0x21, 0xff, 0x0b); str('NETSCAPE2.0'); push(0x03, 0x01); word(0); push(0x00);

    const delayCs = Math.max(2, Math.round(delayMs / 10));

    for (const idx of indexed) {
      // graphic control
      push(0x21, 0xf9, 0x04);
      push(0x09); // disposal 2 (restore to background) + transparency
      word(delayCs);
      push(transIndex);
      push(0x00);
      // image descriptor
      push(0x2c); word(0); word(0); word(w); word(h); push(0x00);
      // LZW
      const minCode = 8;
      push(minCode);
      const data = lzwEncode(idx, minCode);
      for (let i = 0; i < data.length; i += 255) {
        const chunk = data.subarray(i, i + 255);
        push(chunk.length);
        for (let j = 0; j < chunk.length; j++) push(chunk[j]);
      }
      push(0x00);
    }
    push(0x3b);
    return new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
  };

  function lzwEncode(indices, minCode) {
    const clear = 1 << minCode;
    const eoi = clear + 1;
    let codeSize = minCode + 1;
    let next = eoi + 1;
    let dict = new Map();
    const out = [];
    let cur = 0, curBits = 0;
    const emit = (code) => {
      cur |= code << curBits;
      curBits += codeSize;
      while (curBits >= 8) {
        out.push(cur & 255);
        cur >>= 8;
        curBits -= 8;
      }
    };
    const reset = () => {
      dict = new Map();
      next = eoi + 1;
      codeSize = minCode + 1;
    };
    emit(clear);
    let prefix = indices[0];
    for (let i = 1; i < indices.length; i++) {
      const k = indices[i];
      const key = (prefix << 8) | k;
      const found = dict.get(key);
      if (found !== undefined) { prefix = found; continue; }
      emit(prefix);
      if (next < 4096) {
        dict.set(key, next++);
        if (next > (1 << codeSize) && codeSize < 12) codeSize++;
      } else {
        emit(clear);
        reset();
      }
      prefix = k;
    }
    emit(prefix);
    emit(eoi);
    if (curBits > 0) out.push(cur & 255);
    return Uint8Array.from(out);
  }

  /* ───────────────────────── undo stack ───────────────────────── */
  function UndoStack(limit = 40) {
    this.limit = limit;
    this.stack = [];
    this.index = -1;
  }
  UndoStack.prototype.reset = function (snapshot) {
    this.stack = [snapshot];
    this.index = 0;
  };
  UndoStack.prototype.push = function (snapshot) {
    this.stack.length = this.index + 1;
    this.stack.push(snapshot);
    if (this.stack.length > this.limit) this.stack.shift();
    this.index = this.stack.length - 1;
  };
  UndoStack.prototype.replaceTop = function (snapshot) {
    if (this.index < 0) return;
    this.stack[this.index] = snapshot;
  };
  UndoStack.prototype.canUndo = function () { return this.index > 0; };
  UndoStack.prototype.canRedo = function () { return this.index < this.stack.length - 1; };
  UndoStack.prototype.undo = function () {
    if (!this.canUndo()) return null;
    this.index--;
    return this.stack[this.index];
  };
  UndoStack.prototype.redo = function () {
    if (!this.canRedo()) return null;
    this.index++;
    return this.stack[this.index];
  };
  Starframe.UndoStack = UndoStack;

  /* ───────────────────────── serialisation ───────────────────────── */
  Starframe.serialize = function (project) {
    return {
      app: 'starframe',
      version: 1,
      name: project.name,
      width: project.width,
      height: project.height,
      fps: project.fps,
      frames: project.frames,
      activeLayer: project.activeLayer,
      onion: project.onion,
      palette: project.palette,
      layers: project.layers.map((l) => ({
        id: l.id, name: l.name, visible: l.visible, locked: l.locked, opacity: l.opacity,
        cels: l.cels.map((c) => c.canvas.toDataURL('image/png')),
      })),
    };
  };

  Starframe.deserialize = function (data) {
    return new Promise((resolve, reject) => {
      try {
        const project = Starframe.createProject({ width: data.width, height: data.height, fps: data.fps });
        project.name = data.name || project.name;
        project.frames = Math.max(1, data.frames || 1);
        project.activeLayer = data.activeLayer || 0;
        project.palette = data.palette && data.palette.length ? data.palette : project.palette;
        project.onion = Object.assign(project.onion, data.onion || {});
        project.layers = (data.layers || []).map((l) => {
          const layer = Starframe.createLayer(l.name, 1);
          layer.id = l.id || layer.id;
          layer.visible = l.visible !== false;
          layer.locked = !!l.locked;
          layer.opacity = l.opacity == null ? 1 : l.opacity;
          layer.cels = [];
          return layer;
        });
        if (!project.layers.length) project.layers = [Starframe.createLayer('Layer 1', 1)];
        Starframe.syncCels(project);
        let pending = 0;
        const done = () => {
          if (--pending <= 0) { Starframe.syncCels(project); resolve(project); }
        };
        project.layers.forEach((layer, li) => {
          const src = data.layers[li];
          (src.cels || []).forEach((url, fi) => {
            if (fi >= project.frames) return;
            pending++;
            const img = new Image();
            img.onload = () => { layer.cels[fi].ctx.drawImage(img, 0, 0); done(); };
            img.onerror = () => done();
            img.src = url;
          });
        });
        if (!pending) resolve(project);
      } catch (err) { reject(err); }
    });
  };

  Starframe.util = { clamp, uid, hexToRgb, rgbToHex, makeCanvas };

  global.Starframe = Starframe;
})(window);
