"use strict";

const byId = id => document.getElementById(id);
const canvas = byId("plot");
const ctx = canvas.getContext("2d");
const complexCanvas = byId("complex-plot");
const complexCtx = complexCanvas.getContext("2d");
const locusCanvas = byId("locus-plot");
const locusCtx = locusCanvas.getContext("2d");
const input = byId("equations");
const numberFormat = new Intl.NumberFormat("en", {maximumFractionDigits: 1, useGrouping: false});
const colors = ["--curve-1", "--curve-2", "--curve-3", "--curve-4", "--curve-5", "--curve-6"];
let curves = [];
let expressionId = 0;
let expressionTimer;
const graphParameters = new Map();
let sweepParameter;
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
let locusGain = 0;
let locusMax = 25;
let locusFrame = 0;
let locusPolynomial = null;
let locusRoots = [];
let locusRootsDirty = true;
let landmarks = [];
let locusParameters;
const planeViews = new Map([complexCanvas, locusCanvas].map(surface => [surface, {zoom: 1, x: 0, y: 0, spacing: 1}]));
const markerPointers = new WeakMap();
const plotSweep = createSweep(byId("plot-sweep-status"), scheduleDraw);
const locusSweep = createSweep(byId("locus-status"), scheduleLocusDraw);

function format(value) {
  if (value === 0) return "0";
  const magnitude = Math.abs(value);
  const formatted = magnitude < .1 || magnitude >= 100000
    ? value.toExponential(1)
    : numberFormat.format(value);
  return formatted.replace(/^-/, "−");
}

