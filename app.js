"use strict";

const byId = id => document.getElementById(id);
const canvas = byId("plot");
const ctx = canvas.getContext("2d");
const complexCanvas = byId("complex-plot");
const complexCtx = complexCanvas.getContext("2d");
const complexPanel = byId("complex-panel");
const input = byId("equations");
const gainSlider = byId("gain");
const gainField = byId("gain-value");
const minField = byId("gain-min");
const maxField = byId("gain-max");
const numberFormat = new Intl.NumberFormat("en", {maximumFractionDigits: 4, useGrouping: false});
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

function format(value) {
  if (value === 0) return "0";
  const magnitude = Math.abs(value);
  const formatted = magnitude < .0001 || magnitude >= 100000
    ? value.toExponential(2)
    : numberFormat.format(value);
  return formatted.replace(/^-/, "−");
}

function updateLegend() {
  const legend = byId("legend");
  const entries = curves.map(({source}, index) => {
    const entry = document.createElement("span");
    const swatch = document.createElement("i");
    swatch.style.backgroundColor = "var(" + colors[index] + ")";
    swatch.setAttribute("aria-hidden", "true");
    entry.append(swatch, source);
    return entry;
  });
  legend.replaceChildren(...entries);
}

function applyPolynomials(resetView = false) {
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
    if (resetView) reset();
    rootResultsDirty = true;
    updateLegend();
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

function rootCount(roots) {
  return roots.reduce((total, root) => total + root.count, 0);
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
  const real = rootCount(realRoots);
  const nonreal = rootCount(complexRoots);
  byId("real-count").textContent = (real === 1 ? "1 real root." : real + " real roots.") +
    (messages.length ? " " + messages.join(" ") : "");
  byId("complex-count").textContent = nonreal + " nonreal roots.";
  complexPanel.hidden = !nonreal;
  byId("planes").classList.toggle("has-complex", nonreal > 0);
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

function drawComplex(color) {
  if (complexPanel.hidden) return;
  const {width, height} = complexCanvas.getBoundingClientRect();
  if (!width || !height) return;
  const density = Math.min(window.devicePixelRatio || 1, 3);
  if (complexCanvas.width !== Math.round(width * density) || complexCanvas.height !== Math.round(height * density)) {
    complexCanvas.width = Math.round(width * density);
    complexCanvas.height = Math.round(height * density);
  }
  complexCtx.setTransform(density, 0, 0, density, 0, 0);
  complexCtx.clearRect(0, 0, width, height);
  const left = 51, right = width - 21, top = 25, bottom = height - 32;
  const originX = (left + right) / 2, originY = (top + bottom) / 2;
  const spacing = Math.min(right - left, bottom - top) / 5;
  let largest = 0;
  for (const {re, im} of complexRoots) largest = Math.max(largest, Math.abs(re), Math.abs(im));
  const step = largest > 1e-290 && largest < 1e290 ? gridStep(largest / 2) : largest;
  const x = re => originX + re / step * spacing;
  const y = im => originY - im / step * spacing;
  complexCtx.font = "11px ui-monospace, Consolas, monospace";
  complexCtx.fillStyle = color("--muted");
  complexCtx.lineWidth = 1;
  for (let tick = -2; tick <= 2; tick++) {
    const px = originX + tick * spacing, py = originY - tick * spacing;
    complexCtx.strokeStyle = color(tick ? "--grid" : "--axis");
    complexCtx.beginPath();
    complexCtx.moveTo(px, top);
    complexCtx.lineTo(px, bottom);
    complexCtx.moveTo(left, py);
    complexCtx.lineTo(right, py);
    complexCtx.stroke();
    const value = tick * step;
    if (Number.isFinite(value)) {
      complexCtx.textAlign = "center";
      complexCtx.fillText(format(value), px, bottom + 17);
      complexCtx.textAlign = "right";
      complexCtx.fillText(format(value), left - 7, py + 4);
    }
  }
  complexCtx.fillStyle = color("--ink");
  complexCtx.fillText("Re", right, bottom + 17);
  complexCtx.textAlign = "left";
  complexCtx.fillText("Im", left, top - 7);
  const radius = complexRoots.length > 60 ? 3 : 4;
  for (const root of complexRoots) cross(complexCtx, x(root.re), y(root.im), color(colors[root.index]), color("--plot"), radius);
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

  for (const root of realRoots) {
    const x = pixelX(root.re);
    const y = pixelY(0);
    if (inChart({x, y})) cross(ctx, x, y, color(colors[root.index]), color("--plot"), 4);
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

  const coordinates = byId("coordinates");
  if (pointer && !drag && inChart(pointer)) {
    ctx.setLineDash([4, 4]);
    line(pointer.x, top, pointer.x, bottom, axis);
    line(left, pointer.y, right, pointer.y, axis);
    ctx.setLineDash([]);
    coordinates.value = "X " + format(worldX(pointer.x)) + " · Y " + format(worldY(pointer.y));
  } else {
    coordinates.value = "";
  }
  ctx.restore();
  drawComplex(color);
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
  gain = Math.max(gainMin, Math.min(gainMax, value));
  rootResultsDirty = true;
  gainField.value = gain;
  gainSlider.value = gain;
  gainSlider.setAttribute("aria-valuetext", format(gain));
  scheduleDraw();
}

gainSlider.addEventListener("input", () => setGain(gainSlider.valueAsNumber));
gainField.addEventListener("change", () => {
  setGain(Number.isFinite(gainField.valueAsNumber) ? gainField.valueAsNumber : gain);
});
function setRange() {
  const lower = minField.valueAsNumber;
  const upper = maxField.valueAsNumber;
  const error = byId("gain-error");
  if (!Number.isFinite(lower) || !Number.isFinite(upper) || !Number.isFinite(upper - lower) || lower >= upper) {
    error.textContent = "Enter a finite range with Min below Max.";
    error.hidden = false;
    return;
  }
  error.hidden = true;
  gainMin = lower;
  gainMax = upper;
  gainSlider.min = lower;
  gainSlider.max = upper;
  gainSlider.step = "any";
  setGain(gain);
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
for (const button of document.querySelectorAll("[data-equation]")) {
  button.addEventListener("click", () => {
    input.value = button.dataset.equation;
    applyPolynomials(true);
  });
}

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
resize();
new ResizeObserver(resize).observe(canvas);
