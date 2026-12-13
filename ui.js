/* Starframe — UI controller */
(function () {
  'use strict';

  const SF = window.Starframe;
  const { clamp } = SF.util;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  /* ───────────────────────── state ───────────────────────── */
  const state = {
    project: SF.createProject(),
    tool: 'brush',
    color: '#ffffff',
    altColor: '#14161b',
    size: 6,
    opacity: 1,
    smoothing: 3,
    tolerance: 32,
    closeGaps: true,
    filled: false,
    zoom: 1,
    pan: { x: 0, y: 0 },
    playing: false,
    loop: true,
    clipboard: null,     // frame clipboard: { layers: [{name, visible, opacity, cel}] }
    selection: null,     // { x, y, w, h } in canvas space
    lasso: [],           // freehand selection outline, canvas space
    floating: null,      // { canvas, w, h, x, y }
    recent: ['#ffffff', '#ff5c8a', '#6c8cff', '#ffe66d', '#4cc36a', '#14161b'],
  };

  const el = {
    app: $('#app'),
    stageWrap: $('#stageWrap'),
    stage: $('#stage'),
    stack: $('#canvasStack'),
    cvMain: $('#cvMain'),
    cvBack: $('#cvBack'),
    cvFront: $('#cvFront'),
    cvOverlay: $('#cvOverlay'),
    stageBadge: $('#stageBadge'),
    options: $('#options'),
    toolRail: $('#toolRail'),
    layerList: $('#layerList'),
    palette: $('#palette'),
    swatches: $('#swatches'),
    tlRuler: $('#tlRuler'),
    tlRows: $('#tlRows'),
    tlGutter: $('#tlGutter'),
    tlScroll: $('#tlScroll'),
    tlPlayhead: $('#tlPlayhead'),
    status: $('#status'),
    toasts: $('#toasts'),
    modalBackdrop: $('#modalBackdrop'),
    modalTitle: $('#modalTitle'),
    modalText: $('#modalText'),
    modalActions: $('#modalActions'),
  };

  const ctxMain = el.cvMain.getContext('2d', { willReadFrequently: true });
  const ctxBack = el.cvBack.getContext('2d');
  const ctxFront = el.cvFront.getContext('2d');
  const ctxOverlay = el.cvOverlay.getContext('2d');

  let undo = new SF.UndoStack(48);

  /* ───────────────────────── toasts ───────────────────────── */
  function toast(msg, kind = '') {
    const t = document.createElement('div');
    t.className = 'toast ' + kind;
    t.textContent = msg;
    el.toasts.appendChild(t);
    setTimeout(() => {
      t.style.transition = 'opacity .2s ease, transform .2s ease';
      t.style.opacity = '0';
      t.style.transform = 'translateY(6px)';
      setTimeout(() => t.remove(), 220);
    }, 1900);
  }
  function status(msg) { el.status.textContent = msg; }

  /* ───────────────────────── canvas sizing / zoom ───────────────────────── */
  function fitStage() {
    const p = state.project;
    const pad = 56;
    const availW = Math.max(120, el.stageWrap.clientWidth - pad);
    const availH = Math.max(120, el.stageWrap.clientHeight - pad);
    const z = Math.min(availW / p.width, availH / p.height);
    state.zoom = clamp(z, 0.05, 4);
    applyZoom();
  }

  function applyZoom() {
    const p = state.project;
    const w = p.width * state.zoom;
    const h = p.height * state.zoom;
    el.stack.style.width = w + 'px';
    el.stack.style.height = h + 'px';
    el.stage.style.width = w + 'px';
    el.stage.style.height = h + 'px';
    el.stage.style.transform = 'translate(' + state.pan.x + 'px,' + state.pan.y + 'px)';
    $('#zoomLabel').textContent = Math.round(state.zoom * 100) + '%';
    el.stageBadge.textContent = p.width + ' × ' + p.height + '  ·  ' + Math.round(state.zoom * 100) + '%';
    drawOverlay();
  }

  function setZoom(z, anchor) {
    const prev = state.zoom;
    const next = clamp(z, 0.05, 4);
    if (Math.abs(next - prev) < 0.0001) return;
    state.zoom = next;
    applyZoom();
  }

  /* ───────────────────────── render ───────────────────────── */
  let rafPending = false;
  function requestRender() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => { rafPending = false; renderCanvas(); });
  }

  function renderCanvas() {
    const p = state.project;
    const cel = SF.activeCel(p);
    ctxMain.clearRect(0, 0, p.width, p.height);
    // paint the visible layers below the active one, so you see the frame as it plays
    for (let i = 0; i < p.activeLayer; i++) {
      const layer = p.layers[i];
      const lcel = layer.cels[p.frame];
      if (!layer.visible || !lcel) continue;
      ctxMain.globalAlpha = layer.opacity;
      ctxMain.drawImage(lcel.canvas, 0, 0);
    }
    ctxMain.globalAlpha = 1;
    if (cel) {
      ctxMain.drawImage(cel.canvas, 0, 0);
      if (state.floating) {
        ctxMain.drawImage(state.floating.canvas, state.floating.x, state.floating.y);
      }
    }
    renderOnion();
    drawOverlay();
  }

  function renderOnion() {
    const p = state.project;
    ctxBack.clearRect(0, 0, p.width, p.height);
    if (!p.onion.on) { el.cvBack.style.opacity = '0'; return; }
    el.cvBack.style.opacity = '1';
    SF.drawOnion(p, ctxBack, p.width, p.height);
  }

  function drawOverlay() {
    const p = state.project;
    ctxOverlay.clearRect(0, 0, p.width, p.height);
    ctxOverlay.save();
    if (state.selection) {
      const s = state.selection;
      ctxOverlay.setLineDash([6 / state.zoom, 5 / state.zoom]);
      ctxOverlay.lineWidth = 1.5 / state.zoom;
      ctxOverlay.strokeStyle = '#6c8cff';
      ctxOverlay.strokeRect(s.x, s.y, s.w, s.h);
      ctxOverlay.setLineDash([]);
    }
    if (state.lasso && state.lasso.length > 2) {
      ctxOverlay.beginPath();
      state.lasso.forEach((q, i) => (i ? ctxOverlay.lineTo(q.x, q.y) : ctxOverlay.moveTo(q.x, q.y)));
      ctxOverlay.closePath();
      ctxOverlay.setLineDash([5 / state.zoom, 4 / state.zoom]);
      ctxOverlay.lineWidth = 1.5 / state.zoom;
      ctxOverlay.strokeStyle = '#6c8cff';
      ctxOverlay.stroke();
      ctxOverlay.setLineDash([]);
    }
    ctxOverlay.restore();
  }

  /* ───────────────────────── undo ───────────────────────── */
  function snapshot() {
    const p = state.project;
    return {
      frame: p.frame,
      activeLayer: p.activeLayer,
      layers: p.layers.map((l) => ({
        id: l.id, name: l.name, visible: l.visible, locked: l.locked, opacity: l.opacity,
        cels: l.cels.map((c) => {
          const img = c.ctx.getImageData(0, 0, p.width, p.height);
          return img;
        }),
      })),
    };
  }
  function restore(snap) {
    const p = state.project;
    snap.layers.forEach((sl, i) => {
      let layer = p.layers.find((l) => l.id === sl.id);
      if (!layer) {
        layer = SF.createLayer(sl.name, 1);
        layer.id = sl.id;
        p.layers.splice(i, 0, layer);
      }
      layer.name = sl.name;
      layer.visible = sl.visible;
      layer.locked = sl.locked;
      layer.opacity = sl.opacity;
      while (layer.cels.length < sl.cels.length) layer.cels.push(SF.blankCel(layer));
      layer.cels.length = sl.cels.length;
      sl.cels.forEach((img, ci) => layer.cels[ci].ctx.putImageData(img, 0, 0));
    });
    p.layers.length = snap.layers.length;
    p.frames = Math.max(1, snap.layers[0] ? snap.layers[0].cels.length : 1);
    p.activeLayer = clamp(snap.activeLayer, 0, p.layers.length - 1);
    p.frame = clamp(snap.frame, 0, p.frames - 1);
    renderAll();
  }
  function commit() {
    undo.push(snapshot());
    updateUndoButtons();
    autosaveSoon();
  }
  function undoStep() {
    const s = undo.undo();
    if (s) { restore(s); toast('Undo'); }
    updateUndoButtons();
  }
  function redoStep() {
    const s = undo.redo();
    if (s) { restore(s); toast('Redo'); }
    updateUndoButtons();
  }
  function updateUndoButtons() {
    $('#btnUndo').disabled = !undo.canUndo();
    $('#btnRedo').disabled = !undo.canRedo();
  }

  /* ───────────────────────── layer ops ───────────────────────── */
  function addLayer() {
    const p = state.project;
    const layer = SF.createLayer('Layer ' + (p.layers.length + 1), p.frames);
    p.layers.splice(p.activeLayer + 1, 0, layer);
    p.activeLayer = p.activeLayer + 1;
    commit(); renderAll(); toast('Layer added');
  }

  function duplicateLayer() {
    const p = state.project;
    const src = p.layers[p.activeLayer];
    if (!src) return;
    const layer = SF.createLayer(src.name + ' copy', p.frames);
    layer.visible = src.visible;
    layer.opacity = src.opacity;
    layer.cels = src.cels.map((c) => SF.cloneCel(c));
    p.layers.splice(p.activeLayer + 1, 0, layer);
    p.activeLayer++;
    commit(); renderAll(); toast('Layer duplicated');
  }

  function deleteLayer() {
    const p = state.project;
    if (p.layers.length <= 1) { toast('Need at least one layer', 'bad'); return; }
    p.layers.splice(p.activeLayer, 1);
    p.activeLayer = clamp(p.activeLayer, 0, p.layers.length - 1);
    commit(); renderAll(); toast('Layer deleted');
  }

  function selectLayer(i) {
    state.project.activeLayer = i;
    renderAll();
  }

  function renderLayers() {
    const p = state.project;
    el.layerList.innerHTML = '';
    // top-most layer first in the UI
    for (let i = p.layers.length - 1; i >= 0; i--) {
      const layer = p.layers[i];
      const row = document.createElement('div');
      row.className = 'layer-row' + (i === p.activeLayer ? ' active' : '') + (layer.visible ? '' : ' dim');
      row.tabIndex = 0;
      row.dataset.index = i;

      const eye = document.createElement('button');
      eye.className = 'mini-toggle' + (layer.visible ? '' : ' off');
      eye.title = layer.visible ? 'Hide layer' : 'Show layer';
      eye.setAttribute('aria-label', layer.visible ? 'Hide layer' : 'Show layer');
      eye.innerHTML = layer.visible
        ? '<svg viewBox="0 0 24 24"><path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.6"/></svg>'
        : '<svg viewBox="0 0 24 24"><path d="M3 3l18 18"/><path d="M10.6 6.2A10.9 10.9 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3.2 3.6M6.3 7.6A16.6 16.6 0 0 0 2 12s3.6 6 10 6a10.6 10.6 0 0 0 4-.8"/></svg>';
      eye.addEventListener('click', (e) => {
        e.stopPropagation();
        layer.visible = !layer.visible;
        renderAll();
      });

      const name = document.createElement('input');
      name.className = 'layer-name';
      name.value = layer.name;
      name.readOnly = true;
      name.setAttribute('aria-label', 'Layer name — double-click to rename');
      name.title = 'Double-click to rename';
      name.addEventListener('click', (e) => {
        // a single click selects the layer; a double-click starts renaming
        e.stopPropagation();
        if (name.readOnly) {
          state.project.activeLayer = i;
          renderCanvas();
          drawOverlay();
        }
      });
      // the name is read-only until renamed, so the double-click is caught here
      name.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        startRename(name, layer, i);
      });
      row.addEventListener('dblclick', (e) => {
        if (e.target === eye) return;
        e.stopPropagation();
        selectLayer(i);
        startRename(name, layer, i);
      });
      name.addEventListener('change', () => finishRename(name, layer));
      name.addEventListener('blur', () => finishRename(name, layer));
      name.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); name.blur(); }
        if (e.key === 'Escape') { name.value = layer.name; name.readOnly = true; name.blur(); }
      });

      const meta = document.createElement('span');
      meta.className = 'layer-meta';
      meta.textContent = String(i + 1).padStart(2, '0');

      row.append(eye, name, meta);
      row.addEventListener('click', () => {
        // rebuild only when another layer becomes active, so a double-click can land on the same row
        if (state.project.activeLayer === i) return;
        selectLayer(i);
      });
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter') selectLayer(i); });
      el.layerList.appendChild(row);
    }
  }

  /* ───────────────────────── frame ops ───────────────────────── */
  function goToFrame(f) {
    const p = state.project;
    p.frame = clamp(f, 0, p.frames - 1);
    state.selection = null;
    state.floating = null;
    renderAll();
  }

  function addFrame(blank = true) {
    const p = state.project;
    const at = p.frame + 1;
    p.layers.forEach((layer) => {
      layer.cels.splice(at, 0, SF.blankCel(layer));
    });
    p.frames++;
    p.frame = at;
    commit(); renderAll();
    status(blank ? 'Blank frame added' : 'Frame added');
  }

  function duplicateFrame() {
    const p = state.project;
    const at = p.frame + 1;
    p.layers.forEach((layer) => {
      const src = layer.cels[p.frame];
      layer.cels.splice(at, 0, SF.cloneCel(src));
    });
    p.frames++;
    p.frame = at;
    commit(); renderAll();
    toast('Frame duplicated');
  }

  function copyFrame() {
    const p = state.project;
    state.clipboard = {
      layers: p.layers.map((layer) => {
        const cel = layer.cels[p.frame];
        return {
          name: layer.name, visible: layer.visible, opacity: layer.opacity,
          canvas: (() => { const c = SF.util.makeCanvas(p.width, p.height); c.getContext('2d').drawImage(cel.canvas, 0, 0); return c; })(),
        };
      }),
    };
    updatePasteButton();
    toast('Frame copied');
  }

  function pasteFrame() {
    const p = state.project;
    if (!state.clipboard) { toast('Nothing copied yet', 'bad'); return; }
    const at = p.frame + 1;
    const clip = state.clipboard;
    // match by index; extra clipboard layers become new layers
    p.layers.forEach((layer, i) => {
      const src = clip.layers[i];
      const cel = SF.blankCel(layer);
      if (src) cel.ctx.drawImage(src.canvas, 0, 0);
      layer.cels.splice(at, 0, cel);
    });
    for (let i = p.layers.length; i < clip.layers.length; i++) {
      const src = clip.layers[i];
      const layer = SF.createLayer(src.name, 1);
      layer.visible = src.visible;
      layer.opacity = src.opacity;
      layer.cels = [];
      for (let f = 0; f < at; f++) layer.cels.push(SF.blankCel(layer));
      const cel = SF.blankCel(layer);
      cel.ctx.drawImage(src.canvas, 0, 0);
      layer.cels.push(cel);
      for (let f = at + 1; f < p.frames + 1; f++) layer.cels.push(SF.blankCel(layer));
      p.layers.push(layer);
    }
    p.frames++;
    p.frame = at;
    commit(); renderAll();
    toast('Frame pasted');
  }

  function updatePasteButton() {
    $('#btnPasteFrame').disabled = !state.clipboard;
  }

  function deleteFrame() {
    const p = state.project;
    if (p.frames <= 1) { toast('Can’t delete the only frame', 'bad'); return; }
    p.layers.forEach((layer) => layer.cels.splice(p.frame, 1));
    p.frames--;
    p.frame = clamp(p.frame, 0, p.frames - 1);
    commit(); renderAll();
    toast('Frame deleted');
  }

  function moveFrame(dir) {
    const p = state.project;
    const from = p.frame;
    const to = clamp(from + dir, 0, p.frames - 1);
    if (from === to) return;
    p.layers.forEach((layer) => {
      const [cel] = layer.cels.splice(from, 1);
      layer.cels.splice(to, 0, cel);
    });
    p.frame = to;
    commit(); renderAll();
  }

  function clearFrame() {
    const p = state.project;
    const layer = p.layers[p.activeLayer];
    if (!layer) return;
    layer.cels[p.frame].ctx.clearRect(0, 0, p.width, p.height);
    commit(); renderAll();
    toast('Cleared on ' + layer.name);
  }

  /* ───────────────────────── timeline render ───────────────────────── */
  let cellWidth = 42;
  const thumbCache = new WeakMap();

  function thumbFor(cel) {
    let t = thumbCache.get(cel);
    if (t) return t;
    const c = SF.util.makeCanvas(60, 34);
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.imageSmoothingQuality = 'low';
    cx.drawImage(cel.canvas, 0, 0, 60, 34);
    thumbCache.set(cel, c);
    return c;
  }

  function renderTimeline() {
    const p = state.project;
    const root = document.documentElement;
    root.style.setProperty('--cell', cellWidth + 'px');

    // ruler
    el.tlRuler.innerHTML = '';
    for (let f = 0; f < p.frames; f++) {
      const tick = document.createElement('div');
      tick.className = 'tl-tick' + (f === p.frame ? ' current' : '');
      tick.textContent = String(f + 1);
      tick.title = 'Frame ' + (f + 1);
      tick.addEventListener('click', () => goToFrame(f));
      el.tlRuler.appendChild(tick);
    }

    // rows: top layer first
    el.tlRows.innerHTML = '';
    el.tlGutter.innerHTML = '';
    for (let li = p.layers.length - 1; li >= 0; li--) {
      const layer = p.layers[li];

      const grow = document.createElement('div');
      grow.className = 'tl-gutter-row' + (li === p.activeLayer ? ' active' : '');
      grow.innerHTML = '<i class="dot"></i>';
      const nm = document.createElement('span');
      nm.textContent = layer.name;
      grow.appendChild(nm);
      grow.title = layer.name;
      grow.addEventListener('click', () => selectLayer(li));
      el.tlGutter.appendChild(grow);

      const row = document.createElement('div');
      row.className = 'tl-row';
      row.dataset.layer = li;
      for (let f = 0; f < p.frames; f++) {
        const cell = document.createElement('div');
        cell.className = 'tl-cell' + (f === p.frame ? ' current' : '');
        cell.dataset.frame = f;
        cell.title = layer.name + ' · frame ' + (f + 1);
        const cel = layer.cels[f];
        const thumb = thumbFor(cel);
        cell.appendChild(thumb);
        cell.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          state.project.activeLayer = li;
          goToFrame(f);
        });
        row.appendChild(cell);
      }
      el.tlRows.appendChild(row);
    }

    updatePlayhead();
    $('#frameCount').textContent = p.frames + (p.frames === 1 ? ' frame' : ' frames');
  }

  function updatePlayhead() {
    const p = state.project;
    const x = p.frame * cellWidth + cellWidth / 2;
    el.tlPlayhead.style.display = 'block';
    el.tlPlayhead.style.left = (x - 1) + 'px';
    // keep the current frame in view
    const sc = el.tlScroll;
    const left = x - sc.clientWidth / 2;
    if (x < sc.scrollLeft + 24 || x > sc.scrollLeft + sc.clientWidth - 24) {
      sc.scrollTo({ left: Math.max(0, left), behavior: state.playing ? 'auto' : 'smooth' });
    }
  }

  /* ───────────────────────── full render ───────────────────────── */
  function renderAll() {
    renderCanvas();
    renderLayers();
    renderTimeline();
    updateToolUI();
  }

  /* ───────────────────────── palette ───────────────────────── */
  function renderPalette() {
    el.palette.innerHTML = '';
    state.project.palette.forEach((c) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.style.setProperty('--c', c);
      b.title = c;
      b.setAttribute('aria-label', 'Colour ' + c);
      b.addEventListener('click', () => setColor(c));
      el.palette.appendChild(b);
    });
    renderRecent();
  }
  function renderRecent() {
    el.swatches.innerHTML = '';
    state.recent.slice(0, 6).forEach((c) => {
      const b = document.createElement('button');
      b.className = 'swatch';
      b.style.setProperty('--c', c);
      b.title = c;
      b.setAttribute('aria-label', 'Recent colour ' + c);
      b.addEventListener('click', () => setColor(c));
      el.swatches.appendChild(b);
    });
  }
  function setColor(c) {
    state.color = c;
    $('#primaryColor').value = c;
    $('#colorMain').value = c;
    state.recent = [c, ...state.recent.filter((x) => x !== c)].slice(0, 6);
    renderRecent();
    syncWheelToColor();
  }

  /* Point the wheel and its lightness slider at the current colour. */
  function syncWheelToColor() {
    const hsv = hexToHsv(state.color);
    wheel.value = hsv.v;
    if ($('#colorWheel')) {
      paintSlider();
      positionHover();
    }
  }

  /* ───────────────────────── pointer input ───────────────────────── */
  const pointer = {
    active: false, id: null, last: null, start: null, shift: false, alt: false,
    prevPts: [], preview: null,
  };

  function toCanvasPt(e) {
    const r = el.cvMain.getBoundingClientRect();
    const p = state.project;
    return {
      x: ((e.clientX - r.left) / r.width) * p.width,
      y: ((e.clientY - r.top) / r.height) * p.height,
    };
  }

  function smoothPoint(raw) {
    // exponential smoothing for a stable hand-drawn line
    const k = 0.55 + 0.4 * (1 - state.smoothing / 10);
    if (!pointer.last) return raw;
    const nx = pointer.last.x + (raw.x - pointer.last.x) * k;
    const ny = pointer.last.y + (raw.y - pointer.last.y) * k;
    return { x: nx, y: ny };
  }

  function brushOpts(color, size, alpha) {
    return {
      strokeStyle: color, fillStyle: color,
      globalAlpha: alpha, lineWidth: size,
      lineCap: 'round', lineJoin: 'round',
    };
  }

  function stampDot(ctx, pt, size, opts) {
    SF.drawDot(ctx, pt.x, pt.y, size, opts);
  }

  function strokeSegment(ctx, a, b, size, opts) {
    SF.drawLine(ctx, a, b, size, opts);
    // fill gaps between widely spaced samples
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d > size * 0.5) {
      const steps = Math.ceil(d / Math.max(1, size * 0.35));
      for (let i = 1; i < steps; i++) {
        const t = i / steps;
        stampDot(ctx, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, size, opts);
      }
    }
  }

  el.cvMain.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerUp);

  function onPointerDown(e) {
    if (e.button !== 0 && e.button !== 2) return;
    const p = state.project;
    el.cvMain.setPointerCapture(e.pointerId);
    pointer.active = true;
    pointer.id = e.pointerId;
    pointer.shift = e.shiftKey;
    pointer.alt = e.altKey;
    const pt = toCanvasPt(e);
    pointer.start = pt;
    pointer.last = null;

    const layer = p.layers[p.activeLayer];
    if (layer && layer.locked && !['select', 'lasso', 'eyedropper', 'pan'].includes(state.tool)) {
      toast('Layer is locked', 'bad');
      pointer.active = false;
      return;
    }

    switch (state.tool) {
      case 'pan':
        pointer.panStart = { x: e.clientX, y: e.clientY, px: state.pan.x, py: state.pan.y };
        el.stage.classList.add('panning');
        break;

      case 'eyedropper': {
        const c = pickColorAt(pt);
        if (c) { setColor(c); toast('Picked ' + c); }
        pointer.active = false;
        break;
      }

      case 'fill': {
        const cel = SF.activeCel(p);
        const color = e.button === 2 && settings.rightAlt ? state.altColor : state.color;
        const changed = SF.floodFill(cel, pt.x, pt.y, color, {
          tolerance: state.tolerance, closeGaps: state.closeGaps,
        });
        if (changed) { commit(); requestRender(); status('Filled'); }
        pointer.active = false;
        break;
      }

      case 'select': {
        beginSelect(pt, e);
        break;
      }

      case 'lasso': {
        beginLasso(pt, e);
        break;
      }

      case 'brush':
      case 'pencil': {
        const cel = SF.activeCel(p);
        const color = e.button === 2 && settings.rightAlt ? state.altColor : state.color;
        const size = state.tool === 'pencil' ? Math.max(1, state.size * 0.25) : state.size;
        const opts = brushOpts(color, size, state.opacity);
        const smooth = state.tool === 'brush' ? state.smoothing : 0;
        // snapshot the cel before the stroke so one undo removes the whole stroke
        pointer.strokeBase = SF.cloneCel(cel);
        pointer.cel = cel;
        pointer.opts = opts;
        pointer.size = size;
        pointer.smooth = smooth;
        pointer.last = pt;
        stampDot(cel.ctx, pt, size, opts);
        requestRender();
        break;
      }

      case 'line':
      case 'rect':
      case 'ellipse': {
        const cel = SF.activeCel(p);
        const color = e.button === 2 && settings.rightAlt ? state.altColor : state.color;
        pointer.opts = brushOpts(color, state.size, state.opacity);
        pointer.base = SF.util.makeCanvas(p.width, p.height);
        pointer.base.getContext('2d').drawImage(cel.canvas, 0, 0);
        pointer.drawing = true;
        requestRender();
        break;
      }

      default:
        pointer.active = false;
    }
    if (e.button === 2) e.preventDefault();
  }

  function onPointerMove(e) {
    const p = state.project;
    const pt = toCanvasPt(e);
    status(formatPos(pt));
    if (!pointer.active || pointer.id !== e.pointerId) return;

    if (state.tool === 'pan') {
      state.pan.x = pointer.panStart.px + (e.clientX - pointer.panStart.x);
      state.pan.y = pointer.panStart.py + (e.clientY - pointer.panStart.y);
      applyZoom();
      return;
    }

    if (state.tool === 'select') { moveSelect(pt, e); return; }
    if (state.tool === 'lasso') { moveLasso(pt); return; }

    if (state.tool === 'brush' || state.tool === 'pencil') {
      const cel = SF.activeCel(p);
      const raw = pt;
      let target = raw;
      if (pointer.smooth > 0) {
        const k = 0.55 + 0.4 * (1 - pointer.smooth / 10);
        target = {
          x: pointer.last.x + (raw.x - pointer.last.x) * k,
          y: pointer.last.y + (raw.y - pointer.last.y) * k,
        };
      }
      if (pointer.last) strokeSegment(cel.ctx, pointer.last, target, pointer.size, pointer.opts);
      else stampDot(cel.ctx, target, pointer.size, pointer.opts);
      pointer.last = target;
      pointer.moved = true;
      requestRender();
      return;
    }

    if (pointer.drawing) {
      const cel = SF.activeCel(p);
      cel.ctx.clearRect(0, 0, p.width, p.height);
      cel.ctx.drawImage(pointer.base, 0, 0);
      let end = pt;
      if (pointer.shift) {
        // constrain: line to 45°, rect to square, ellipse to circle
        const dx = pt.x - pointer.start.x, dy = pt.y - pointer.start.y;
        if (state.tool === 'line') {
          const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
          const len = Math.hypot(dx, dy);
          end = { x: pointer.start.x + Math.cos(ang) * len, y: pointer.start.y + Math.sin(ang) * len };
        } else {
          const m = Math.max(Math.abs(dx), Math.abs(dy));
          end = { x: pointer.start.x + Math.sign(dx || 1) * m, y: pointer.start.y + Math.sign(dy || 1) * m };
        }
      }
      pointer.end = end;
      SF.paintShape(cel.ctx, state.tool, pointer.start, end, {
        color: pointer.opts.strokeStyle, opacity: state.opacity, filled: state.filled,
      }, state.size, state.opacity);
      requestRender();
    }
  }

  function onPointerUp(e) {
    if (!pointer.active || pointer.id !== e.pointerId) return;
    pointer.active = false;
    el.stage.classList.remove('panning');
    const tool = state.tool;
    if (tool === 'brush' || tool === 'pencil') {
      // The stroke was drawn live; rebuild it on a clean copy so that a single
      // undo removes the whole stroke rather than the last sampled segment.
      const cel = pointer.cel;
      if (cel && pointer.strokeBase) {
        const live = SF.cloneCel(cel);
        cel.ctx.clearRect(0, 0, cel.canvas.width, cel.canvas.height);
        cel.ctx.drawImage(pointer.strokeBase.canvas, 0, 0);
        pointer.strokeBase = null;
        commit();                       // history now holds the clean, pre-stroke frame
        cel.ctx.clearRect(0, 0, cel.canvas.width, cel.canvas.height);
        cel.ctx.drawImage(live.canvas, 0, 0);
        undo.replaceTop(snapshot());    // that history entry is the finished stroke
      }
      pointer.cel = null;
      requestRender();
      status('Drawn');
    } else if (pointer.drawing) {
      commit();
      requestRender();
      status('Shape drawn');
    }
    if (tool === 'select') endSelect();
    if (tool === 'lasso') endLasso();
    pointer.drawing = false;
    pointer.base = null;
    pointer.last = null;
  }

  function formatPos(pt) {
    const layer = state.project.layers[state.project.activeLayer];
    return 'x ' + Math.round(pt.x) + '  y ' + Math.round(pt.y) +
      '  ·  ' + (layer ? layer.name : '—') + '  ·  frame ' + (state.project.frame + 1);
  }

  function pickColorAt(pt) {
    const p = state.project;
    const cel = SF.activeCel(p);
    if (!cel) return null;
    const x = clamp(Math.floor(pt.x), 0, p.width - 1);
    const y = clamp(Math.floor(pt.y), 0, p.height - 1);
    const d = cel.ctx.getImageData(x, y, 1, 1).data;
    if (d[3] === 0) return null;
    return SF.util.rgbToHex(d[0], d[1], d[2]);
  }


  /* ───────────────────────── lasso ───────────────────────── */
  /* Points are stored in canvas space; the mask is a polygon. */
  function lassoPath() { return state.lasso || []; }

  function lassoBounds(pts) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    pts.forEach((q) => {
      if (q.x < minX) minX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.x > maxX) maxX = q.x;
      if (q.y > maxY) maxY = q.y;
    });
    return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
  }

  function pointInPolygon(px, py, pts) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  /* Cut the polygon's pixels out of the cel into a floating buffer. */
  function cutLasso(cel, pts, copy) {
    const b = lassoBounds(pts);
    const bx = Math.floor(b.x) - 1, by = Math.floor(b.y) - 1;
    const bw = Math.ceil(b.w) + 2, bh = Math.ceil(b.h) + 2;
    const buf = SF.util.makeCanvas(bw, bh);
    const bctx = buf.getContext('2d', { willReadFrequently: true });
    // clip to the polygon, then draw the cel through the clip
    bctx.save();
    bctx.beginPath();
    pts.forEach((q, i) => (i ? bctx.lineTo(q.x - bx, q.y - by) : bctx.moveTo(q.x - bx, q.y - by)));
    bctx.closePath();
    bctx.clip();
    bctx.drawImage(cel.canvas, -bx, -by);
    bctx.restore();
    if (!copy) {
      // erase the same area from the cel
      cel.ctx.save();
      cel.ctx.globalCompositeOperation = 'destination-out';
      cel.ctx.beginPath();
      pts.forEach((q, i) => (i ? cel.ctx.lineTo(q.x, q.y) : cel.ctx.moveTo(q.x, q.y)));
      cel.ctx.closePath();
      cel.ctx.fill();
      cel.ctx.restore();
    }
    return { canvas: buf, ctx: bctx, w: bw, h: bh, x: bx, y: by };
  }

  function beginLasso(pt, e) {
    const cel = SF.activeCel(state.project);
    if (!cel) return;
    const pts = state.lasso;
    const b = pts.length > 2 ? lassoBounds(pts) : null;
    const inside = b && pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h
      && pointInPolygon(pt.x, pt.y, pts);

    if (inside) {
      const buf = cutLasso(cel, pts, e.altKey);
      state.floating = { canvas: buf.canvas, ctx: buf.ctx, w: buf.w, h: buf.h, x: buf.x, y: buf.y, poly: pts };
      pointer.floating = true;
      pointer.offset = { x: pt.x - buf.x, y: pt.y - buf.y };
      requestRender();
      return;
    }
    if (state.floating) dropFloating();
    state.lasso = [{ x: pt.x, y: pt.y }];
    pointer.lassoing = true;
    requestRender();
  }

  function moveLasso(pt) {
    if (pointer.floating && state.floating) {
      const f = state.floating;
      const nx = pt.x - pointer.offset.x;
      const ny = pt.y - pointer.offset.y;
      const dx = nx - f.x, dy = ny - f.y;
      f.x = nx; f.y = ny;
      state.lasso = state.lasso.map((q) => ({ x: q.x + dx, y: q.y + dy }));
      requestRender();
      return;
    }
    if (pointer.lassoing) {
      const pts = state.lasso;
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 1.5) {
        pts.push({ x: pt.x, y: pt.y });
        requestRender();
      }
    }
  }

  function endLasso() {
    const cel = SF.activeCel(state.project);
    if (pointer.floating && state.floating) {
      const f = state.floating;
      cel.ctx.drawImage(f.canvas, Math.round(f.x), Math.round(f.y));
      const snapX = Math.round(f.x) - f.x, snapY = Math.round(f.y) - f.y;
      if (snapX || snapY) state.lasso = state.lasso.map((q) => ({ x: q.x + snapX, y: q.y + snapY }));
      state.floating = null;
      pointer.floating = false;
      commit();
      requestRender();
      status('Moved selection');
      return;
    }
    if (pointer.lassoing) {
      pointer.lassoing = false;
      if (state.lasso.length < 4) state.lasso = [];
      requestRender();
      if (state.lasso.length) status('Lasso selection — drag inside it to move');
    }
  }

  function dropLasso() {
    const cel = SF.activeCel(state.project);
    if (state.floating && cel) {
      cel.ctx.drawImage(state.floating.canvas, Math.round(state.floating.x), Math.round(state.floating.y));
      commit();
    }
    state.floating = null;
    pointer.floating = false;
    state.lasso = [];
    requestRender();
  }

  function lassoSelectAll() {
    const b = SF.contentBounds(SF.activeCel(state.project));
    if (!b) { toast('Nothing to select on this layer', 'bad'); return; }
    state.lasso = [
      { x: b.x, y: b.y }, { x: b.x + b.w, y: b.y },
      { x: b.x + b.w, y: b.y + b.h }, { x: b.x, y: b.y + b.h },
    ];
    requestRender();
  }

  /* ───────────────────────── selection / move ───────────────────────── */
  function beginSelect(pt, e) {
    const p = state.project;
    const cel = SF.activeCel(p);
    if (!cel) return;
    const s = state.selection;
    const inside = s && pt.x >= s.x && pt.x <= s.x + s.w && pt.y >= s.y && pt.y <= s.y + s.h;

    if (inside) {
      // start dragging the selected pixels
      const buf = SF.cutRect(cel, s);
      if (e.altKey) {
        // alt-drag copies: put the pixels back, drag a duplicate
        cel.ctx.drawImage(buf.canvas, s.x, s.y);
      }
      state.floating = { canvas: buf.canvas, ctx: buf.ctx, w: buf.w, h: buf.h, x: s.x, y: s.y };
      pointer.floating = true;
      pointer.offset = { x: pt.x - s.x, y: pt.y - s.y };
      state.selection = { x: s.x, y: s.y, w: s.w, h: s.h };
      requestRender();
      return;
    }

    // new marquee
    if (state.floating) { dropFloating(); }
    pointer.marquee = { x: pt.x, y: pt.y, w: 0, h: 0 };
    state.selection = { x: pt.x, y: pt.y, w: 0, h: 0 };
    drawOverlay();
  }

  function moveSelect(pt, e) {
    const p = state.project;
    if (pointer.floating && state.floating) {
      state.floating.x = pt.x - pointer.offset.x;
      state.floating.y = pt.y - pointer.offset.y;
      state.selection = { x: state.floating.x, y: state.floating.y, w: state.floating.w, h: state.floating.h };
      requestRender();
      return;
    }
    if (pointer.marquee) {
      const m = pointer.marquee;
      const x = Math.min(m.x, pt.x), y = Math.min(m.y, pt.y);
      const w = Math.abs(pt.x - m.x), h = Math.abs(pt.y - m.y);
      state.selection = { x, y, w, h };
      drawOverlay();
    }
  }

  function endSelect() {
    const p = state.project;
    const cel = SF.activeCel(p);
    if (pointer.floating && state.floating) {
      const f = state.floating;
      cel.ctx.drawImage(f.canvas, Math.round(f.x), Math.round(f.y));
      state.floating = null;
      pointer.floating = false;
      state.selection = { x: Math.round(f.x), y: Math.round(f.y), w: f.w, h: f.h };
      commit();
      requestRender();
      status('Moved selection');
      return;
    }
    if (pointer.marquee) {
      const s = state.selection;
      pointer.marquee = null;
      if (!s || s.w < 2 || s.h < 2) {
        state.selection = null;
      } else {
        state.selection = {
          x: Math.round(s.x), y: Math.round(s.y),
          w: Math.round(s.w), h: Math.round(s.h),
        };
      }
      drawOverlay();
    }
  }

  function dropFloating() {
    const p = state.project;
    const cel = SF.activeCel(p);
    if (state.floating && cel) {
      cel.ctx.drawImage(state.floating.canvas, Math.round(state.floating.x), Math.round(state.floating.y));
      commit();
    }
    state.floating = null;
    pointer.floating = false;
    state.selection = null;
    requestRender();
  }

  function selectAll() {
    const b = SF.contentBounds(SF.activeCel(state.project));
    if (!b) { toast('Nothing to select on this layer', 'bad'); return; }
    state.selection = b;
    drawOverlay();
  }

  function clearSelection() {
    if (state.floating) dropFloating();
    state.selection = null;
    drawOverlay();
  }

  /* ───────────────────────── tools & options UI ───────────────────────── */
  function setTool(tool) {
    if (state.floating && tool !== 'select') {
      if (state.lasso.length && tool !== 'lasso') dropLasso(); else dropFloating();
    }
    state.tool = tool;
    el.stage.dataset.tool = tool;
    updateToolUI();
  }

  function updateToolUI() {
    $$('.tool[data-tool]').forEach((b) => {
      const on = b.dataset.tool === state.tool;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    $$('.opt-group[data-for]').forEach((g) => {
      const list = g.dataset.for.split(' ');
      g.hidden = !list.includes(state.tool);
    });
  }

  $$('.tool[data-tool]').forEach((b) => {
    b.addEventListener('click', () => setTool(b.dataset.tool));
  });

  $('#sizeRange').addEventListener('input', (e) => {
    state.size = +e.target.value;
    $('#sizeOut').textContent = state.size;
  });
  $('#opacityRange').addEventListener('input', (e) => {
    state.opacity = +e.target.value / 100;
    $('#opacityOut').textContent = e.target.value;
  });
  $('#stabRange').addEventListener('input', (e) => {
    state.smoothing = +e.target.value;
    $('#stabOut').textContent = e.target.value;
  });
  $('#tolRange').addEventListener('input', (e) => {
    state.tolerance = +e.target.value;
    $('#tolOut').textContent = e.target.value;
  });
  $('#fillGaps').addEventListener('change', (e) => { state.closeGaps = e.target.checked; });
  $('#shapeFilled').addEventListener('change', (e) => { state.filled = e.target.checked; });

  $('#primaryColor').addEventListener('input', (e) => setColor(e.target.value));
  $('#colorMain').addEventListener('input', (e) => setColor(e.target.value));
  $('#secondaryColor').addEventListener('input', (e) => {
    state.altColor = e.target.value;
    $('#colorAlt').value = e.target.value;
  });
  $('#colorAlt').addEventListener('input', (e) => {
    state.altColor = e.target.value;
    $('#secondaryColor').value = e.target.value;
  });
  $('#btnSwap').addEventListener('click', () => {
    const a = state.color;
    setColor(state.altColor);
    state.altColor = a;
    $('#secondaryColor').value = a;
    $('#colorAlt').value = a;
  });
  $('#btnResetPalette').addEventListener('click', () => {
    state.project.palette = SF.createProject().palette;
    renderPalette();
    toast('Palette reset');
  });

  /* ───────────────────────── onion controls ───────────────────────── */
  $('#onionToggle').addEventListener('change', (e) => {
    state.project.onion.on = e.target.checked;
    renderOnion();
    status('Onion skin ' + (e.target.checked ? 'on' : 'off'));
  });
  $('#onionBefore').addEventListener('input', (e) => {
    state.project.onion.before = clamp(+e.target.value || 0, 0, 5);
    renderOnion();
  });
  $('#onionAfter').addEventListener('input', (e) => {
    state.project.onion.after = clamp(+e.target.value || 0, 0, 5);
    renderOnion();
  });
  $('#onionOpacity').addEventListener('input', (e) => {
    state.project.onion.opacity = +e.target.value / 100;
    $('#onionOpacityOut').textContent = e.target.value;
    renderOnion();
  });

  /* ───────────────────────── playback ───────────────────────── */
  let playTimer = null;
  function togglePlay() {
    if (state.playing) stopPlay();
    else startPlay();
  }
  function startPlay() {
    const p = state.project;
    state.playing = true;
    $('#btnPlay').classList.add('is-playing');
    $('#btnPlay').setAttribute('aria-label', 'Pause');
    $('#btnPlay').title = 'Pause (Space)';
    const delay = 1000 / Math.max(1, p.fps);
    playTimer = setInterval(() => {
      const proj = state.project;
      if (proj.frame >= proj.frames - 1) {
        if (state.loop) proj.frame = 0;
        else { stopPlay(); return; }
      } else {
        proj.frame++;
      }
      state.selection = null;
      renderCanvas();
      updateTimelineCursor();
    }, delay);
  }
  function stopPlay() {
    state.playing = false;
    clearInterval(playTimer);
    playTimer = null;
    $('#btnPlay').classList.remove('is-playing');
    $('#btnPlay').setAttribute('aria-label', 'Play');
    $('#btnPlay').title = 'Play / pause (Space)';
    renderTimeline();
  }
  function updateTimelineCursor() {
    const p = state.project;
    $$('.tl-tick').forEach((t, i) => t.classList.toggle('current', i === p.frame));
    $$('.tl-cell.current').forEach((c) => c.classList.remove('current'));
    $$('.tl-row').forEach((row) => {
      const cell = row.children[p.frame];
      if (cell) cell.classList.add('current');
    });
    updatePlayhead();
  }

  $('#btnPlay').addEventListener('click', togglePlay);
  $('#btnLoop').addEventListener('click', () => {
    state.loop = !state.loop;
    $('#btnLoop').setAttribute('aria-pressed', String(state.loop));
    toast('Loop ' + (state.loop ? 'on' : 'off'));
  });
  $('#fpsInput').addEventListener('change', (e) => {
    const v = clamp(parseInt(e.target.value, 10) || 12, 1, 60);
    e.target.value = v;
    state.project.fps = v;
    if (state.playing) { stopPlay(); startPlay(); }
  });

  /* ───────────────────────── frame buttons ───────────────────────── */
  $('#btnAddFrame').addEventListener('click', () => addFrame(true));
  $('#btnDupFrame').addEventListener('click', duplicateFrame);
  $('#btnCopyFrame').addEventListener('click', copyFrame);
  $('#btnPasteFrame').addEventListener('click', pasteFrame);
  $('#btnDelFrame').addEventListener('click', deleteFrame);
  $('#btnClearFrame').addEventListener('click', clearFrame);
  $('#btnMoveFrameLeft').addEventListener('click', () => moveFrame(-1));
  $('#btnMoveFrameRight').addEventListener('click', () => moveFrame(1));
  $('#btnFitTimeline').addEventListener('click', () => {
    const avail = el.tlScroll.clientWidth - 8;
    const p = state.project;
    cellWidth = clamp(Math.floor(avail / Math.max(1, p.frames)), 14, 72);
    renderTimeline();
  });

  $('#btnAddLayer').addEventListener('click', addLayer);
  $('#btnDupLayer').addEventListener('click', duplicateLayer);
  $('#btnDelLayer').addEventListener('click', deleteLayer);

  $('#btnUndo').addEventListener('click', undoStep);
  $('#btnRedo').addEventListener('click', redoStep);

  /* ───────────────────────── zoom buttons ───────────────────────── */
  $('#btnZoomIn').addEventListener('click', () => setZoom(state.zoom * 1.25));
  $('#btnZoomOut').addEventListener('click', () => setZoom(state.zoom / 1.25));
  $('#btnZoomFit').addEventListener('click', () => { state.pan = { x: 0, y: 0 }; fitStage(); });

  /* ───────────────────────── keyboard ───────────────────────── */
  const KEY_TOOLS = {
    a: 'lasso',
    b: 'brush', n: 'pencil', e: 'eraser', f: 'fill', l: 'line',
    r: 'rect', o: 'ellipse', v: 'select', i: 'eyedropper', h: 'pan',
  };

  window.addEventListener('keydown', (e) => {
    const t = e.target;
    const typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (typing) return;
    const meta = e.metaKey || e.ctrlKey;

    if (meta) {
      switch (e.key.toLowerCase()) {
        case 'z':
          e.preventDefault();
          e.shiftKey ? redoStep() : undoStep();
          return;
        case 's': e.preventDefault(); saveProject(); return;
        case 'e': e.preventDefault(); downloadProjectFile(); return;
        case 'd': e.preventDefault(); duplicateFrame(); return;
        case 'c': e.preventDefault(); copyFrame(); return;
        case 'v': e.preventDefault(); pasteFrame(); return;
        case 'a': e.preventDefault(); selectAll(); return;
        case 'enter': e.preventDefault(); addFrame(true); return;
        default: return;
      }
    }

    switch (e.key) {
      case ' ': e.preventDefault(); togglePlay(); return;
      case 'ArrowLeft': e.preventDefault(); goToFrame(state.project.frame - 1); return;
      case 'ArrowRight': e.preventDefault(); goToFrame(state.project.frame + 1); return;
      case 'Home': e.preventDefault(); goToFrame(0); return;
      case 'End': e.preventDefault(); goToFrame(state.project.frames - 1); return;
      case 'Backspace':
      case 'Delete': e.preventDefault(); deleteFrame(); return;
      case 'Escape': if (state.lasso.length) { dropLasso(); drawOverlay(); } else clearSelection(); return;
      case 'x': case 'X':
        $('#btnSwap').click(); return;
      case '[': state.size = clamp(state.size - 1, 1, 64); syncSize(); return;
      case ']': state.size = clamp(state.size + 1, 1, 64); syncSize(); return;
      case '+': case '=': setZoom(state.zoom * 1.2); return;
      case '-': case '_': setZoom(state.zoom / 1.2); return;
      case '0': state.pan = { x: 0, y: 0 }; fitStage(); return;
      case 'k': $('#onionToggle').click(); return;
      default: break;
    }
    const tool = KEY_TOOLS[e.key.toLowerCase()];
    if (tool && !e.altKey) setTool(tool);
  });

  function syncSize() {
    $('#sizeRange').value = state.size;
    $('#sizeOut').textContent = state.size;
  }



  /* ───────────────────────── import an image ───────────────────────── */
  function importImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        const p = state.project;
        const scale = Math.min(1, p.width / img.naturalWidth, p.height / img.naturalHeight);
        const w = Math.max(1, Math.round(img.naturalWidth * scale));
        const h = Math.max(1, Math.round(img.naturalHeight * scale));
        const x = Math.round((p.width - w) / 2);
        const y = Math.round((p.height - h) / 2);
        const layer = SF.createLayer(file.name.replace(/\.[^.]+$/, '').slice(0, 24) || 'Image', 1);
        p.layers.splice(p.activeLayer + 1, 0, layer);
        SF.syncCels(p);
        const cel = layer.cels[p.frame];
        cel.ctx.imageSmoothingQuality = 'high';
        cel.ctx.drawImage(img, x, y, w, h);
        p.activeLayer = p.layers.indexOf(layer);
        commit();
        renderAll();
        status('Imported ' + file.name);
        toast('Image added on its own layer', 'good');
        resolve();
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
      img.src = url;
    });
  }

  $('#btnImportImage').addEventListener('click', () => $('#imageInput').click());
  $('#imageInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      await loaderRun('Importing ' + file.name, async (report) => {
        report(40);
        await importImage(file);
        report(95);
      });
    } catch (err) {
      console.warn(err);
      toast('Could not import that image', 'bad');
    }
  });

  /* ───────────────────────── colour wheel ───────────────────────── */
  /* Hue runs around the rim. Wheel mode: saturation grows outward from the
     centre. Triangle mode: an equilateral triangle fills the rim and its
     corners are the three primaries — saturation grows outward from the
     middle of the triangle. Both modes share the same behaviour: a click
     anywhere inside the active shape picks that colour, and the
     white → colour → black slider below sets lightness for either. */
  const wheelEl = {
    canvas: $('#colorWheel'),
    hover: $('#wheelHover'),
    slider: $('#wheelSlider'),
    knob: $('#wheelSliderKnob'),
  };
  const wheel = {
    mode: 'wheel',        // 'wheel' | 'triangle'
    value: 1,             // lightness of the picked colour, 0..1
    dragging: false,
    draggingSlider: false,
    lastCss: { x: 0, y: 0, set: false },
    cssSize: 196,
  };

  function hsvToRgb(h, s, v) {
    h = ((h % 360) + 360) % 360;
    const c = v * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
  }
  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let h = 0;
    if (d) {
      if (max === r) h = 60 * (((g - b) / d) % 6);
      else if (max === g) h = 60 * ((b - r) / d + 2);
      else h = 60 * ((r - g) / d + 4);
    }
    return { h: (h + 360) % 360, s: max ? d / max : 0, v: max };
  }
  function hsvToHex(h, s, v) {
    const [r, g, b] = hsvToRgb(h, s, v);
    return '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('');
  }
  function hexToHsv(hex) {
    const m = /^#?([\da-f]{6})$/i.exec(hex || '');
    if (!m) return { h: 0, s: 0, v: 1 };
    const n = parseInt(m[1], 16);
    return rgbToHsv((n >> 16) & 255, (n >> 8) & 255, n & 255);
  }

  /* The triangle's three corners, relative to the wheel's centre. */
  function triangleCorners(R) {
    const r = R * 0.94;                       // just inside the rim
    return [
      { x: 0, y: -r },                        // top — red
      { x: r * Math.cos(Math.PI / 6), y: r * Math.sin(Math.PI / 6) },   // lower right
      { x: -r * Math.cos(Math.PI / 6), y: r * Math.sin(Math.PI / 6) },  // lower left
    ];
  }

  function pointInTriangle(px, py, a, b, c) {
    const d1 = (px - b.x) * (a.y - b.y) - (a.x - b.x) * (py - b.y);
    const d2 = (px - c.x) * (b.y - c.y) - (b.x - c.x) * (py - c.y);
    const d3 = (px - a.x) * (c.y - a.y) - (c.x - a.x) * (py - a.y);
    const neg = d1 < 0 || d2 < 0 || d3 < 0;
    const pos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(neg && pos);
  }

  /* Saturation 0 at the triangle's centre, 1 at its edges. */
  function triangleSaturation(dx, dy, R) {
    const c = triangleCorners(R);
    const cx = (c[0].x + c[1].x + c[2].x) / 3;
    const cy = (c[0].y + c[1].y + c[2].y) / 3;
    const inradius = R * 0.94 / 2;            // distance from centre to an edge
    return Math.min(1, Math.hypot(dx - cx, dy - cy) / inradius);
  }

  /* Draw the wheel at its CSS size, honouring the current mode. */
  function drawWheel() {
    const cv = wheelEl.canvas;
    if (!cv) return;
    const cssSize = cv.clientWidth || wheel.cssSize || 196;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const px = Math.round(cssSize * dpr);
    if (cv.width !== px || cv.height !== px) { cv.width = px; cv.height = px; }
    wheel.cssSize = cssSize;
    const ctx = cv.getContext('2d');
    const R = cssSize / 2;
    const tri = triangleCorners(R);
    const img = ctx.createImageData(px, px);
    const d = img.data;
    for (let y = 0; y < px; y++) {
      for (let x = 0; x < px; x++) {
        const dx = (x + 0.5) / dpr - R;
        const dy = (y + 0.5) / dpr - R;
        const i = (y * px + x) * 4;
        let ang = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
        if (ang < 0) ang += 360;
        let sat;
        if (wheel.mode === 'triangle') {
          if (!pointInTriangle(dx, dy, tri[0], tri[1], tri[2])) { d[i + 3] = 0; continue; }
          sat = triangleSaturation(dx, dy, R);
        } else {
          const dist = Math.hypot(dx, dy);
          if (dist > R) { d[i + 3] = 0; continue; }
          sat = Math.min(1, dist / R);
        }
        const rgb = hsvToRgb(ang, sat, 1);
        d[i] = rgb[0]; d[i + 1] = rgb[1]; d[i + 2] = rgb[2]; d[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    paintSlider();
    positionHover();
  }

  /* Pick the colour under a point in the wheel. Returns false outside the shape. */
  function pickFromWheel(clientX, clientY) {
    const r = wheelEl.canvas.getBoundingClientRect();
    const R = r.width / 2;
    const dx = clientX - r.left - R;
    const dy = clientY - r.top - R;
    const tri = triangleCorners(R);
    let ang = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    if (ang < 0) ang += 360;
    let sat;
    if (wheel.mode === 'triangle') {
      if (!pointInTriangle(dx, dy, tri[0], tri[1], tri[2])) return false;
      sat = triangleSaturation(dx, dy, R);
    } else {
      const dist = Math.hypot(dx, dy);
      if (dist > R) return false;
      sat = Math.min(1, dist / R);
    }
    wheel.lastCss = { x: dx + R, y: dy + R, set: true };
    setColor(hsvToHex(ang, sat, wheel.value));
    positionHover();
    return true;
  }

  function positionHover() {
    const hov = wheelEl.hover;
    if (!hov) return;
    hov.hidden = !wheel.lastCss.set;
    if (hov.hidden) return;
    hov.style.left = wheel.lastCss.x + 'px';
    hov.style.top = wheel.lastCss.y + 'px';
    hov.style.background = state.color;
  }

  /* White → hue → black slider under the wheel. */
  function paintSlider() {
    const s = wheelEl.slider;
    if (!s) return;
    const hsv = hexToHsv(state.color);
    const mid = hsvToHex(hsv.h, Math.max(hsv.s, 0.85), 1);
    s.style.setProperty('--sw-mid', mid);
    const pos = Math.round((1 - wheel.value) * 100);
    wheelEl.knob.style.left = (100 - pos) + '%';
    s.setAttribute('aria-valuenow', String(pos));
  }

  function setWheelValue(v) {
    wheel.value = Math.max(0, Math.min(1, v));
    const hsv = hexToHsv(state.color);
    setColor(hsvToHex(hsv.h, hsv.s, Math.max(0, wheel.value)));
  }

  function sliderFromEvent(e) {
    const r = wheelEl.slider.getBoundingClientRect();
    const t = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    setWheelValue(1 - t);
  }

  wheelEl.canvas.addEventListener('pointerdown', (e) => {
    wheel.dragging = true;
    wheelEl.canvas.setPointerCapture(e.pointerId);
    pickFromWheel(e.clientX, e.clientY);
  });
  wheelEl.canvas.addEventListener('pointermove', (e) => {
    if (wheel.dragging) pickFromWheel(e.clientX, e.clientY);
  });
  wheelEl.canvas.addEventListener('pointerup', (e) => {
    wheel.dragging = false;
    try { wheelEl.canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });
  wheelEl.canvas.addEventListener('pointercancel', () => { wheel.dragging = false; });

  wheelEl.slider.addEventListener('pointerdown', (e) => {
    wheel.draggingSlider = true;
    wheelEl.slider.setPointerCapture(e.pointerId);
    sliderFromEvent(e);
  });
  wheelEl.slider.addEventListener('pointermove', (e) => { if (wheel.draggingSlider) sliderFromEvent(e); });
  wheelEl.slider.addEventListener('pointerup', (e) => {
    wheel.draggingSlider = false;
    try { wheelEl.slider.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });
  wheelEl.slider.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); setWheelValue(wheel.value - 0.05); }
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); setWheelValue(wheel.value + 0.05); }
  });

  $$('#wheelMode .seg').forEach((b) => {
    b.addEventListener('click', () => {
      wheel.mode = b.dataset.mode;
      $$('#wheelMode .seg').forEach((x) => {
        const on = x === b;
        x.classList.toggle('on', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      wheel.lastCss.set = false;
      $('#colorWheel').parentElement.classList.toggle('mode-wheel', wheel.mode === 'wheel');
      $('#colorWheel').parentElement.classList.toggle('mode-triangle', wheel.mode === 'triangle');
      drawWheel();
    });
  });

  $('#btnLassoAll').addEventListener('click', lassoSelectAll);
  $('#btnLassoClear').addEventListener('click', () => {
    if (state.floating) dropLasso(); else { state.lasso = []; requestRender(); }
  });

  $('#btnStudioSettings').addEventListener('click', openSettings);


  /* ───────────────────────── panels collapse ───────────────────────── */
  const PANELS_KEY = 'starframe.panelsCollapsed.v1';
  function setPanelsCollapsed(collapsed, opts = {}) {
    const app = homeEls.app;
    app.classList.toggle('panels-closed', !!collapsed);
    const btn = $('#btnCollapsePanels');
    btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
    btn.title = collapsed ? 'Show the colour, onion skin and layer panels' : 'Collapse the panels to see more canvas';
    try { localStorage.setItem(PANELS_KEY, collapsed ? '1' : '0'); } catch (err) { /* ignore */ }
    if (!homeEls.app.hidden) {
      // the stage just changed width: refit so the artwork stays centred
      requestAnimationFrame(() => {
        fitStage();
        requestAnimationFrame(() => {
          fitStage();
          if (!collapsed) drawWheel();
        });
      });
    }
    if (opts.announce) toast(collapsed ? 'Panels hidden — more canvas' : 'Panels shown');
  }
  function panelsCollapsed() { return homeEls.app.classList.contains('panels-closed'); }
  $('#btnCollapsePanels').addEventListener('click', () => setPanelsCollapsed(!panelsCollapsed(), { announce: true }));

  /* ───────────────────────── project library ───────────────────────── */
  /* Projects live in IndexedDB (no 5 MB localStorage ceiling, so the
     artwork itself is stored). A tiny index in localStorage lets the
     home screen paint the cards before the database opens. */
  const LIB_DB = 'starframe';
  const LIB_STORE = 'projects';
  const LIB_INDEX_KEY = 'starframe.projects.index.v1';
  const current = { id: null, savedAt: 0, dirty: false };
  let libDb = null;
  let libIndex = readIndex();
  let sortMode = 'recent';   // 'recent' | 'name' | 'oldest'
  let searchTerm = '';

  function readIndex() {
    try { return JSON.parse(localStorage.getItem(LIB_INDEX_KEY)) || []; } catch (err) { return []; }
  }
  function writeIndex() {
    try { localStorage.setItem(LIB_INDEX_KEY, JSON.stringify(libIndex)); } catch (err) { /* ignore */ }
  }
  function upsertIndex(entry) {
    const i = libIndex.findIndex((e) => e.id === entry.id);
    if (i >= 0) libIndex[i] = entry; else libIndex.push(entry);
    libIndex.sort((a, b) => b.savedAt - a.savedAt);
    writeIndex();
  }
  function dropIndex(id) {
    libIndex = libIndex.filter((e) => e.id !== id);
    writeIndex();
  }

  function openLib() {
    if (libDb) return Promise.resolve(libDb);
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('no indexedDB')); return; }
      const req = indexedDB.open(LIB_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LIB_STORE)) db.createObjectStore(LIB_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => { libDb = req.result; resolve(libDb); };
      req.onerror = () => reject(req.error || new Error('indexedDB blocked'));
    });
  }
  function libPut(record) {
    return openLib().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(LIB_STORE, 'readwrite');
      tx.objectStore(LIB_STORE).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => reject(tx.error);
    }));
  }
  function libGet(id) {
    return openLib().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(LIB_STORE, 'readonly');
      const r = tx.objectStore(LIB_STORE).get(id);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => reject(r.error);
    }));
  }
  function libDelete(id) {
    return openLib().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(LIB_STORE, 'readwrite');
      tx.objectStore(LIB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    }));
  }

  /* A 256 px thumbnail of frame 1, as a data URL. */
  function makeThumb(p) {
    const src = SF.renderFrame(p, p.frame, null);
    const scale = Math.min(1, 256 / Math.max(p.width, p.height));
    const t = SF.util.makeCanvas(Math.max(1, Math.round(p.width * scale)), Math.max(1, Math.round(p.height * scale)));
    const cx = t.getContext('2d');
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(src, 0, 0, t.width, t.height);
    try { return t.toDataURL('image/png'); } catch (err) { return ''; }
  }

  function setDirty(on) {
    current.dirty = !!on;
  }

  /* Write the current project to the library. */
  function saveCurrent(reason) {
    const p = state.project;
    if (!current.id) current.id = SF.util.uid('p');
    const record = {
      id: current.id,
      savedAt: Date.now(),
      createdAt: current.createdAt || Date.now(),
      name: p.name,
      width: p.width,
      height: p.height,
      fps: p.fps,
      frames: p.frames,
      layers: p.layers.length,
      thumb: makeThumb(p),
      data: SF.serialize(p),
      fromFile: !!current.fromFile,
    };
    return libPut(record).then(() => {
      current.createdAt = record.createdAt;
      current.savedAt = record.savedAt;
      setDirty(false);
      upsertIndex({ id: record.id, name: record.name, savedAt: record.savedAt, createdAt: record.createdAt, width: record.width, height: record.height, fps: record.fps, frames: record.frames, thumb: record.thumb });
      renderProjects();
      if (reason) toast(reason, 'good');
      return record;
    }).catch((err) => {
      console.warn('save failed', err);
      toast('Could not save to this browser', 'bad');
      throw err;
    });
  }

  function autosave() {
    if (!current.id || homeEls.app.hidden) return;
    setDirty(true);
    saveCurrent().catch(() => {});
  }
  function autosaveSoon() {
    setDirty(true);
    clearTimeout(autosaveSoon.t);
    autosaveSoon.t = setTimeout(() => {
      if (!current.id || homeEls.app.hidden) return;
      saveCurrent().catch(() => {});
    }, 2500);
  }

  /* ── loading bar ── */
  const loaderEl = {
    root: $('#loader'), label: $('#loaderLabel'), fill: $('#loaderFill'), pct: $('#loaderPct'),
  };
  let loaderTimer = null;
  function loaderStart(label) {
    loaderEl.label.textContent = label;
    loaderEl.fill.style.width = '0%';
    loaderEl.pct.textContent = '0%';
    loaderEl.root.hidden = false;
    let v = 0;
    clearInterval(loaderTimer);
    loaderTimer = setInterval(() => {
      v = Math.min(90, v + Math.max(1, (90 - v) * 0.12));
      setProgress(v);
    }, 90);
  }
  function setProgress(pct) {
    const v = Math.round(clamp(pct, 0, 100));
    loaderEl.fill.style.width = v + '%';
    loaderEl.pct.textContent = v + '%';
  }
  async function loaderRun(label, work) {
    loaderStart(label);
    await new Promise((r) => setTimeout(r, 40));   // let the bar paint before the work blocks
    try {
      const out = await work((pct) => setProgress(pct));
      setProgress(100);
      await new Promise((r) => setTimeout(r, 180));
      return out;
    } finally {
      clearInterval(loaderTimer);
      loaderEl.root.hidden = true;
    }
  }

  /* ── opening a project from the library ── */
  async function openFromLibrary(id) {
    const entry = libIndex.find((e) => e.id === id);
    const label = entry ? 'Opening “' + entry.name + '”' : 'Opening project';
    await loaderRun(label, async (report) => {
      if (!homeEls.app.hidden && current.id) await saveCurrent().catch(() => {});
      report(15);
      const record = await libGet(id);
      report(45);
      if (!record) throw new Error('missing');
      const project = await SF.deserialize(record.data);
      report(80);
      current.id = record.id;
      current.createdAt = record.createdAt;
      current.savedAt = record.savedAt;
      current.fromFile = !!record.fromFile;
      setDirty(false);
      installProject(project);
      report(95);
    });
    toast('Opened ' + state.project.name, 'good');
  }

  function installProject(p) {
    if (state.playing) stopPlay();
    state.project = p;
    state.selection = null;
    state.floating = null;
    state.pan = { x: 0, y: 0 };
    resizeCanvases(p);
    syncProjectInputs();
    renderPalette();
    renderAll();
    undo.reset(snapshot());
    updateUndoButtons();
    updatePasteButton();
    enterStudio();
    if (settings.defaultZoom === '100') setZoom(1);
  }

  /* ── the projects grid ── */
  function fmtWhen(ts) {
    const d = new Date(ts);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    if (sameDay) return 'Today ' + d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const y = new Date(now); y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'Yesterday';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  }

  function renderProjects() {
    const grid = $('#projectGrid');
    const empty = $('#projectsEmpty');
    const title = $('#projectsTitle');
    if (!grid) return;
    const term = searchTerm.trim().toLowerCase();
    let list = libIndex.slice();
    if (term) list = list.filter((e) => (e.name || '').toLowerCase().includes(term));
    if (sortMode === 'name') list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    else if (sortMode === 'oldest') list.sort((a, b) => (a.savedAt || 0) - (b.savedAt || 0));
    else list.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));

    title.dataset.count = libIndex.length ? '(' + libIndex.length + ')' : '';
    grid.innerHTML = '';
    empty.hidden = list.length > 0 || libIndex.length === 0;
    grid.hidden = list.length === 0;
    if (libIndex.length && !list.length) {
      empty.hidden = false;
      empty.querySelector('.empty-title').textContent = 'No matches';
      empty.querySelector('.empty-text').textContent = 'No project name contains “' + searchTerm.trim() + '”.';
    } else if (!libIndex.length) {
      empty.querySelector('.empty-title').textContent = 'No projects yet';
      empty.querySelector('.empty-text').textContent = 'Create one above and it will be saved here automatically — in the browser, and on this computer when you run the Starframe app.';
    }

    list.forEach((entry) => {
      const li = document.createElement('li');
      li.className = 'project-card';
      li.dataset.id = entry.id;

      const open = document.createElement('button');
      open.className = 'project-open';
      open.type = 'button';
      open.title = 'Open ' + entry.name;
      const thumb = document.createElement('div');
      thumb.className = 'project-thumb';
      if (entry.thumb) {
        const img = document.createElement('img');
        img.src = entry.thumb;
        img.alt = '';
        img.loading = 'lazy';
        thumb.appendChild(img);
      } else {
        const s = document.createElement('span');
        s.className = 'thumb-empty';
        s.textContent = 'Empty';
        thumb.appendChild(s);
      }
      const meta = document.createElement('div');
      meta.className = 'project-meta';
      const nm = document.createElement('span');
      nm.className = 'project-name';
      nm.textContent = entry.name || 'Untitled animation';
      const sub = document.createElement('span');
      sub.className = 'project-sub';
      const frames = (entry.frames || 1) + (entry.frames === 1 ? ' frame' : ' frames');
      sub.textContent = fmtWhen(entry.savedAt) + ' · ' + frames + ' · ' + (entry.width || 0) + '×' + (entry.height || 0);
      meta.append(nm, sub);
      open.append(thumb, meta);
      open.addEventListener('click', () => {
        openFromLibrary(entry.id).catch((err) => {
          console.warn(err);
          toast('Could not open that project', 'bad');
        });
      });

      const more = document.createElement('button');
      more.className = 'project-more';
      more.type = 'button';
      more.title = 'Project options';
      more.setAttribute('aria-label', 'Options for ' + (entry.name || 'project'));
      more.innerHTML = '<svg viewBox="0 0 24 24"><circle cx="12" cy="5.5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="18.5" r="1.4"/></svg>';
      more.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleProjectMenu(li, entry);
      });

      li.append(open, more);
      grid.appendChild(li);
    });
  }

  function toggleProjectMenu(card, entry) {
    const openMenu = card.querySelector('.menu');
    document.querySelectorAll('.menu').forEach((m) => m.remove());
    if (openMenu) return;
    const menu = document.createElement('div');
    menu.className = 'menu';
    menu.setAttribute('role', 'menu');
    const add = (label, fn, danger) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      if (danger) b.className = 'danger';
      b.addEventListener('click', (e) => { e.stopPropagation(); menu.remove(); fn(); });
      menu.appendChild(b);
    };
    add('Rename', () => renameProject(entry));
    add('Duplicate', () => duplicateProject(entry));
    add('Export .str', () => downloadProject(entry));
    add('Delete', () => deleteProject(entry), true);
    card.appendChild(menu);
    const close = (ev) => {
      if (menu.contains(ev.target)) return;
      menu.remove();
      document.removeEventListener('pointerdown', close, true);
    };
    setTimeout(() => document.addEventListener('pointerdown', close, true), 0);
  }

  async function renameProject(entry) {
    const next = window.prompt('Rename project', entry.name || 'Untitled animation');
    if (next == null) return;
    const name = next.trim().slice(0, 60) || entry.name;
    try {
      const record = await libGet(entry.id);
      if (record) {
        record.name = name;
        record.data.name = name;
        await libPut(record);
      }
      const idx = libIndex.find((e) => e.id === entry.id);
      if (idx) { idx.name = name; writeIndex(); }
      if (current.id === entry.id) { state.project.name = name; $('#projectName').value = name; }
      renderProjects();
      toast('Renamed to “' + name + '”', 'good');
    } catch (err) { console.warn(err); toast('Rename failed', 'bad'); }
  }

  async function duplicateProject(entry) {
    try {
      const record = await libGet(entry.id);
      if (!record) throw new Error('missing');
      const copy = Object.assign({}, record, {
        id: SF.util.uid('p'),
        name: (record.name || 'Untitled') + ' copy',
        createdAt: Date.now(),
        savedAt: Date.now(),
      });
      copy.data.name = copy.name;
      await libPut(copy);
      upsertIndex({ id: copy.id, name: copy.name, savedAt: copy.savedAt, createdAt: copy.createdAt, width: copy.width, height: copy.height, fps: copy.fps, frames: copy.frames, thumb: copy.thumb });
      renderProjects();
      toast('Duplicated', 'good');
    } catch (err) { console.warn(err); toast('Could not duplicate', 'bad'); }
  }

  async function downloadProject(entry) {
    try {
      const record = await libGet(entry.id);
      if (!record) throw new Error('missing');
      const name = (record.name || 'starframe').trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase() || 'starframe';
      download(new Blob([JSON.stringify(record.data)], { type: FILE_MIME }), name + FILE_EXT);
      toast('Downloaded', 'good');
    } catch (err) { console.warn(err); toast('Download failed', 'bad'); }
  }

  function deleteProject(entry) {
    confirmDialog('Delete “' + (entry.name || 'project') + '”?', 'The project is removed from this list for good. Download a copy first if you might want it back.', 'Delete', async () => {
      try {
        await libDelete(entry.id);
        dropIndex(entry.id);
        if (current.id === entry.id) { current.id = null; setDirty(false); }
        renderProjects();
        toast('Project deleted');
      } catch (err) { console.warn(err); toast('Could not delete', 'bad'); }
    }, 'Keep it');
  }

  /* ── storage badge: browser vs. the desktop app ── */
  function paintStorageBadge() {
    const badge = $('#storeBadge');
    const text = $('#storeText');
    if (!badge) return;
    const desktop = !!(window.starframeDesktop && window.starframeDesktop.isDesktop);
    badge.classList.toggle('volatile', !desktop);
    text.textContent = desktop ? 'Saved in the Starframe app' : 'Browser storage';
    badge.title = desktop
      ? 'Projects are saved on this computer by the Starframe app.'
      : 'Projects are saved in this browser. Install the Starframe desktop app to keep them on this computer.';
  }

  /* Save everything before the tab goes away. */
  window.addEventListener('pagehide', () => { if (current.id) saveCurrent().catch(() => {}); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && current.id) saveCurrent().catch(() => {});
  });


  /* Rename a layer in place: the name input only takes text while editing. */
  function startRename(input, layer, index) {
    if (state.project.layers[index] !== layer) return;
    input.readOnly = false;
    input.classList.add('editing');
    input.focus({ preventScroll: true });
    input.select();
  }
  function finishRename(input, layer) {
    if (input.readOnly) return;
    const next = input.value.trim();
    input.readOnly = true;
    input.classList.remove('editing');
    if (!next || next === layer.name) { input.value = layer.name; return; }
    layer.name = next.slice(0, 40);
    input.value = layer.name;
    commit();
    renderTimeline();
    status('Layer renamed to “' + layer.name + '”');
  }

  /* ── project files: .str (JSON inside, one file for save, open and export) ── */
  const FILE_EXT = '.str';
  const FILE_MIME = 'application/x-starframe';

  /* Open a .str from the operating system (double-click, drag onto the app). */
  function openFromFile(file) {
    return loaderRun('Opening ' + file.name, async (report) => {
      const data = await readProjectFile(file);
      report(55);
      const proj = await SF.deserialize(data);
      report(85);
      current.id = SF.util.uid('p');
      current.createdAt = Date.now();
      current.fromFile = true;
      installProject(proj);
    }).then(() => {
      saveCurrent('Opened ' + file.name).catch(() => {});
    });
  }

  /* Read a project file, whatever it is named or typed. */
  function readProjectFile(file) {
    return file.text().then((text) => {
      let data;
      try { data = JSON.parse(text); } catch (err) { throw new Error('not-json'); }
      if (!data || data.app !== 'starframe') throw new Error('not-starframe');
      return data;
    });
  }

  /* ───────────────────────── save / open / export ───────────────────────── */
  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function safeName() {
    return (state.project.name || 'starframe').trim().replace(/[^\w\- ]+/g, '').replace(/\s+/g, '-').toLowerCase() || 'starframe';
  }

  /* Save button: to the project library. ⌘E exports a .str copy. */
  function saveProject() {
    const wasNew = !current.savedAt;
    saveCurrent(wasNew ? 'Saved to your projects' : 'Saved').catch(() => {});
  }

  /* Download a .str copy of the current project. */
  function downloadProjectFile() {
    const data = SF.serialize(state.project);
    download(new Blob([JSON.stringify(data)], { type: FILE_MIME }), safeName() + FILE_EXT);
    toast('Exported ' + safeName() + FILE_EXT, 'good');
  }

  $('#projectName').addEventListener('change', (e) => {
    state.project.name = e.target.value.trim() || 'Untitled animation';
    e.target.value = state.project.name;
    autosaveSoon();
  });

  $('#btnSave').addEventListener('click', saveProject);
  $('#btnOpen').addEventListener('click', () => $('#fileInput').click());
  $('#fileInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = await readProjectFile(file);
      await loaderRun('Opening ' + file.name, async (report) => {
        const proj = await SF.deserialize(data);
        report(80);
        current.id = SF.util.uid('p');
        current.createdAt = Date.now();
        current.fromFile = true;
        installProject(proj);
      });
      saveCurrent('Opened ' + file.name).catch(() => {});
    } catch (err) {
      toast('Could not open that file', 'bad');
      console.warn(err);
    }
  });

  $('#btnNew').addEventListener('click', () => {
    confirmDialog('Start a new project?', 'You’ll go back to the start screen to set up a new canvas. Save this one first if you want to keep it.', 'Back to start', () => {
      homeEls.fps.value = state.project.fps;
      homeEls.width.value = state.project.width;
      homeEls.height.value = state.project.height;
      homeEls.name.value = 'Untitled animation';
      markPreset('#fpsPresets', (c) => c.dataset.fps === homeEls.fps.value);
      syncSizePresets();
      showHome();
    }, 'Cancel');
  });

  /* modal helper */
  function confirmDialog(title, text, okLabel, onOk, cancelLabel = 'Cancel') {
    el.modalTitle.textContent = title;
    el.modalText.textContent = text;
    el.modalActions.innerHTML = '';
    const cancel = document.createElement('button');
    cancel.className = 'btn btn-ghost';
    cancel.textContent = cancelLabel;
    cancel.addEventListener('click', closeModal);
    const ok = document.createElement('button');
    ok.className = 'btn btn-primary';
    ok.textContent = okLabel;
    ok.addEventListener('click', () => { closeModal(); onOk(); });
    el.modalActions.append(cancel, ok);
    el.modalBackdrop.hidden = false;
    ok.focus();
  }
  function closeModal() { el.modalBackdrop.hidden = true; }
  el.modalBackdrop.addEventListener('click', (e) => { if (e.target === el.modalBackdrop) closeModal(); });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !el.modalBackdrop.hidden) closeModal();
  });

  function withBackground(frames, bg) {
    return frames.map((canvas) => {
      if (!bg) return canvas;
      const c = SF.util.makeCanvas(canvas.width, canvas.height);
      const cx = c.getContext('2d', { willReadFrequently: true });
      cx.fillStyle = bg;
      cx.fillRect(0, 0, c.width, c.height);
      cx.drawImage(canvas, 0, 0);
      return c;
    });
  }

  /* Render one frame at the export scale, over the chosen background. */
  function exportFrame(p, frame) {
    const src = SF.renderFrame(p, frame, settings.exportBg || null);
    const scale = settings.exportScale || 1;
    if (scale === 1) return src;
    const out = SF.util.makeCanvas(Math.round(p.width * scale), Math.round(p.height * scale));
    const cx = out.getContext('2d', { willReadFrequently: true });
    if (settings.exportBg) { cx.fillStyle = settings.exportBg; cx.fillRect(0, 0, out.width, out.height); }
    cx.imageSmoothingQuality = 'high';
    cx.drawImage(src, 0, 0, out.width, out.height);
    return out;
  }

  function exportPNG() {
    const p = state.project;
    const c = exportFrame(p, p.frame);
    c.toBlob((b) => {
      download(b, safeName() + '-frame' + (p.frame + 1) + '.png');
      toast('PNG exported', 'good');
    }, 'image/png');
  }

  function exportGIF() {
    const p = state.project;
    const frames = [];
    for (let f = 0; f < p.frames; f++) frames.push(exportFrame(p, f));
    try {
      const first = frames[0];
      const blob = SF.encodeGIF(frames, first.width, first.height, 1000 / Math.max(1, p.fps));
      download(blob, safeName() + '.gif');
      toast('GIF exported', 'good');
    } catch (err) {
      console.warn(err);
      toast('GIF export failed', 'bad');
    }
  }

  function exportVideo() {
    const p = state.project;
    const canvas = document.createElement('canvas');
    canvas.width = p.width; canvas.height = p.height;
    const cx = canvas.getContext('2d', { willReadFrequently: true });
    if (typeof MediaRecorder === 'undefined') {
      toast('Video export not supported here — use GIF', 'bad');
      return;
    }
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    let mime = 'video/webm;codecs=vp9';
    if (!MediaRecorder.isTypeSupported(mime)) mime = 'video/webm;codecs=vp8';
    if (!MediaRecorder.isTypeSupported(mime)) mime = 'video/webm';
    if (!MediaRecorder.isTypeSupported(mime)) {
      toast('Video export not supported here — use GIF', 'bad');
      return;
    }
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4_000_000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      download(new Blob(chunks, { type: mime }), safeName() + '.webm');
      toast('Video exported', 'good');
    };
    rec.start();
    const delay = 1000 / Math.max(1, p.fps);
    let f = 0;
    const step = () => {
      if (f >= p.frames) {
        setTimeout(() => rec.stop(), Math.max(120, delay));
        return;
      }
      cx.fillStyle = settings.exportBg || '#ffffff';
      cx.fillRect(0, 0, p.width, p.height);
      p.layers.forEach((layer) => {
        if (!layer.visible) return;
        cx.globalAlpha = layer.opacity;
        cx.drawImage(layer.cels[f].canvas, 0, 0);
      });
      cx.globalAlpha = 1;
      track.requestFrame();
      f++;
      setTimeout(step, delay);
    };
    step();
  }

  /* ───────────────────────── settings ───────────────────────── */
  const SETTINGS_KEY = 'starframe.settings.v1';
  const DEFAULT_SETTINGS = {
    theme: 'dark',          // 'dark' | 'light'
    reduceMotion: false,
    smoothing: 3,
    brushSize: 6,
    tolerance: 32,
    closeGaps: true,
    rightAlt: true,         // right-drag paints with the secondary colour
    checker: true,          // transparency checkerboard behind the canvas
    autoFit: true,          // re-fit the canvas when the window resizes
    defaultZoom: 'fit',     // 'fit' | '100'
    onionDefault: true,     // new projects open with onion skin on
    loop: true,
    timelineCell: 42,
    exportBg: '#ffffff',    // '' means transparent
    exportScale: 1,
  };

  function loadSettings() {
    const out = Object.assign({}, DEFAULT_SETTINGS);
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        Object.keys(DEFAULT_SETTINGS).forEach((k) => {
          if (saved[k] !== undefined && typeof saved[k] === typeof DEFAULT_SETTINGS[k]) out[k] = saved[k];
        });
        // exportScale may come back as a string from the <select>
        out.exportScale = Number(out.exportScale) || 1;
      }
    } catch (err) { /* first run or storage blocked: defaults */ }
    return out;
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (err) { /* ignore */ }
  }

  const settings = loadSettings();

  /* Apply everything in `settings` to the running app. */
  function applySettings(opts = {}) {
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.classList.toggle('reduce-motion', !!settings.reduceMotion);
    document.body.classList.toggle('no-checker', !settings.checker);
    state.smoothing = settings.smoothing;
    state.size = settings.brushSize;
    state.tolerance = settings.tolerance;
    state.closeGaps = settings.closeGaps;
    state.loop = settings.loop;
    cellWidth = settings.timelineCell;

    // tool option bar mirrors the settings
    $('#sizeRange').value = state.size;
    $('#sizeOut').textContent = state.size;
    $('#stabRange').value = state.smoothing;
    $('#stabOut').textContent = state.smoothing;
    $('#tolRange').value = state.tolerance;
    $('#tolOut').textContent = state.tolerance;
    $('#fillGaps').checked = state.closeGaps;
    $('#btnLoop').setAttribute('aria-pressed', String(state.loop));

    if (opts.timeline !== false) renderTimeline();
    if (opts.canvas !== false) renderOnion();
  }

  function setSetting(key, value, opts) {
    settings[key] = value;
    saveSettings();
    applySettings(opts);
    syncSettingsUI();
  }

  /* Reflect stored settings into the settings panel controls. */
  function syncSettingsUI() {
    const set = (id, v) => { const n = document.getElementById(id); if (n) n.value = v; };
    const out = (id, v) => { const n = document.getElementById(id); if (n) n.textContent = v; };
    const check = (id, v) => { const n = document.getElementById(id); if (n) n.checked = !!v; };
    set('setSmoothing', settings.smoothing); out('setSmoothingOut', settings.smoothing);
    set('setBrushSize', settings.brushSize); out('setBrushSizeOut', settings.brushSize);
    set('setFillTolerance', settings.tolerance); out('setFillToleranceOut', settings.tolerance);
    check('setCloseGaps', settings.closeGaps);
    check('setRightAlt', settings.rightAlt);
    check('setChecker', settings.checker);
    check('setAutoFit', settings.autoFit);
    check('setOnionDefault', settings.onionDefault);
    check('setLoop', settings.loop);
    check('setReduceMotion', settings.reduceMotion);
    $$('#themeChoice .seg').forEach((b) => {
      const on = b.dataset.theme === settings.theme;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    set('setTimelineCell', settings.timelineCell); out('setTimelineCellOut', settings.timelineCell);
    set('setGifBg', settings.exportBg || '#ffffff');
    set('setExportScale', String(settings.exportScale));
    const clear = document.getElementById('setGifBgClear');
    if (clear) {
      const transparent = !settings.exportBg;
      clear.classList.toggle('btn-primary', transparent);
      clear.textContent = transparent ? 'Transparent ✓' : 'Transparent';
    }
  }

  const SHORTCUTS = [
    ['Brush', 'B'], ['Pencil', 'N'], ['Eraser', 'E'], ['Fill', 'F'],
    ['Line', 'L'], ['Rectangle', 'R'], ['Ellipse', 'O'], ['Move', 'V'],
    ['Eyedropper', 'I'], ['Pan', 'H'],
    ['Play / pause', 'Space'], ['Previous / next frame', '← →'],
    ['First / last frame', 'Home / End'],
    ['Undo / redo', '⌘Z / ⇧⌘Z'],
    ['Copy / paste frame', '⌘C / ⌘V'],
    ['Duplicate frame', '⌘D'], ['New blank frame', '⌘⏎'],
    ['Delete frame', '⌫'],
    ['Toggle onion skin', 'K'],
    ['Brush size', '[ ]'], ['Swap colours', 'X'],
    ['Zoom in / out / fit', '+ − 0'],
    ['Save project', '⌘S'],
  ];

  function buildShortcutList() {
    const grid = document.getElementById('shortcutGrid');
    if (!grid) return;
    grid.innerHTML = '';
    SHORTCUTS.forEach(([name, keys]) => {
      const n = document.createElement('span');
      n.className = 'sc-name';
      n.textContent = name;
      const k = document.createElement('kbd');
      k.textContent = keys;
      grid.append(n, k);
    });
  }

  /* Wire the settings panel controls (once). */
  function wireSettingsPanel() {
    const onRange = (id, outId, key, opts) => {
      const n = document.getElementById(id);
      if (!n) return;
      n.addEventListener('input', (e) => {
        document.getElementById(outId).textContent = e.target.value;
        setSetting(key, Number(e.target.value), opts);
      });
    };
    onRange('setSmoothing', 'setSmoothingOut', 'smoothing');
    onRange('setBrushSize', 'setBrushSizeOut', 'brushSize');
    onRange('setFillTolerance', 'setFillToleranceOut', 'tolerance');
    onRange('setTimelineCell', 'setTimelineCellOut', 'timelineCell');

    const onCheck = (id, key, opts) => {
      const n = document.getElementById(id);
      if (!n) return;
      n.addEventListener('change', (e) => setSetting(key, e.target.checked, opts));
    };
    onCheck('setCloseGaps', 'closeGaps');
    onCheck('setRightAlt', 'rightAlt');
    onCheck('setChecker', 'checker');
    onCheck('setAutoFit', 'autoFit');
    onCheck('setOnionDefault', 'onionDefault');
    onCheck('setLoop', 'loop');
    onCheck('setReduceMotion', 'reduceMotion');

    $$('#themeChoice .seg').forEach((b) => {
      b.addEventListener('click', () => setSetting('theme', b.dataset.theme));
    });

    document.getElementById('setGifBg').addEventListener('input', (e) => setSetting('exportBg', e.target.value));
    document.getElementById('setGifBgClear').addEventListener('click', () => {
      setSetting('exportBg', settings.exportBg ? '' : '#ffffff');
      toast(settings.exportBg ? 'Export background on' : 'Export background transparent');
    });
    document.getElementById('setExportScale').addEventListener('change', (e) => setSetting('exportScale', Number(e.target.value)));

    document.getElementById('setZoomFit').addEventListener('click', () => {
      setSetting('defaultZoom', 'fit');
      state.pan = { x: 0, y: 0 };
      fitStage();
      toast('Default zoom: fit');
    });
    document.getElementById('setZoom100').addEventListener('click', () => {
      setSetting('defaultZoom', '100');
      setZoom(1);
      toast('Default zoom: 100%');
    });

    document.getElementById('btnResetSettings').addEventListener('click', () => {
      confirmDialog('Reset settings?', 'Drawing, canvas, playback and export options go back to their defaults. Your projects are not affected.', 'Reset', () => {
        Object.assign(settings, DEFAULT_SETTINGS);
        saveSettings();
        applySettings();
        syncSettingsUI();
        toast('Settings reset', 'good');
      });
    });

    buildShortcutList();
  }

  $('#btnExportPng').addEventListener('click', exportPNG);
  $('#btnExportGif').addEventListener('click', exportGIF);
  $('#btnExport').addEventListener('click', exportVideo);

  /* ⌘, / Ctrl+, opens the settings panel from anywhere. */
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === ',') {
      e.preventDefault();
      if (homeEls.settings.hidden) openSettings(); else closeSettings();
    }
  });

  /* ───────────────────────── home screen ───────────────────────── */
  const homeEls = {
    home: $('#home'),
    app: $('#app'),
    name: $('#newName'),
    fps: $('#newFps'),
    width: $('#newWidth'),
    height: $('#newHeight'),
    error: $('#createError'),
    settings: $('#settingsOverlay'),
  };

  function showHome() {
    if (state.playing) stopPlay();
    homeEls.home.hidden = false;
    homeEls.app.hidden = true;
    document.querySelectorAll('.menu').forEach((m) => m.remove());
    renderProjects();
    setTimeout(() => { homeEls.name.focus(); homeEls.name.select(); }, 60);
  }

  function enterStudio() {
    homeEls.home.hidden = true;
    homeEls.app.hidden = false;
    requestAnimationFrame(() => {
      fitStage();
      requestAnimationFrame(() => { fitStage(); drawWheel(); syncWheelToColor(); });
    });
  }

  function syncProjectInputs() {
    const p = state.project;
    $('#projectName').value = p.name;
    $('#fpsInput').value = p.fps;
    $('#onionToggle').checked = p.onion.on;
    $('#onionBefore').value = p.onion.before;
    $('#onionAfter').value = p.onion.after;
    $('#onionOpacity').value = Math.round(p.onion.opacity * 100);
    $('#onionOpacityOut').textContent = Math.round(p.onion.opacity * 100);
  }

  /* Rebuild the canvas stack for a project of a given size. */
  function resizeCanvases(p) {
    [el.cvMain, el.cvBack, el.cvFront, el.cvOverlay].forEach((c) => {
      c.width = p.width;
      c.height = p.height;
    });
  }

  function readInt(input, fallback) {
    const v = parseInt(input.value, 10);
    return Number.isFinite(v) ? v : fallback;
  }

  function showFormError(msg) {
    homeEls.error.textContent = msg;
    homeEls.error.hidden = false;
  }
  function hideFormError() {
    homeEls.error.hidden = true;
    homeEls.error.textContent = '';
  }

  function createFromForm() {
    hideFormError();
    const name = (homeEls.name.value || '').trim() || 'Untitled animation';
    const fps = readInt(homeEls.fps, 12);
    const w = readInt(homeEls.width, 1280);
    const h = readInt(homeEls.height, 720);

    if (fps < 1 || fps > 60) return showFormError('Frame rate must be between 1 and 60 fps.');
    if (w < 64 || w > 4096 || h < 64 || h > 4096) {
      return showFormError('Canvas size must be between 64 and 4096 pixels on each side.');
    }

    const p = SF.createProject({ name, fps, width: w, height: h });
    p.onion.on = settings.onionDefault;
    current.id = SF.util.uid('p');
    current.createdAt = Date.now();
    current.savedAt = 0;
    current.fromFile = false;
    installProject(p);
    status('Ready — pick a tool and draw');
    saveCurrent('Project created').catch(() => {});
  }

  function openSettings() {
    syncSettingsUI();
    homeEls.settings.hidden = false;
    $('#btnSettingsClose').focus();
  }
  function closeSettings() {
    homeEls.settings.hidden = true;
    $('#btnSettings').focus();
  }

  $('#btnCreate').addEventListener('click', createFromForm);

  // projects: search, sort
  $('#projectSearch').addEventListener('input', (e) => { searchTerm = e.target.value; renderProjects(); });
  const SORTS = ['recent', 'name', 'oldest'];
  const SORT_LABEL = { recent: 'Last edited', name: 'Name', oldest: 'Oldest first' };
  $('#btnProjectsSort').addEventListener('click', () => {
    sortMode = SORTS[(SORTS.indexOf(sortMode) + 1) % SORTS.length];
    $('#btnProjectsSort').textContent = SORT_LABEL[sortMode];
    renderProjects();
  });
  $('#btnOpenHome').addEventListener('click', () => $('#fileInput').click());
  $('#btnSettings').addEventListener('click', openSettings);
  $('#btnSettingsClose').addEventListener('click', closeSettings);
  homeEls.settings.addEventListener('click', (e) => {
    if (e.target === homeEls.settings) closeSettings();
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !homeEls.settings.hidden) { closeSettings(); return; }
    // Enter in the create form submits it
    if (e.key === 'Enter' && !homeEls.home.hidden && homeEls.settings.hidden) {
      const t = e.target;
      if (t && t.tagName === 'INPUT' && t.closest('.create-card')) { e.preventDefault(); createFromForm(); }
    }
  });

  // fps + canvas presets
  function markPreset(group, match) {
    $$(group + ' .chip').forEach((c) => c.classList.toggle('on', match(c)));
  }
  $$('#fpsPresets .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      homeEls.fps.value = chip.dataset.fps;
      markPreset('#fpsPresets', (c) => c.dataset.fps === chip.dataset.fps);
    });
  });
  $$('#sizePresets .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const [w, h] = chip.dataset.size.split('x');
      homeEls.width.value = w;
      homeEls.height.value = h;
      markPreset('#sizePresets', (c) => c.dataset.size === chip.dataset.size);
    });
  });
  homeEls.fps.addEventListener('input', () => { hideFormError(); markPreset('#fpsPresets', (c) => c.dataset.fps === homeEls.fps.value); });
  const syncSizePresets = () => markPreset('#sizePresets',
    (c) => c.dataset.size === homeEls.width.value + 'x' + homeEls.height.value);
  homeEls.width.addEventListener('input', hideFormError);
  homeEls.height.addEventListener('input', hideFormError);
  homeEls.width.addEventListener('input', syncSizePresets);
  homeEls.height.addEventListener('input', syncSizePresets);

  /* ───────────────────────── boot ───────────────────────── */
  function boot() {
    const p = state.project;
    resizeCanvases(p);
    el.stage.dataset.tool = state.tool;

    syncProjectInputs();
    $('#primaryColor').value = state.color;
    $('#colorMain').value = state.color;
    $('#secondaryColor').value = state.altColor;
    $('#colorAlt').value = state.altColor;

    renderPalette();
    paintStorageBadge();
    renderProjects();
    try {
      if (localStorage.getItem(PANELS_KEY) === '1') setPanelsCollapsed(true);
    } catch (err) { /* ignore */ }
    $('#colorWheel').parentElement.classList.add('mode-wheel');
    drawWheel();
    syncWheelToColor();
    wireSettingsPanel();
    applySettings({ timeline: true });
    syncSettingsUI();
    state.loop = settings.loop;
    $('#btnLoop').setAttribute('aria-pressed', String(state.loop));
    renderAll();
    updatePasteButton();
    undo.reset(snapshot());
    updateUndoButtons();
    status('Ready — pick a tool and draw');

    let rt = null;
    new ResizeObserver(() => {
      clearTimeout(rt);
      rt = setTimeout(() => { if (!homeEls.app.hidden && settings.autoFit) fitStage(); }, 80);
    }).observe(el.stageWrap);

    // the studio stays hidden until a project is created or opened
    homeEls.app.hidden = true;
    homeEls.home.hidden = false;
    markPreset('#fpsPresets', (c) => c.dataset.fps === homeEls.fps.value);
    syncSizePresets();

    // debug hook used by the self-test
    window.__starframe = {
      state, el, renderAll, addFrame, duplicateFrame, copyFrame, pasteFrame, deleteFrame,
      setTool, undoStep, redoStep, goToFrame, SF, commit,
      createFromForm, showHome, enterStudio, fitStage,
      settings, DEFAULT_SETTINGS, setSetting, applySettings, SETTINGS_KEY, exportFrame,
      current, openFromLibrary, openFromFile, saveCurrent, renderProjects, loaderRun, getIndex: () => libIndex,
      wheel, drawWheel, importImage, setPanelsCollapsed, panelsCollapsed,
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
