"use strict";

const byId = id => document.getElementById(id);
const canvas = byId("plot");
const ctx = canvas.getContext("2d");
const complexCanvas = byId("complex-plot");
const complexCtx = complexCanvas.getContext("2d");
const complexPanel = byId("complex-panel");
const locusCanvas = byId("locus-plot");
const locusCtx = locusCanvas.getContext("2d");
const input = byId("equations");
const gainSlider = byId("gain");
const gainField = byId("gain-value");
const minField = byId("gain-min");
const maxField = byId("gain-max");
const numberFormat = new Intl.NumberFormat("en", {maximumFractionDigits: 3, useGrouping: false});
const colors = ["--curve-1", "--curve-2", "--curve-3", "--curve-4", "--curve-5", "--curve-6"];
let curves = [];
let gain = 0;
let gainMin = -25;
let gainMax = 25;
let width = 0;
let height = 0;
let chart = null;
let centerX = 0;
let centerY = 0;
let zoom = 1;
let frame = 0;
let pointer = null;
let drag = null;
let realRoots = [];
let complexRoots = [];
let rootResultsDirty = true;
let manualView = false;
let sweepSamples = [];
let sweepWorker = null;
let sweepRevision = 0;

function format(value) {
  if (value === 0) return "0";
  const magnitude = Math.abs(value);
  const formatted = magnitude < .001 || magnitude >= 100000
    ? value.toExponential(2)
    : numberFormat.format(value);
  return formatted.replace(/^-/, "−");
}

function rootLabel(root) {
  const {re, im, count} = root;
  if (!im) return format(re) + (count > 1 ? " ×" + count : "");
  const imaginary = format(Math.abs(im)) + "i";
  const label = re ? format(re) + (im < 0 ? " − " : " + ") + imaginary : (im < 0 ? "−" : "") + imaginary;
  return label + (count > 1 ? " ×" + count : "");
}

function updateRootList(detail, list, roots) {
  if (!byId(detail).open) return;
  const items = roots.map(root => {
    const item = document.createElement("li");
    const marker = document.createElement("span");
    marker.style.color = "var(" + colors[root.index] + ")";
    marker.setAttribute("aria-hidden", "true");
    marker.textContent = "×";
    item.append(marker, rootLabel(root));
    return item;
  });
  if (!items.length) {
    const empty = document.createElement("li");
    empty.textContent = "No roots in this plane.";
    items.push(empty);
  }
  byId(list).replaceChildren(...items);
}

function requestSweep() {
  const revision = ++sweepRevision;
  sweepSamples = [];
  sweepWorker?.terminate();
  sweepWorker = null;
  const options = {sources: curves.map(curve => curve.source), min: gainMin, max: gainMax};
  const status = byId("locus-status");
  status.textContent = "Sampling the gain range…";
  status.hidden = false;
  const receive = ({samples, done, skipped}) => {
    if (revision !== sweepRevision) return;
    sweepSamples.push(...samples);
    if (done) {
      status.hidden = !skipped;
      status.textContent = skipped ? "Some gains could not be solved reliably." : "";
      sweepWorker?.terminate();
      sweepWorker = null;
    }
    scheduleDraw();
  };
  const fallback = () => {
    if (revision !== sweepRevision) return;
    sweepWorker?.terminate();
    sweepWorker = null;
    sweepSamples = [];
    Sweep.sample(options, receive, () => revision !== sweepRevision);
  };
  try {
    sweepWorker = new Worker("./locus.js");
    sweepWorker.addEventListener("message", event => receive(event.data));
    sweepWorker.addEventListener("error", fallback, {once: true});
    sweepWorker.postMessage(options);
  } catch {
    fallback();
  }
}

function applyPolynomials() {
  const sources = input.value.split(/\r?\n/)
    .map((source, index) => ({source: source.trim(), line: index + 1}))
    .filter(({source}) => source);
  const error = byId("equation-error");
  try {
    if (!sources.length) throw new Error("Enter a polynomial to plot.");
    if (sources.length > colors.length) throw new Error("Enter up to six polynomials.");
    curves = sources.map(({source, line}) => {
      try {
        return {source, evaluate: Polynomial.compile(source)};
      } catch (error) {
        throw new Error("Line " + line + " · " + error.message);
      }
    });
    input.removeAttribute("aria-invalid");
    error.hidden = true;
    reset();
    rootResultsDirty = true;
    requestSweep();
    scheduleDraw();
  } catch (problem) {
    input.setAttribute("aria-invalid", "true");
    error.textContent = problem.message;
    error.hidden = false;
  }
}

function colorStyles() {
  const style = getComputedStyle(document.documentElement);
  return name => style.getPropertyValue(name).trim();
}