function rootLabel(root, exact = false) {
  const {re, im, count} = root;
  const coordinate = exact ? value => String(value).replace(/^-/, "−") : format;
  if (!im) return coordinate(re) + (count > 1 ? " ×" + count : "");
  const imaginary = coordinate(Math.abs(im)) + "i";
  const label = re ? coordinate(re) + (im < 0 ? " − " : " + ") + imaginary : (im < 0 ? "−" : "") + imaginary;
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

function createSweep(status, redraw) {
  let worker = null;
  let revision = 0;
  const sweep = {samples: [], start};

  function start(sources, max, colorIndices, min = 0) {
    const request = ++revision;
    sweep.samples = [];
    worker?.terminate();
    worker = null;
    if (!sources.length) {
      status.hidden = true;
      redraw();
      return;
    }
    const options = {sources, min, max};
    status.textContent = "Sampling the range…";
    status.hidden = false;
    const receive = ({samples, done, skipped}) => {
      if (request !== revision) return;
      if (colorIndices) {
        for (const sample of samples) {
          for (const root of sample.roots) root.index = colorIndices[root.index];
        }
      }
      sweep.samples.push(...samples);
      if (done) {
        status.hidden = !skipped;
        status.textContent = skipped ? "Some gains could not be solved reliably." : "";
        worker?.terminate();
        worker = null;
      }
      redraw();
    };
    const fallback = () => {
      if (request !== revision) return;
      worker?.terminate();
      worker = null;
      sweep.samples = [];
      Sweep.sample(options, receive, () => request !== revision);
    };
    try {
      worker = new Worker("./locus.js");
      worker.addEventListener("message", event => receive(event.data));
      worker.addEventListener("error", fallback, {once: true});
      worker.postMessage(options);
    } catch {
      fallback();
    }
  }
  return sweep;
}

const graphToken = /(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z][a-z0-9_]*/gi;
const graphReserved = new Set(["x", "y", "pi", "e", "sqrt", "cbrt", "abs"]);

function parameterNames(sources) {
  const definitions = new Set(sources.flatMap(source => {
    const match = /^([a-z][a-z0-9_]*)\s*\(\s*x\s*\)\s*=/i.exec(source);
    return match ? [match[1].toLowerCase()] : [];
  }));
  const names = new Map();
  for (const source of sources) for (const match of source.matchAll(graphToken)) {
    const name = match[0].toLowerCase();
    if (!/^[a-z]/.test(name) || graphReserved.has(name) || definitions.has(name) || names.has(name) ||
        /^\s*\(/.test(source.slice(match.index + match[0].length))) continue;
    names.set(name, match[0]);
  }
  return names;
}

function substituteParameters(source, swept) {
  return source.replace(graphToken, token => {
    const name = token.toLowerCase();
    if (!graphParameters.has(name)) return token;
    return name === swept ? "K" : "(" + graphParameters.get(name).value + ")";
  });
}

function syncParameters(sources) {
  const names = parameterNames(sources);
  const container = byId("graph-parameters");
  for (const [name, parameter] of graphParameters) {
    if (names.has(name)) continue;
    parameter.element.remove();
    graphParameters.delete(name);
  }
  for (const [name, displayName] of names) {
    if (!graphParameters.has(name)) addParameter(name, container);
    const element = graphParameters.get(name).element;
    element.querySelector(".parameter-name").textContent = displayName;
    element.querySelector(".parameter-value").setAttribute("aria-label", displayName + " value");
    element.querySelector(".parameter-min").previousElementSibling.textContent = "Min " + displayName;
    element.querySelector(".parameter-max").previousElementSibling.textContent = "Max " + displayName;
  }
  container.hidden = !names.size;
  if (!graphParameters.has(sweepParameter)) sweepParameter = names.keys().next().value;
}

function addParameter(name, container) {
  const element = byId("graph-parameter-template").content.firstElementChild.cloneNode(true);
  const parameter = {element, value: 0, min: -10, max: 10};
  graphParameters.set(name, parameter);
  const find = part => element.querySelector(".parameter-" + part);
  const field = find("value"), slider = find("slider");
  const min = find("min"), max = find("max"), error = find("error");
  slider.id = "parameter-slider-" + name;
  find("name").htmlFor = slider.id;

  const round = value => Number(value.toFixed(3));
  function showValue() {
    field.value = format(parameter.value).replace("−", "-");
    slider.value = parameter.value;
    slider.setAttribute("aria-valuetext", format(parameter.value));
  }
  function showRange() {
    field.min = slider.min = parameter.min;
    field.max = slider.max = parameter.max;
    min.value = format(parameter.min).replace("−", "-");
    max.value = format(parameter.max).replace("−", "-");
  }
  function changeValue(value, rangeChanged = false) {
    if (Number.isFinite(value)) parameter.value = Math.max(parameter.min, Math.min(parameter.max, round(value)));
    showValue();
    const restartSweep = rangeChanged || sweepParameter !== name;
    sweepParameter = name;
    applyExpressions(restartSweep);
  }
  function changeRange(event) {
    const lower = event.target === min ? round(min.valueAsNumber) : parameter.min;
    const upper = event.target === max ? round(max.valueAsNumber) : parameter.max;
    error.hidden = Number.isFinite(lower) && Number.isFinite(upper) && lower < upper;
    if (!error.hidden) {
      error.textContent = "Min must be less than Max.";
      return;
    }
    parameter.min = lower;
    parameter.max = upper;
    showRange();
    changeValue(parameter.value, true);
  }
  slider.addEventListener("input", () => changeValue(slider.valueAsNumber));
  field.addEventListener("change", () => changeValue(field.valueAsNumber));
  min.addEventListener("change", changeRange);
  max.addEventListener("change", changeRange);
  showRange();
  showValue();
  container.append(element);
}

function applyExpressions(restartSweep = true) {
  clearTimeout(expressionTimer);
  const fields = [...input.querySelectorAll("input")];
  const sources = fields.map(field => field.value.trim());
  syncParameters(sources);
  const expressions = sources.map(source => substituteParameters(source));
  const compile = GraphFunctions.program(expressions);
  const error = byId("equation-error");
  const messages = [];
  curves = [];
  for (const [row, field] of fields.entries()) {
    const source = expressions[row];
    const index = row % colors.length;
    field.parentElement.style.setProperty("--expression-color", "var(" + colors[index] + ")");
    field.removeAttribute("aria-invalid");
    if (!source) continue;
    try {
      const polynomialSource = source.replace(/^[a-z][a-z0-9_]*\s*\(\s*x\s*\)\s*=/i, "y=");
      let polynomial;
      if (!/^x\s*=/i.test(source)) {
        try { polynomial = Polynomial.compile(polynomialSource); } catch {}
      }
      const evaluate = polynomial || compile(source);
      curves.push({evaluate, polynomial, index, row});
    } catch (problem) {
      field.setAttribute("aria-invalid", "true");
      messages.push("Expression " + (row + 1) + " · " + problem.message);
    }
  }
  error.textContent = messages.join(" ");
  error.hidden = !messages.length;
  rootResultsDirty = true;
  scheduleDraw();
  if (restartSweep) requestPlotSweep(sources);
}

function requestPlotSweep(sources) {
  const parameter = graphParameters.get(sweepParameter);
  const polynomials = [];
  const indices = [];
  if (parameter) {
    for (const curve of curves) {
      const source = substituteParameters(sources[curve.row], sweepParameter)
        .replace(/^[a-z][a-z0-9_]*\s*\(\s*x\s*\)\s*=/i, "y=");
      if (!curve.polynomial || !/\bK\b/.test(source)) continue;
      try {
        Polynomial.compile(source);
        polynomials.push(source);
        indices.push(curve.index);
      } catch {}
    }
  }
  plotSweep.start(polynomials, parameter?.max, indices, parameter?.min);
}

function addExpression(value = "", focus = true) {
  const row = document.createElement("div");
  const field = document.createElement("input");
  const remove = document.createElement("button");
  row.className = "expression-row";
  row.style.setProperty("--expression-color", "var(" + colors[input.children.length % colors.length] + ")");
  field.id = "expression-" + ++expressionId;
  field.type = "text";
  field.setAttribute("aria-label", "Expression " + expressionId);
  field.setAttribute("aria-describedby", "equation-error");
  field.maxLength = 1000;
  field.spellcheck = false;
  field.autocomplete = "off";
  field.value = value;
  field.placeholder = "Enter an equation";
  remove.type = "button";
  remove.className = "button icon-button";
  remove.textContent = "×";
  remove.setAttribute("aria-label", "Remove expression " + expressionId);
  remove.addEventListener("click", () => {
    const next = row.nextElementSibling || row.previousElementSibling;
    row.remove();
    if (next) next.querySelector("input").focus();
    else addExpression();
    applyExpressions();
  });
  field.addEventListener("input", () => {
    clearTimeout(expressionTimer);
    expressionTimer = setTimeout(applyExpressions, 200);
  });
  row.append(field, remove);
  input.append(row);
  if (focus) field.focus();
}

function requestLocusSweep() {
  if (locusPolynomial) locusSweep.start([locusPolynomial.source], locusMax);
}

function readTransferPolynomial(id, name) {
  const field = byId(id);
  const value = field.value.trim();
  if (!value || value.length > 450 || /[xk=]/i.test(value)) {
    field.setAttribute("aria-invalid", "true");
    throw new Error(name + " must be a polynomial in s, without K or an equals sign.");
  }
  try {
    const source = value.replace(/s/gi, "X");
    const evaluate = Polynomial.compile(source);
    const roots = PolynomialRoots.solve(evaluate, 0);
    if (!roots) throw new Error("The zero polynomial has no discrete root locations.");
    return {source, roots, evaluate};
  } catch (problem) {
    field.setAttribute("aria-invalid", "true");
    throw new Error(name + " · " + problem.message);
  }
}

function applyTransfer(event) {
  event?.preventDefault();
  const error = byId("transfer-error");
  for (const id of ["numerator", "denominator"]) byId(id).removeAttribute("aria-invalid");
  try {
    const numerator = readTransferPolynomial("numerator", "Numerator");
    const denominator = readTransferPolynomial("denominator", "Denominator");
    const source = "(" + denominator.source + ") + K*(" + numerator.source + ")";
    const fixed = [
      ...denominator.roots.map(root => ({...root, kind: "Pole", index: 0})),
      ...numerator.roots.map(root => ({...root, kind: "Zero", index: 0})),
    ];
    locusPolynomial = {source, evaluate: Polynomial.compile(source)};
    landmarks = fixed;
    locusParameters = {numerator, denominator};
    updateLocusParameters();
    byId("landmarks").hidden = false;
    byId("pole-key").hidden = !landmarks.some(root => root.kind === "Pole");
    byId("zero-key").hidden = !landmarks.some(root => root.kind === "Zero");
    updateLandmarkList();
    error.hidden = true;
    locusRootsDirty = true;
    requestLocusSweep();
    scheduleLocusDraw();
  } catch (problem) {
    error.textContent = problem.message;
    error.hidden = false;
  }
}

function updateLandmarkList() {
  if (!byId("landmarks").open) return;
  const items = landmarks.map(root => {
    const item = document.createElement("li");
    item.textContent = (root.kind === "Zero" ? "○ " : "× ") + root.kind + " " + rootLabel(root);
    return item;
  });
  if (!items.length) {
    const item = document.createElement("li");
    item.textContent = "No finite poles or zeros.";
    items.push(item);
  }
  byId("landmark-values").replaceChildren(...items);
}

function updateLocusParameters() {
  if (!byId("locus-parameters").open || !locusParameters) return;
  const {numerator, denominator} = locusParameters;
  const rows = LocusDetails.analyze(PolynomialRoots, numerator, denominator, format, rootLabel);
  byId("locus-parameter-values").replaceChildren(...rows.flatMap(([label, value]) => {
    const term = document.createElement("dt");
    const description = document.createElement("dd");
    term.textContent = label;
    description.textContent = value;
    return [term, description];
  }));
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

function scheduleLocusDraw() {
  if (!locusFrame) locusFrame = requestAnimationFrame(drawLocus);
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
  for (const curve of curves) {
    if (!curve.polynomial) continue;
    const {index, row} = curve;
    try {
      const roots = PolynomialRoots.solve(curve.evaluate, 0);
      if (!roots) {
        messages.push("Expression " + (row + 1) + " is zero for every X.");
        continue;
      }
      for (const root of roots) {
        (root.im === 0 ? realRoots : complexRoots).push({...root, index});
      }
    } catch (problem) {
      messages.push("Expression " + (row + 1) + " · " + problem.message);
    }
  }
  const status = byId("root-status");
  status.textContent = messages.join(" ");
  status.hidden = !messages.length;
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

function paintDots(context, project, accepts, color, samples, selectedGain) {
  const {clientWidth, clientHeight} = context.canvas;
  const cells = new Map();
  for (const sample of samples) {
    const active = sample.k <= selectedGain;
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

function paintMarkers(context, roots, project, bounds, color, fixed = []) {
  const hover = markerPointers.get(context.canvas);
  let nearest = null;
  let distance = 15;
  function drawMarker(root) {
    const {x, y} = project(root);
    if (!Number.isFinite(x) || !Number.isFinite(y) ||
        x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return;
    const stroke = color(root.kind === "Zero" ? "--zero" : root.kind === "Pole" ? "--muted" : colors[root.index]);
    if (root.kind === "Zero") {
      context.beginPath();
      context.arc(x, y, 7, 0, 2 * Math.PI);
      context.strokeStyle = color("--plot");
      context.lineWidth = 4;
      context.stroke();
      context.strokeStyle = stroke;
      context.lineWidth = 2;
      context.stroke();
    } else {
      const radius = root.kind === "Pole" ? 7 : roots.length > 60 ? 3 : 4;
      cross(context, x, y, stroke, color("--plot"), radius);
    }
    if (!hover) return;
    const gap = Math.hypot(x - hover.x, y - hover.y);
    if (gap < distance || (gap === distance && (root.kind || !nearest?.root.kind))) {
      nearest = {x, y, root, stroke};
      distance = gap;
    }
  }
  fixed.filter(root => root.kind === "Pole").forEach(drawMarker);
  roots.forEach(drawMarker);
  fixed.filter(root => root.kind === "Zero").forEach(drawMarker);
  if (!nearest) return;
  const {x, y, root, stroke} = nearest;
  const label = (root.kind ? root.kind + " " : "") + rootLabel(root, Boolean(root.kind));
  context.font = "600 11px ui-monospace, Consolas, monospace";
  context.textAlign = "left";
  const w = Math.min(bounds.right - bounds.left, Math.ceil(context.measureText(label).width) + 14);
  const px = Math.max(bounds.left, Math.min(bounds.right - w, x - w / 2));
  const py = y - 34 >= bounds.top ? y - 34 : Math.min(bounds.bottom - 23, y + 10);
  context.fillStyle = color("--surface");
  context.fillRect(px, py, w, 23);
  context.strokeStyle = color("--line");
  context.lineWidth = 1;
  context.strokeRect(px, py, w, 23);
  context.fillStyle = stroke;
  context.fillText(label, px + 7, py + 15, w - 14);
}

function drawRootPlane(canvas, context, roots, accepts, color, samples, selectedGain, fixed = []) {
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
  for (const root of fixed) include(root);
  for (const sample of samples) for (const root of sample.roots) if (accepts(root)) include(root);
  extent ||= 2;
  const view = planeViews.get(canvas);
  const spacing = view.spacing = halfSpan * .81 * view.zoom;
  const x = re => originX + (re / extent - view.x) * spacing;
  const y = im => originY - (im / extent - view.y) * spacing;
  const ideal = extent * (47 / spacing);
  const step = ideal > 1e-290 && ideal < 1e290 ? gridStep(ideal) : extent;
  const tickSize = step / extent;
  const minTick = (center, halfSize) => Math.ceil((center - halfSize / spacing) / tickSize);
  const maxTick = (center, halfSize) => Math.floor((center + halfSize / spacing) / tickSize);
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
  for (let offset = 0, first = minTick(view.x, halfWidth); offset < 101; offset++) {
    const tick = first + offset;
    if (tick > maxTick(view.x, halfWidth)) break;
    const value = tick * step;
    if (!Number.isFinite(value)) continue;
    const px = x(value);
    line(px, top, px, bottom, tick);
    if (px < right - 22) context.fillText(format(value), px, bottom + 17);
  }
  context.textAlign = "right";
  for (let offset = 0, first = minTick(view.y, halfHeight); offset < 101; offset++) {
    const tick = first + offset;
    if (tick > maxTick(view.y, halfHeight)) break;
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
  context.save();
  context.beginPath();
  context.rect(left, top, right - left, bottom - top);
  context.clip();
  paintDots(context, project, accepts, color, samples, selectedGain);
  context.restore();
  paintMarkers(context, roots, project, {left, right, top, bottom}, color, fixed);
}
function drawImplicit(evaluate, worldX, worldY, {left, right, top, bottom}) {
  const columns = Math.ceil((right - left) / 5);
  const rows = Math.ceil((bottom - top) / 5);
  const positions = Array.from({length: columns + 1}, (_, i) => left + (right - left) * i / columns);
  const worldXs = positions.map(worldX);
  const sample = y => {
    const world = worldY(y);
    return worldXs.map((x, column) => ({x: positions[column], y, value: evaluate(x, 0, world)}));
  };
  function triangle(a, b, c) {
    const corners = [a, b, c];
    if (corners.some(point => !Number.isFinite(point.value))) return;
    const crossings = [];
    for (let i = 0; i < 3; i++) {
      const start = corners[i], end = corners[(i + 1) % 3];
      if ((start.value < 0) === (end.value < 0)) continue;
      const magnitude = Math.max(Math.abs(start.value), Math.abs(end.value));
      const first = Math.abs(start.value) / magnitude;
      const t = first / (first + Math.abs(end.value) / magnitude);
      crossings.push([start.x + t * (end.x - start.x), start.y + t * (end.y - start.y)]);
    }
    if (crossings.length === 2) {
      ctx.moveTo(...crossings[0]);
      ctx.lineTo(...crossings[1]);
    }
  }
  ctx.beginPath();
  let previous = sample(top);
  for (let row = 1; row <= rows; row++) {
    const current = sample(top + (bottom - top) * row / rows);
    for (let column = 0; column < columns; column++) {
      triangle(previous[column], previous[column + 1], current[column + 1]);
      triangle(previous[column], current[column + 1], current[column]);
    }
    previous = current;
  }
  ctx.stroke();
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
  for (const {index, evaluate} of curves) {
    ctx.strokeStyle = color(colors[index]);
    if (evaluate.implicit) {
      drawImplicit(evaluate, worldX, worldY, {left, right, top, bottom});
      continue;
    }
    const at = x => {
      const y = pixelY(evaluate(worldX(x), 0));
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
        if (!Number.isFinite(y) || (y0 < top && y1 > bottom) || (y1 < top && y0 > bottom)) drawing = false;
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
  const sweepValue = graphParameters.get(sweepParameter)?.value ?? 0;
  paintDots(ctx, project, root => root.im === 0, color, plotSweep.samples, sweepValue);
  paintMarkers(ctx, realRoots, project, {left, right, top, bottom}, color);
  ctx.restore();
  drawRootPlane(complexCanvas, complexCtx, complexRoots, root => root.im !== 0, color,
    complexRoots.length ? plotSweep.samples : [], sweepValue);
}

function drawLocus() {
  locusFrame = 0;
  if (locusRootsDirty && locusPolynomial) {
    locusRootsDirty = false;
    const status = byId("locus-root-error");
    try {
      const roots = PolynomialRoots.solve(locusPolynomial.evaluate, locusGain);
      if (!roots) throw new Error("The characteristic polynomial is zero for every s at this gain.");
      locusRoots = roots.map(root => ({...root, index: 0}));
      status.hidden = true;
    } catch (problem) {
      locusRoots = [];
      status.textContent = problem.message;
      status.hidden = false;
    }
    updateRootList("locus-roots", "locus-root-values", locusRoots);
  }
  drawRootPlane(locusCanvas, locusCtx, locusRoots, () => true, colorStyles(), locusSweep.samples, locusGain, landmarks);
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

function bindPlaneView(surface, prefix, redraw) {
  const view = planeViews.get(surface);
  let pan;
  surface.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    pan = {id: event.pointerId, x: event.clientX, y: event.clientY,
      centerX: view.x, centerY: view.y, spacing: view.spacing};
    surface.setPointerCapture(event.pointerId);
    surface.classList.add("dragging");
    markerPointers.delete(surface);
    redraw();
  });
  surface.addEventListener("pointermove", event => {
    if (pan?.id !== event.pointerId) return;
    view.x = pan.centerX - (event.clientX - pan.x) / pan.spacing;
    view.y = pan.centerY + (event.clientY - pan.y) / pan.spacing;
    redraw();
  });
  surface.addEventListener("lostpointercapture", event => {
    if (pan?.id !== event.pointerId) return;
    pan = null;
    surface.classList.remove("dragging");
    redraw();
  });
  function change(factor) {
    view.zoom = Math.max(.01, Math.min(10000, view.zoom * factor));
    redraw();
  }
  byId(prefix + "-zoom-in").addEventListener("click", () => change(1.35));
  byId(prefix + "-zoom-out").addEventListener("click", () => change(1 / 1.35));
  byId(prefix + "-zoom-reset").addEventListener("click", () => {
    Object.assign(view, {zoom: 1, x: 0, y: 0});
    redraw();
  });
  surface.addEventListener("wheel", event => {
    event.preventDefault();
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1);
    change(Math.exp(-Math.max(-180, Math.min(180, delta)) * .003));
  }, {passive: false});
}

bindPlaneView(complexCanvas, "complex", scheduleDraw);
bindPlaneView(locusCanvas, "locus", scheduleLocusDraw);

function bindGainControls(prefix, onGain, onRange) {
  const slider = byId(prefix);
  const field = byId(prefix + "-value");
  const maximum = byId(prefix + "-max");
  const error = byId(prefix + "-error");
  const round = value => Number(value.toFixed(3));
  let selected = slider.valueAsNumber;
  let max = Number(slider.max);

  function setGain(value) {
    if (Number.isFinite(value)) selected = Math.max(0, Math.min(max, round(value)));
    field.value = format(selected);
    slider.value = selected;
    slider.setAttribute("aria-valuetext", format(selected));
    onGain(selected);
  }
  slider.addEventListener("input", () => setGain(slider.valueAsNumber));
  field.addEventListener("change", () => setGain(field.valueAsNumber));
  maximum.addEventListener("change", () => {
    const upper = round(maximum.valueAsNumber);
    if (!Number.isFinite(upper) || upper < .001) {
      error.textContent = "Max K must be at least 0.001.";
      error.hidden = false;
      return;
    }
    error.hidden = true;
    max = upper;
    field.max = slider.max = max;
    maximum.value = format(max);
    setGain(selected);
    onRange(max);
  });
  setGain(selected);
}

bindGainControls("locus-gain", value => {
  locusGain = value;
  locusRootsDirty = true;
  byId("active-range").textContent = "K 0 → " + format(locusGain);
  scheduleLocusDraw();
}, max => {
  locusMax = max;
  requestLocusSweep();
});

byId("transfer-form").addEventListener("submit", applyTransfer);
byId("landmarks").addEventListener("toggle", updateLandmarkList);
byId("locus-parameters").addEventListener("toggle", updateLocusParameters);
byId("locus-roots").addEventListener("toggle", () => updateRootList("locus-roots", "locus-root-values", locusRoots));
for (const surface of [canvas, complexCanvas, locusCanvas]) {
  const redraw = surface === locusCanvas ? scheduleLocusDraw : scheduleDraw;
  surface.addEventListener("pointermove", event => {
    if (surface.classList.contains("dragging")) return;
    const bounds = surface.getBoundingClientRect();
    markerPointers.set(surface, {x: event.clientX - bounds.left, y: event.clientY - bounds.top});
    redraw();
  });
  surface.addEventListener("pointerleave", () => {
    markerPointers.delete(surface);
    redraw();
  });
}

byId("add-expression").addEventListener("click", () => addExpression());
byId("equation-form").addEventListener("submit", event => {
  event.preventDefault();
  applyExpressions();
});
byId("real-detail").addEventListener("toggle", () => updateRootList("real-detail", "real-values", realRoots));
byId("complex-detail").addEventListener("toggle", () => updateRootList("complex-detail", "complex-values", complexRoots));

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const light = theme === "light";
  byId("theme").setAttribute("aria-pressed", String(light));
  byId("theme").textContent = light ? "Dark mode" : "Light mode";
  scheduleDraw();
  scheduleLocusDraw();
}
byId("theme").addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
  setTheme(next);
  try { localStorage.setItem("locus-theme", next); } catch {}
});
try { setTheme(localStorage.getItem("locus-theme") === "light" ? "light" : "dark"); } catch {}

addExpression("y = x^2", false);
applyExpressions();
applyTransfer();
resize();
new ResizeObserver(resize).observe(canvas);
new ResizeObserver(scheduleLocusDraw).observe(locusCanvas);
