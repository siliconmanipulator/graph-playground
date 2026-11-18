"use strict";

(() => {
  const get = id => document.getElementById(id);
  const pad = get("scribble-pad");
  const toggle = get("open-pad");
  const canvas = get("pad-canvas");
  const ink = canvas.getContext("2d");
  const background = get("pad-background");
  const paperContext = background.getContext("2d");
  const tools = [
    ["select", "Select and move", "M4 3l14 10-7 1-3 7z"],
    ["pen", "Pen", "M4 20l4-1 11-11-3-3L5 16z M14 7l3 3 M16 5l2-2 3 3-2 2"],
    ["highlight", "Highlighter", "M4 20h9 M6 16l-1 2h4l2-2 M6 16l-1-1L16 4l4 4L9 19z"],
    ["erase", "Eraser", "M8 20l-5-5 10-10 7 7-8 8z M7 11l7 7 M12 20h9"],
    ["line", "Straight line", "M4 20L20 4"],
    ["arrow", "Arrow", "M4 20L20 4 M11 4h9v9"],
    ["rectangle", "Rectangle", "M4 6h16v12H4z"],
    ["circle", "Circle", "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0z"],
    ["ellipse", "Ellipse", "M21 12a9 6 0 1 1-18 0 9 6 0 1 1 18 0z"],
    ["polygon", "Polygon", "M12 3l8 6-3 11H7L4 9z"],
    ["text", "Text", "M5 6V4h14v2 M12 4v16 M8 20h8"],
    ["pan", "Hand (pan)", "M8 13V7a1.5 1.5 0 0 1 3 0v4-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v5-2a1.5 1.5 0 0 1 3 0v5a6 6 0 0 1-6 6h-2a5 5 0 0 1-4-2l-4-5a1.5 1.5 0 0 1 2-2l2 2"]
  ];
  const toolButtons = new Map();
  let selectedTool = "pen";
  let selection = new Set();
  let clipboard = [];
  let pasteCount = 0;
  let polygon;
  let polygonHover;
  const color = get("pad-color");
  const size = get("pad-size");
  const paper = get("pad-paper");
  const resizeHandle = get("pad-resize");
  const storageKey = "locus-scribble-v1";
  const history = [];
  let cursor = 0;
  let gesture;
  let frame = 0;
  let scale = 1, offsetX = 0, offsetY = 0;
  let width = 0, height = 0, density = 1;

  function selectTool(id, label) {
    selectedTool = id;
    polygon = polygonHover = null;
    if (id !== "select") selection.clear();
    for (const [name, button] of toolButtons) button.setAttribute("aria-pressed", String(name === id));
    canvas.dataset.tool = id;
    get("pad-text-label").hidden = id !== "text";
    get("pad-tool-hint").textContent = id === "polygon" ? "Tap vertices · Enter or double-click to close"
      : id === "select" ? "Click ink or drag a box · Drag selection to move" : label;
    updateActions();
    schedule();
  }
  for (const [id, label, path] of tools) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.tool = id;
    button.title = label;
    button.setAttribute("aria-label", label);
    const ns = "http://www.w3.org/2000/svg";
    const icon = document.createElementNS(ns, "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    const outline = document.createElementNS(ns, "path");
    outline.setAttribute("d", path);
    icon.append(outline);
    button.append(icon);
    button.addEventListener("click", () => selectTool(id, label));
    toolButtons.set(id, button);
    get("pad-tools").append(button);
  }
  selectTool("pen", "Pen");

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (Array.isArray(saved?.history)) {
      history.push(...saved.history);
      cursor = history.length;
      paper.value = saved.paper;
    }
  } catch {}

  function save() {
    const status = get("pad-status");
    try {
      localStorage.setItem(storageKey, JSON.stringify({paper: paper.value, history: scene()}));
      status.textContent = "Saved on this device";
    } catch {
      status.textContent = "Local save unavailable · use Save PNG";
    }
    updateActions();
    schedule();
  }

  function updateActions() {
    get("pad-undo").disabled = cursor === 0;
    get("pad-redo").disabled = cursor === history.length;
    get("pad-copy").disabled = get("pad-delete").disabled = selection.size === 0;
    get("pad-paste").disabled = clipboard.length === 0;
    canvas.classList.toggle("has-selection", selection.size > 0);
  }

  function commit(stroke) {
    history.splice(cursor, history.length - cursor, stroke);
    cursor++;
    save();
  }

  function schedule() {
    if (pad.open && !frame) frame = requestAnimationFrame(() => render());
  }

  function scene() {
    const start = history.findLastIndex((item, index) => index < cursor && (item.tool === "clear" || item.tool === "scene"));
    return [...(history[start]?.strokes ?? []), ...history.slice(start + 1, cursor)];
  }

  function strokeBounds(stroke) {
    const {points, width: weight} = stroke;
    const first = points[0];
    const pad = weight;
    let left = first.x, right = first.x, top = first.y, bottom = first.y;
    for (const point of points) {
      left = Math.min(left, point.x);
      right = Math.max(right, point.x);
      top = Math.min(top, point.y);
      bottom = Math.max(bottom, point.y);
    }
    if (stroke.tool === "circle") {
      const last = points.at(-1);
      const radius = Math.hypot(last.x - first.x, last.y - first.y);
      left = first.x - radius;
      right = first.x + radius;
      top = first.y - radius;
      bottom = first.y + radius;
    }
    if (stroke.tool === "text") {
      const fontSize = Math.max(12, weight * 4);
      ink.save();
      ink.font = fontSize + "px system-ui, sans-serif";
      right += ink.measureText(stroke.text).width;
      ink.restore();
      bottom += fontSize;
    }
    return {left: left - pad, right: right + pad, top: top - pad, bottom: bottom + pad};
  }

  function selectionBounds(strokes) {
    let box;
    for (const index of selection) {
      const bounds = strokeBounds(strokes[index]);
      box = box ? {
        left: Math.min(box.left, bounds.left), right: Math.max(box.right, bounds.right),
        top: Math.min(box.top, bounds.top), bottom: Math.max(box.bottom, bounds.bottom)
      } : bounds;
    }
    return box;
  }

  function dragBox(start, end) {
    return {left: Math.min(start.x, end.x), right: Math.max(start.x, end.x),
      top: Math.min(start.y, end.y), bottom: Math.max(start.y, end.y)};
  }

  function intersects(a, b) {
    return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
  }

  function shifted(stroke, dx, dy) {
    return {...stroke, points: stroke.points.map(point => ({...point, x: point.x + dx, y: point.y + dy}))};
  }

  function copySelection() {
    if (!selection.size) return;
    clipboard = scene().filter((_, index) => selection.has(index));
    pasteCount = 0;
    updateActions();
  }

  function pasteSelection() {
    if (!clipboard.length || gesture) return;
    const strokes = scene();
    const distance = 18 * ++pasteCount / scale;
    selectTool("select", "Select and move");
    selection = new Set(clipboard.map((_, index) => index + strokes.length));
    commit({tool: "scene", strokes: [...strokes, ...clipboard.map(stroke => shifted(stroke, distance, distance))]});
  }

  function deleteSelection() {
    if (!selection.size || gesture) return;
    const strokes = scene().filter((_, index) => !selection.has(index));
    selection.clear();
    commit({tool: "scene", strokes});
  }

  function paint(context, stroke) {
    const {points, tool: mode, width: weight, color: shade} = stroke;
    const first = points[0];
    const last = points.at(-1);
    context.save();
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = context.fillStyle = shade;
    context.lineWidth = weight;
    if (mode === "erase") context.globalCompositeOperation = "destination-out";
    if (mode === "highlight") context.globalAlpha = .26;
    if (mode === "text") {
      context.font = Math.max(12, weight * 4) + "px system-ui, sans-serif";
      context.textBaseline = "top";
      context.fillText(stroke.text, first.x, first.y);
    } else if (mode === "pen" || mode === "erase" || mode === "highlight") {
      if (mode === "highlight" && points.length > 1) {
        context.beginPath();
        context.moveTo(first.x, first.y);
        for (const point of points) context.lineTo(point.x, point.y);
        context.stroke();
      } else {
        context.beginPath();
        context.arc(first.x, first.y, weight * first.pressure / 2, 0, 2 * Math.PI);
        context.fill();
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1], b = points[i];
          context.lineWidth = weight * (a.pressure + b.pressure) / 2;
          context.beginPath();
          context.moveTo(a.x, a.y);
          context.lineTo(b.x, b.y);
          context.stroke();
        }
      }
    } else {
      context.beginPath();
      if (mode === "rectangle") {
        context.rect(first.x, first.y, last.x - first.x, last.y - first.y);
      } else if (mode === "circle") {
        context.arc(first.x, first.y, Math.hypot(last.x - first.x, last.y - first.y), 0, 2 * Math.PI);
      } else if (mode === "ellipse") {
        context.ellipse((first.x + last.x) / 2, (first.y + last.y) / 2,
          Math.abs(last.x - first.x) / 2, Math.abs(last.y - first.y) / 2, 0, 0, 2 * Math.PI);
      } else if (mode === "polygon") {
        context.moveTo(first.x, first.y);
        for (const vertex of points.slice(1)) context.lineTo(vertex.x, vertex.y);
        if (stroke.preview) context.lineTo(stroke.preview.x, stroke.preview.y);
        else if (stroke.closed) context.closePath();
      } else {
        context.moveTo(first.x, first.y);
        context.lineTo(last.x, last.y);
        if (mode === "arrow" && first !== last) {
          const angle = Math.atan2(last.y - first.y, last.x - first.x);
          const length = Math.min(Math.hypot(last.x - first.x, last.y - first.y) / 2, weight * 3 + 9);
          for (const turn of [-.55, .55]) {
            context.moveTo(last.x, last.y);
            context.lineTo(last.x - length * Math.cos(angle + turn), last.y - length * Math.sin(angle + turn));
          }
        }
      }
      context.stroke();
    }
    context.restore();
  }

  function paintPaper(context) {
    context.fillStyle = paper.value === "dark" ? "#111827" : "#fff";
    context.fillRect(0, 0, width, height);
    const spacing = 24 * scale;
    context.fillStyle = "#d9e3ef";
    const left = ((offsetX % spacing) + spacing) % spacing;
    const top = ((offsetY % spacing) + spacing) % spacing;
    if (paper.value === "grid" || paper.value === "ruled") {
      for (let y = top; y < height; y += spacing) context.fillRect(0, y, width, 1);
    }
    if (paper.value === "grid") {
      for (let x = left; x < width; x += spacing) context.fillRect(x, 0, 1, height);
    }
    if (paper.value === "dots") {
      for (let y = top; y < height; y += spacing) {
        for (let x = left; x < width; x += spacing) context.fillRect(x, y, 2, 2);
      }
    }
  }

  function render(showSelection = true) {
    frame = 0;
    const bounds = canvas.getBoundingClientRect();
    width = bounds.width;
    height = bounds.height;
    density = Math.min(devicePixelRatio || 1, 3);
    const pixelsWide = Math.round(width * density), pixelsHigh = Math.round(height * density);
    if (canvas.width !== pixelsWide || canvas.height !== pixelsHigh) {
      canvas.width = pixelsWide;
      canvas.height = pixelsHigh;
      background.width = pixelsWide;
      background.height = pixelsHigh;
    }
    paperContext.setTransform(density, 0, 0, density, 0, 0);
    paintPaper(paperContext);
    ink.resetTransform();
    ink.clearRect(0, 0, canvas.width, canvas.height);
    ink.setTransform(density * scale, 0, 0, density * scale, density * offsetX, density * offsetY);
    const strokes = scene();
    const move = gesture?.mode === "move" ? gesture : null;
    for (const [index, stroke] of strokes.entries()) {
      if (move && selection.has(index)) {
        ink.save();
        ink.translate(move.dx, move.dy);
        paint(ink, stroke);
        ink.restore();
      } else paint(ink, stroke);
    }
    if (gesture?.stroke) paint(ink, gesture.stroke);
    if (polygon) paint(ink, {...polygon, preview: polygonHover});
    if (showSelection) {
      const box = gesture?.mode === "marquee" ? dragBox(gesture.start, gesture.end) : selectionBounds(strokes);
      if (box) {
        ink.save();
        if (move) ink.translate(move.dx, move.dy);
        ink.strokeStyle = "#1686e0";
        ink.lineWidth = 1.5 / scale;
        ink.setLineDash([5 / scale, 3 / scale]);
        ink.strokeRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
        ink.restore();
      }
    }
  }

  function point(event, bounds) {
    const pressure = event.pointerType === "pen" && get("pad-pressure").checked && event.pressure > 0
      ? .25 + event.pressure * 1.5 : 1;
    return {x: (event.clientX - bounds.left - offsetX) / scale,
      y: (event.clientY - bounds.top - offsetY) / scale, pressure};
  }

  function finishPolygon() {
    if (!polygon || polygon.points.length < 3) return;
    const stroke = {...polygon, closed: true};
    polygon = polygonHover = null;
    commit(stroke);
  }

  function addVertex(vertex) {
    if (!polygon) polygon = {tool: "polygon", color: color.value, width: Number(size.value), points: []};
    const {points} = polygon;
    const near = other => other && Math.hypot(vertex.x - other.x, vertex.y - other.y) * scale < 8;
    if (points.length >= 3 && near(points[0])) {
      finishPolygon();
      return;
    }
    if (!near(points.at(-1))) points.push(vertex);
    polygonHover = vertex;
    schedule();
  }

  canvas.addEventListener("pointerdown", event => {
    const barrelEraser = event.pointerType === "pen" && (event.button === 5 || event.buttons & 32);
    if (gesture || (event.button !== 0 && !barrelEraser)) return;
    const selected = barrelEraser ? "erase" : selectedTool;
    if (event.pointerType === "touch" && !get("pad-finger").checked && selected !== "pan") return;
    event.preventDefault();
    canvas.focus({preventScroll: true});
    const bounds = canvas.getBoundingClientRect();
    if (selected === "select") {
      const start = point(event, bounds);
      const hit = dragBox(start, start);
      const current = selectionBounds(scene());
      if (current && intersects(hit, current)) {
        gesture = {mode: "move", id: event.pointerId, bounds, start, dx: 0, dy: 0};
      } else {
        selection.clear();
        gesture = {mode: "marquee", id: event.pointerId, bounds, start, end: start};
        updateActions();
      }
      canvas.setPointerCapture(event.pointerId);
      schedule();
      return;
    }
    if (selected === "polygon") {
      addVertex(point(event, bounds));
      return;
    }
    if (selected === "text") {
      const value = get("pad-text").value.trim();
      if (value) commit({tool: selected, color: color.value, width: Number(size.value), text: value, points: [point(event, bounds)]});
      else get("pad-text").focus();
      return;
    }
    gesture = {id: event.pointerId, bounds, x: event.clientX, y: event.clientY, offsetX, offsetY};
    if (selected === "pan") canvas.classList.add("is-panning");
    else {
      const multiplier = selected === "highlight" ? 3 : 1;
      gesture.stroke = {tool: selected, color: color.value, width: Number(size.value) * multiplier,
        points: [point(event, bounds)]};
    }
    canvas.setPointerCapture(event.pointerId);
    schedule();
  });

  canvas.addEventListener("pointermove", event => {
    if (!gesture && polygon) {
      polygonHover = point(event, canvas.getBoundingClientRect());
      schedule();
    }
    if (gesture?.id !== event.pointerId) return;
    const {stroke, bounds} = gesture;
    if (gesture.mode) {
      const current = point(event, bounds);
      if (gesture.mode === "move") {
        gesture.dx = current.x - gesture.start.x;
        gesture.dy = current.y - gesture.start.y;
      } else gesture.end = current;
    } else if (!stroke) {
      offsetX = gesture.offsetX + event.clientX - gesture.x;
      offsetY = gesture.offsetY + event.clientY - gesture.y;
    } else if (["pen", "erase", "highlight"].includes(stroke.tool)) {
      const events = event.getCoalescedEvents?.();
      for (const sample of events?.length ? events : [event]) stroke.points.push(point(sample, bounds));
    } else {
      stroke.points[1] = point(event, bounds);
    }
    schedule();
  });

  function end(event, cancelled) {
    if (gesture?.id !== event.pointerId) return;
    const {stroke, mode, start, bounds} = gesture;
    gesture = null;
    canvas.classList.remove("is-panning");
    if (mode && !cancelled) {
      const finish = point(event, bounds);
      const dx = finish.x - start.x, dy = finish.y - start.y;
      const strokes = scene();
      if (mode === "move" && Math.hypot(dx, dy) * scale > 2) {
        commit({tool: "scene", strokes: strokes.map((item, index) => selection.has(index) ? shifted(item, dx, dy) : item)});
      } else if (mode === "marquee") {
        const box = dragBox(start, finish);
        const picked = strokes.flatMap((item, index) => item.tool !== "erase" && intersects(box, strokeBounds(item)) ? [index] : []);
        selection = new Set(Math.hypot(dx, dy) * scale < 3 ? picked.slice(-1) : picked);
        updateActions();
      }
    }
    if (stroke && !cancelled) commit(stroke);
    schedule();
  }
  canvas.addEventListener("pointerup", event => end(event, false));
  canvas.addEventListener("pointercancel", event => end(event, true));
  canvas.addEventListener("lostpointercapture", event => end(event, true));
  canvas.addEventListener("dblclick", finishPolygon);
  canvas.addEventListener("pointerleave", () => {
    polygonHover = null;
    schedule();
  });

  function zoom(factor, x = width / 2, y = height / 2) {
    const next = Math.max(.2, Math.min(6, scale * factor));
    offsetX = x - (x - offsetX) * next / scale;
    offsetY = y - (y - offsetY) * next / scale;
    scale = next;
    get("pad-reset").textContent = Math.round(scale * 100) + "%";
    schedule();
  }
  canvas.addEventListener("wheel", event => {
    if (gesture) return;
    event.preventDefault();
    const bounds = canvas.getBoundingClientRect();
    zoom(event.deltaY < 0 ? 1.12 : 1 / 1.12, event.clientX - bounds.left, event.clientY - bounds.top);
  }, {passive: false});

  function changeHistory(amount) {
    const next = Math.max(0, Math.min(history.length, cursor + amount));
    if (next === cursor || gesture) return;
    cursor = next;
    selection.clear();
    save();
  }
  get("pad-undo").onclick = () => changeHistory(-1);
  get("pad-redo").onclick = () => changeHistory(1);
  get("pad-copy").onclick = copySelection;
  get("pad-paste").onclick = pasteSelection;
  get("pad-delete").onclick = deleteSelection;
  get("pad-clear").onclick = () => {
    polygon = polygonHover = null;
    selection.clear();
    commit({tool: "clear"});
  };
  get("pad-in").onclick = () => zoom(1.25);
  get("pad-out").onclick = () => zoom(.8);
  get("pad-reset").onclick = () => {
    scale = 1;
    offsetX = offsetY = 0;
    zoom(1);
  };
  paper.onchange = save;

  get("pad-export").onclick = () => {
    if (frame) cancelAnimationFrame(frame);
    render(false);
    schedule();
    const output = document.createElement("canvas");
    output.width = canvas.width;
    output.height = canvas.height;
    const context = output.getContext("2d");
    context.scale(density, density);
    paintPaper(context);
    context.drawImage(canvas, 0, 0, width, height);
    output.toBlob(blob => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "locus-scribble.png";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
  };

  function resizeBy(dx, dy, bounds) {
    const maxWidth = innerWidth - 24, maxHeight = innerHeight - 24;
    const nextWidth = Math.min(maxWidth, Math.max(330, bounds.width + dx));
    const nextHeight = Math.min(maxHeight, Math.max(270, bounds.height + dy));
    pad.style.width = nextWidth + "px";
    pad.style.height = nextHeight + "px";
    positionPad(bounds.left, bounds.top, nextWidth, nextHeight);
  }
  function positionPad(x, y, w, h) {
    pad.style.left = Math.max(12, Math.min(x, innerWidth - w - 12)) + "px";
    pad.style.top = Math.max(12, Math.min(y, innerHeight - h - 12)) + "px";
    pad.style.right = pad.style.bottom = "auto";
  }
  let resizing;
  resizeHandle.onpointerdown = event => {
    if (event.button !== 0 || pad.classList.contains("expanded")) return;
    const bounds = pad.getBoundingClientRect();
    resizing = {id: event.pointerId, x: event.clientX, y: event.clientY, bounds};
    resizeHandle.setPointerCapture(event.pointerId);
  };
  resizeHandle.onpointermove = event => {
    if (resizing?.id === event.pointerId) {
      resizeBy(event.clientX - resizing.x, event.clientY - resizing.y, resizing.bounds);
    }
  };
  resizeHandle.onlostpointercapture = () => { resizing = null; };
  resizeHandle.onkeydown = event => {
    const direction = {ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20]}[event.key];
    if (!direction || pad.classList.contains("expanded")) return;
    event.preventDefault();
    resizeBy(...direction, pad.getBoundingClientRect());
  };
  const maximize = get("pad-maximize");
  maximize.onclick = () => {
    const expanded = pad.classList.toggle("expanded");
    maximize.setAttribute("aria-pressed", String(expanded));
    maximize.title = expanded ? "Restore pad size" : "Maximize pad";
    maximize.setAttribute("aria-label", maximize.title);
  };
  const title = get("pad-title");
  let moving;
  title.onpointerdown = event => {
    if (event.button !== 0 || pad.classList.contains("expanded")) return;
    moving = {id: event.pointerId, x: event.clientX, y: event.clientY, bounds: pad.getBoundingClientRect()};
    title.setPointerCapture(event.pointerId);
  };
  title.onpointermove = event => {
    if (moving?.id !== event.pointerId) return;
    const {bounds, x, y} = moving;
    positionPad(bounds.left + event.clientX - x, bounds.top + event.clientY - y, bounds.width, bounds.height);
  };
  title.onlostpointercapture = () => { moving = null; };
  window.addEventListener("resize", () => {
    if (!pad.open || !pad.style.left || pad.classList.contains("expanded")) return;
    const bounds = pad.getBoundingClientRect();
    positionPad(bounds.left, bounds.top, bounds.width, bounds.height);
  });
  toggle.onclick = () => {
    if (pad.open) pad.close();
    else {
      pad.show();
      toggle.setAttribute("aria-expanded", "true");
      updateActions();
      schedule();
    }
  };
  get("pad-close").onclick = () => pad.close();
  pad.addEventListener("close", () => {
    toggle.setAttribute("aria-expanded", "false");
    toggle.focus();
  });
  document.addEventListener("keydown", event => {
    if (!pad.open || !pad.contains(event.target)) return;
    if (event.key === "Escape") {
      event.preventDefault();
      if (polygon) {
        polygon = polygonHover = null;
        schedule();
      } else if (selection.size) {
        selection.clear();
        updateActions();
        schedule();
      } else pad.close();
      return;
    }
    if (event.target === get("pad-text")) return;
    if (event.key === "Delete" && selection.size) {
      event.preventDefault();
      deleteSelection();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c" && selection.size) {
      event.preventDefault();
      copySelection();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v" && clipboard.length) {
      event.preventDefault();
      pasteSelection();
      return;
    }
    if (event.key === "Enter" && event.target === canvas && polygon) {
      event.preventDefault();
      finishPolygon();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
      event.preventDefault();
      const redo = event.shiftKey || event.key.toLowerCase() === "y";
      if (polygon && !redo) {
        polygon.points.pop();
        if (!polygon.points.length) polygon = polygonHover = null;
        schedule();
      } else changeHistory(redo ? 1 : -1);
    }
  }, {capture: true});
  new ResizeObserver(schedule).observe(canvas.parentElement);
})();