function gridStep(minimum) {
  const magnitude = 10 ** Math.floor(Math.log10(minimum));
  const unit = minimum / magnitude;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * magnitude;
}

function scheduleDraw() {
  if (!frame) frame = requestAnimationFrame(draw);
}

function resize() {
  const box = canvas.getBoundingClientRect();
  width = box.width;
  height = box.height;
  const density = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  ctx.setTransform(density, 0, 0, density, 0, 0);
  scheduleDraw();
}

function updateRoots() {
  rootResultsDirty = false;
  realRoots = [];
  complexRoots = [];
  const messages = [];
  for (const [index, curve] of curves.entries()) {
    try {
      const roots = PolynomialRoots.solve(curve.evaluate, gain);
      if (!roots) {
        messages.push("Polynomial " + (index + 1) + " is zero for every X.");
        continue;
      }
      for (const root of roots) {
        (root.im === 0 ? realRoots : complexRoots).push({...root, index});
      }
    } catch (problem) {
      messages.push("Polynomial " + (index + 1) + " · " + problem.message);
    }
  }
  const status = byId("root-status");
  status.textContent = messages.join(" ");
  status.hidden = !messages.length;
  complexPanel.hidden = !complexRoots.length;
  byId("planes").classList.toggle("has-complex", complexRoots.length > 0);
  realRoots.sort((a, b) => a.index - b.index || a.re - b.re);
  complexRoots.sort((a, b) => a.index - b.index || a.re - b.re || b.im - a.im);
  updateRootList("real-detail", "real-values", realRoots);
  updateRootList("complex-detail", "complex-values", complexRoots);
  fitRealRoots();
}

function fitRealRoots() {
  if (manualView) return;
  for (const root of realRoots) {
    if (Math.abs(root.re) * zoom > 3.5) zoom = 3.5 / Math.abs(root.re);
  }
}

function cross(context, x, y, stroke, background, radius) {
  context.beginPath();
  context.moveTo(x - radius, y - radius);
  context.lineTo(x + radius, y + radius);
  context.moveTo(x - radius, y + radius);
  context.lineTo(x + radius, y - radius);
  context.lineCap = "round";
  context.strokeStyle = background;
  context.lineWidth = 4.5;
  context.stroke();
  context.strokeStyle = stroke;
  context.lineWidth = 2.2;
  context.stroke();
}

function onSelectedSweep(k) {
  const start = Sweep.anchor(gainMin, gainMax);
  return k >= Math.min(start, gain) && k <= Math.max(start, gain);
}

function paintDots(context, project, accepts, color) {
  const {clientWidth, clientHeight} = context.canvas;
  const cells = new Map();
  for (const sample of sweepSamples) {
    const active = onSelectedSweep(sample.k);
    for (const root of sample.roots) {
      if (!accepts(root)) continue;
      const {x, y} = project(root);
      if (!Number.isFinite(x) || !Number.isFinite(y) ||
          x < 0 || x >= clientWidth || y < 0 || y >= clientHeight) continue;
      const key = root.index + ":" + Math.floor(x / 5) + ":" + Math.floor(y / 5);
      if (!cells.has(key) || (active && !cells.get(key).active)) {
        cells.set(key, {x, y, index: root.index, active});
      }
    }
  }
  const layers = Array.from({length: colors.length * 2}, () => []);
  for (const dot of cells.values()) layers[dot.index + (dot.active ? colors.length : 0)].push(dot);
  context.save();
  for (const [index, dots] of layers.entries()) {
    if (!dots.length) continue;
    const active = index >= colors.length;
    const radius = active ? 1.65 : 1.05;
    context.fillStyle = color(colors[index % colors.length]);
    context.globalAlpha = active ? .94 : .29;
    context.beginPath();
    for (const {x, y} of dots) {
      context.moveTo(x + radius, y);
      context.arc(x, y, radius, 0, 2 * Math.PI);
    }
    context.fill();
  }
  context.restore();
}

function paintMarkers(context, roots, project, bounds, color, withLabels = true) {
  const visible = [];
  for (const root of roots) {
    const {x, y} = project(root);
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) continue;
    const stroke = color(colors[root.index]);
    cross(context, x, y, stroke, color("--plot"), roots.length > 60 ? 3 : 4);
    visible.push({x, y, root, stroke});
  }
  if (!withLabels || visible.length > 16) return;
  const occupied = visible.map(({x, y}) => ({x: x - 6, y: y - 6, w: 12, h: 12}));
  const intersects = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  context.font = "600 11px ui-monospace, Consolas, monospace";
  context.textAlign = "left";
  for (const {x, y, root, stroke} of visible) {
    const label = rootLabel(root);
    const w = Math.ceil(context.measureText(label).width) + 8;
    const h = 17;
    const labelX = Math.max(bounds.left + 1, Math.min(bounds.right - w - 1, x - w / 2));
    const candidates = [
      {x: labelX, y: y - h - 8, w, h},
      {x: labelX, y: y + 8, w, h},
      {x: x + 8, y: y - h / 2, w, h},
      {x: x - w - 8, y: y - h / 2, w, h},
    ];
    const box = candidates.find(box => box.x >= bounds.left && box.x + w <= bounds.right &&
      box.y >= bounds.top && box.y + h <= bounds.bottom && !occupied.some(other => intersects(box, other)));
    if (!box) continue;
    occupied.push(box);
    context.fillStyle = color("--plot");
    context.fillRect(box.x, box.y, w, h);
    context.fillStyle = stroke;
    context.fillText(label, box.x + 4, box.y + 12);
  }
}

function drawRootPlane(canvas, context, roots, accepts, color, withLabels) {
  const {width, height} = canvas.getBoundingClientRect();
  if (width < 100 || height < 100) return;
  const density = Math.min(window.devicePixelRatio || 1, 3);
  if (canvas.width !== Math.round(width * density) || canvas.height !== Math.round(height * density)) {
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
  }
  context.setTransform(density, 0, 0, density, 0, 0);
  context.clearRect(0, 0, width, height);
  const left = 47, right = width - 19, top = 24, bottom = height - 31;
  const halfWidth = (right - left) / 2, halfHeight = (bottom - top) / 2;
  const originX = left + halfWidth, originY = top + halfHeight;
  const halfSpan = Math.min(halfWidth, halfHeight);
  let extent = 0;
  function include({re, im}) {
    extent = Math.max(extent, Math.abs(re) * (halfSpan / halfWidth), Math.abs(im) * (halfSpan / halfHeight));
  }
  for (const root of roots) include(root);
  for (const sample of sweepSamples) for (const root of sample.roots) if (accepts(root)) include(root);
  extent ||= 2;
  const spacing = halfSpan * .81;
  const x = re => originX + re / extent * spacing;
  const y = im => originY - im / extent * spacing;
  const ideal = extent * (47 / spacing);
  const step = ideal > 1e-290 && ideal < 1e290 ? gridStep(ideal) : extent;
  const ticksX = Math.min(50, Math.floor(halfWidth / spacing * (extent / step)));
  const ticksY = Math.min(50, Math.floor(halfHeight / spacing * (extent / step)));
  context.font = "11px ui-monospace, Consolas, monospace";
  context.fillStyle = color("--muted");
  context.lineCap = "butt";
  context.lineWidth = 1;
  function line(x0, y0, x1, y1, tick) {
    context.strokeStyle = color(tick ? "--grid" : "--axis");
    context.beginPath();
    context.moveTo(x0, y0);
    context.lineTo(x1, y1);
    context.stroke();
  }
  context.textAlign = "center";
  for (let tick = -ticksX; tick <= ticksX; tick++) {
    const value = tick * step;
    if (!Number.isFinite(value)) continue;
    const px = x(value);
    line(px, top, px, bottom, tick);
    if (px < right - 22) context.fillText(format(value), px, bottom + 17);
  }
  context.textAlign = "right";
  for (let tick = -ticksY; tick <= ticksY; tick++) {
    const value = tick * step;
    if (!Number.isFinite(value)) continue;
    const py = y(value);
    line(left, py, right, py, tick);
    context.fillText(format(value), left - 6, py + 4);
  }
  context.fillStyle = color("--ink");
  context.fillText("Re", right, bottom + 17);
  context.textAlign = "left";
  context.fillText("Im", left, top - 7);
  const project = root => ({x: x(root.re), y: y(root.im)});
  paintDots(context, project, accepts, color);
  paintMarkers(context, roots, project, {left, right, top, bottom}, color, withLabels);
}
function draw() {
  frame = 0;
  if (rootResultsDirty) updateRoots();
  if (width < 100 || height < 100) return;
  const color = colorStyles();
  const left = width < 380 ? 52 : 61;
  const right = width - 19;
  const top = 24;
  const bottom = height - 32;
  const middleX = (left + right) / 2;
  const middleY = (top + bottom) / 2;
  const scale = Math.min(right - left, bottom - top) / 8 * zoom;
  const pixelX = x => middleX + (x - centerX) * scale;
  const pixelY = y => middleY - (y - centerY) * scale;
  const worldX = x => centerX + (x - middleX) / scale;
  const worldY = y => centerY - (y - middleY) / scale;
  chart = { left, right, top, bottom, scale, worldX, worldY };

  ctx.clearRect(0, 0, width, height);
  ctx.lineWidth = 1;
  ctx.font = "11px ui-monospace, Consolas, monospace";
  ctx.fillStyle = color("--muted");

  function line(x0, y0, x1, y1, stroke) {
    ctx.beginPath();
    ctx.strokeStyle = stroke;
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }

  const grid = color("--grid");
  const axis = color("--axis");
  const step = gridStep(54 / scale);
  const firstX = Math.ceil(worldX(left) / step);
  const lastX = Math.floor(worldX(right) / step);
  const firstY = Math.ceil(worldY(bottom) / step);
  const lastY = Math.floor(worldY(top) / step);
  ctx.textAlign = "center";
  for (let tick = firstX; tick <= lastX; tick++) {
    const x = pixelX(tick * step);
    line(x, top, x, bottom, tick === 0 ? axis : grid);
    if (x >= left + 12 && x <= right - 8) ctx.fillText(format(tick * step), x, bottom + 17);
  }
  ctx.textAlign = "right";
  for (let tick = firstY; tick <= lastY; tick++) {
    const y = pixelY(tick * step);
    line(left, y, right, y, tick === 0 ? axis : grid);
    ctx.fillText(format(tick * step), left - 8, y + 4);
  }
  ctx.fillStyle = color("--ink");
  ctx.fillText("X", right, bottom + 17);
  ctx.textAlign = "left";
  ctx.fillText("Y", left, top - 7);

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();
  ctx.lineWidth = 2.2;
  ctx.lineJoin = "round";
  for (const [index, curve] of curves.entries()) {
    ctx.strokeStyle = color(colors[index]);
    const at = x => {
      const y = pixelY(curve.evaluate(worldX(x), gain));
      // Keep very large values outside the clipping rectangle while retaining their direction.
      return Math.max(top - 100, Math.min(bottom + 100, y));
    };
    let drawing = false;
    function point(x, y) {
      if (!Number.isFinite(y)) { drawing = false; return; }
      if (!drawing) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      drawing = true;
    }
    function segment(x0, y0, x1, y1, depth) {
      const middle = (x0 + x1) / 2;
      const y = at(middle);
      if (depth > 0 && Number.isFinite(y) &&
          (Math.abs(y - (y0 + y1) / 2) > 1.5 || Math.abs(y1 - y0) > 14)) {
        segment(x0, y0, middle, y, depth - 1);
        segment(middle, y, x1, y1, depth - 1);
      } else {
        if (!Number.isFinite(y)) drawing = false;
        point(x1, y1);
      }
    }
    ctx.beginPath();
    let previousX = left;
    let previousY = at(left);
    point(previousX, previousY);
    for (let x = Math.min(left + 2, right); ; x = Math.min(x + 2, right)) {
      const y = at(x);
      segment(previousX, previousY, x, y, 5);
      if (x === right) break;
      previousX = x;
      previousY = y;
    }
    ctx.stroke();
  }

  if (pointer && !drag && inChart(pointer)) {
    ctx.setLineDash([4, 4]);
    line(pointer.x, top, pointer.x, bottom, axis);
    line(left, pointer.y, right, pointer.y, axis);
    ctx.setLineDash([]);
  }
  const project = root => ({x: pixelX(root.re), y: pixelY(0)});
  paintDots(ctx, project, root => root.im === 0, color);
  paintMarkers(ctx, realRoots, project, {left, right, top, bottom}, color);
  ctx.restore();
  if (!complexPanel.hidden) drawRootPlane(complexCanvas, complexCtx, complexRoots, root => root.im !== 0, color, true);
  drawRootPlane(locusCanvas, locusCtx, realRoots.concat(complexRoots), () => true, color, false);
}

function inChart({x, y}) {
  return chart && x >= chart.left && x <= chart.right && y >= chart.top && y <= chart.bottom;
}

function position(event) {
  const rect = canvas.getBoundingClientRect();
  return {x: event.clientX - rect.left, y: event.clientY - rect.top};
}

function reset() {
  centerX = centerY = 0;
  zoom = 1;
  manualView = false;
  fitRealRoots();
  scheduleDraw();
}

function zoomBy(factor, anchor) {
  if (!chart) return;
  manualView = true;
  const next = Math.min(1e7, Math.max(Math.min(1e-7, zoom), zoom * factor));
  if (anchor && inChart(anchor)) {
    centerX += (chart.worldX(anchor.x) - centerX) * (1 - zoom / next);
    centerY += (chart.worldY(anchor.y) - centerY) * (1 - zoom / next);
  }
  zoom = next;
  scheduleDraw();
}

canvas.addEventListener("pointerdown", event => {
  if (event.button !== 0 || !inChart(position(event))) return;
  drag = { id: event.pointerId, point: position(event), centerX, centerY, scale: chart.scale };
  canvas.setPointerCapture(event.pointerId);
  canvas.classList.add("dragging");
  scheduleDraw();
});
canvas.addEventListener("pointermove", event => {
  pointer = position(event);
  if (drag && drag.id === event.pointerId) {
    manualView = true;
    centerX = drag.centerX - (pointer.x - drag.point.x) / drag.scale;
    centerY = drag.centerY + (pointer.y - drag.point.y) / drag.scale;
  }
  scheduleDraw();
});
canvas.addEventListener("pointerleave", () => {
  pointer = null;
  scheduleDraw();
});
canvas.addEventListener("lostpointercapture", event => {
  if (drag?.id === event.pointerId) {
    drag = null;
    canvas.classList.remove("dragging");
    scheduleDraw();
  }
});
canvas.addEventListener("wheel", event => {
  const anchor = position(event);
  if (!inChart(anchor)) return;
  event.preventDefault();
  const delta = Math.max(-180, Math.min(180, event.deltaY * (event.deltaMode ? 16 : 1)));
  zoomBy(Math.exp(-delta * .003), anchor);
}, {passive: false});
canvas.addEventListener("keydown", event => {
  if (!chart) return;
  const pan = 38 / chart.scale;
  switch (event.key) {
    case "ArrowLeft": centerX -= pan; break;
    case "ArrowRight": centerX += pan; break;
    case "ArrowUp": centerY += pan; break;
    case "ArrowDown": centerY -= pan; break;
    case "+": case "=": zoomBy(1.35); break;
    case "-": zoomBy(1 / 1.35); break;
    default: return;
  }
  manualView = true;
  event.preventDefault();
  scheduleDraw();
});
byId("zoom-in").addEventListener("click", () => zoomBy(1.35));
byId("zoom-out").addEventListener("click", () => zoomBy(1 / 1.35));
byId("reset-view").addEventListener("click", reset);

function setGain(value) {
  gain = Math.max(gainMin, Math.min(gainMax, roundGain(value)));
  rootResultsDirty = true;
  gainField.value = gain;
  gainSlider.value = gain;
  gainSlider.setAttribute("aria-valuetext", String(gain));
  byId("active-range").textContent = "K " + format(Sweep.anchor(gainMin, gainMax)) + " → " + format(gain);
  scheduleDraw();
}

function roundGain(value) {
  return Number(value.toFixed(3));
}

gainSlider.addEventListener("input", () => setGain(gainSlider.valueAsNumber));
gainField.addEventListener("change", () => {
  setGain(Number.isFinite(gainField.valueAsNumber) ? gainField.valueAsNumber : gain);
});
function setRange() {
  const lower = roundGain(minField.valueAsNumber);
  const upper = roundGain(maxField.valueAsNumber);
  const error = byId("gain-error");
  if (!Number.isFinite(lower) || !Number.isFinite(upper) || !Number.isFinite(upper - lower) || lower >= upper) {
    error.textContent = "Enter a finite range with Min below Max.";
    error.hidden = false;
    return;
  }
  error.hidden = true;
  gainMin = lower;
  gainMax = upper;
  minField.value = lower;
  maxField.value = upper;
  gainSlider.min = lower;
  gainSlider.max = upper;
  setGain(gain);
  requestSweep();
}
minField.addEventListener("change", setRange);
maxField.addEventListener("change", setRange);

byId("equation-form").addEventListener("submit", event => {
  event.preventDefault();
  applyPolynomials();
});
input.addEventListener("keydown", event => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    applyPolynomials();
  }
});
byId("real-detail").addEventListener("toggle", () => updateRootList("real-detail", "real-values", realRoots));
byId("complex-detail").addEventListener("toggle", () => updateRootList("complex-detail", "complex-values", complexRoots));

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const light = theme === "light";
  byId("theme").setAttribute("aria-pressed", String(light));
  byId("theme").textContent = light ? "Dark mode" : "Light mode";
  scheduleDraw();
}
byId("theme").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  setTheme(next);
  try { localStorage.setItem("locus-theme", next); } catch {}
});
try { setTheme(localStorage.getItem("locus-theme") === "light" ? "light" : "dark"); } catch {}

applyPolynomials();
setGain(gain);
resize();
new ResizeObserver(resize).observe(canvas);
new ResizeObserver(scheduleDraw).observe(locusCanvas);
