"use strict";
const $ = id => document.getElementById(id);
const slider = $("gain"), svg = $("plot"), play = $("play");
let coefficients = LocusMath.parse($("equation").value);
let max = 25, sampleK = [], samples = [], bounds = null, plane = null, currentNodes = null;
let animation = 0;
const nf = new Intl.NumberFormat("en", {maximumFractionDigits: 3, useGrouping:false});
const fmt = n => {
  if (n === 0) return "0";
  if (Math.abs(n) < .001 || Math.abs(n) >= 1e5) return n.toExponential(2).replace(/^-/, "−");
  return nf.format(n).replace(/^-/, "−");
};
function label({re, im}) {
  if (!im) return fmt(re);
  const part = fmt(Math.abs(im)) + "i";
  return re ? fmt(re) + (im < 0 ? " − " : " + ") + part : (im < 0 ? "−" : "") + part;
}
function node(tag, attrs = {}, parent = svg) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  parent.append(el);
  return el;
}
function line(x1, y1, x2, y2, cls, parent) {
  return node("line", {x1,y1,x2,y2,class:cls}, parent);
}
function caption(x,y,cls,name,anchor="middle") {
  node("text", {x,y,class:cls,"text-anchor":anchor}).textContent = name;
}
function sample() {
  const breaks = [0,...LocusMath.crossings(coefficients,max).sort((a,b) => a-b),max];
  const ks = new Set(breaks);
  for (let j = 1; j < breaks.length; j++) {
    const low = breaks[j-1], high = breaks[j];
    for (let i = 1; i < 150; i++) {
      const t = i/150, smooth = t*t*(3-2*t);
      ks.add(low + (high-low)*smooth);
    }
  }
  sampleK = [...ks].sort((a,b) => a-b);
  samples = sampleK.map(k => LocusMath.roots(coefficients,k));
  const roots = samples.flat();
  const re = [0,...roots.map(r=>r.re)], im = [0,...roots.map(r=>r.im)];
  bounds = {left:Math.min(...re), right:Math.max(...re), low:Math.min(...im), high:Math.max(...im)};
}
function stepSize(raw) {
  const p = 10 ** Math.floor(Math.log10(raw)), t = raw / p;
  return (t <= 1 ? 1 : t <= 2 ? 2 : t <= 5 ? 5 : 10) * p;
}
function layout() {
  const w = svg.clientWidth, h = svg.clientHeight;
  if (!w || !h) return;
  const pad = {l:45,r:28,t:32,b:33};
  const pw = w-pad.l-pad.r, ph = h-pad.t-pad.b;
  const s = Math.max(2/(Math.max(pw, ph)*.8), (bounds.right-bounds.left)/(pw*.82), (bounds.high-bounds.low)/(ph*.82));
  const cx = (bounds.left+bounds.right)/2, cy = (bounds.high+bounds.low)/2;
  const x = n => pad.l + pw/2 + (n-cx)/s;
  const y = n => pad.t + ph/2 - (n-cy)/s;
  const path = points => points.map((p,i) => (i ? "L" : "M") + x(p.re).toFixed(2) + "," + y(p.im).toFixed(2)).join(" ");
  plane = {x,y,path};
  svg.setAttribute("viewBox", "0 0 "+w+" "+h);
  svg.replaceChildren();
  const endX = w-pad.r, endY = h-pad.b;
  const xLeft = cx-pw*s/2, xRight = cx+pw*s/2, yLow = cy-ph*s/2, yHigh = cy+ph*s/2;
  function ticks(low,high,increment,each) {
    for(let j=Math.ceil(low/increment); j<=Math.floor(high/increment); j++) each(j*increment);
  }
  ticks(xLeft,xRight,stepSize(s*(w < 440 ? 66 : 75)),v=>{
    line(x(v),pad.t,x(v),endY,"grid");
    if (x(v) > 30 && x(v) < w-21) caption(x(v),endY+19,"tick",fmt(v));
  });
  ticks(yLow,yHigh,stepSize(s*50),v=>{
    line(pad.l,y(v),endX,y(v),"grid");
    caption(pad.l-6,y(v)+4,"tick",fmt(v),"end");
  });
  line(pad.l,y(0),endX,y(0),"axis");
  line(x(0),pad.t,x(0),endY,"axis");
  caption(x(0),20,"axis-label","Im");
  caption(w-7,Math.max(22,y(0)-8),"axis-label","Re","end");
  // Future and traversed paths use the same geometry and different emphasis.
  const colors=["root-one","root-two"];
  colors.forEach((color,i)=>node("path",{d:path(samples.map(p=>p[i])),class:"trace "+color}));
  const active=colors.map(color=>node("path",{class:"trace active "+color}));
  samples[0].forEach(p=>node("circle",{cx:x(p.re),cy:y(p.im),r:5,class:"start"}));
  const markers=colors.map(color=>{
    const g=node("g",{class:color});
    node("circle",{r:9,class:"halo"},g);
    line(-5,-5,5,5,"mark",g); line(5,-5,-5,5,"mark",g);
    return g;
  });
  const overlap=node("g",{class:"root-two"});
  node("circle",{r:9,class:"halo"},overlap);
  node("circle",{r:9,class:"ring"},overlap);
  line(-4,-4,4,4,"mark root-one",overlap); line(4,-4,-4,4,"mark root-one",overlap);
  currentNodes={active,markers,overlap};
  render();
}
function render() {
  const k = Number(slider.value);
  const roots = LocusMath.roots(coefficients,k);
  $("value").value = k.toFixed(2);
  $("root-one").value = label(roots[0]); $("root-two").value = label(roots[1]);
  const repeated = roots[0].re === roots[1].re && roots[0].im === roots[1].im;
  const close = plane && Math.hypot(roots[0].re-roots[1].re,roots[0].im-roots[1].im) < 15*(1/(plane.x(1)-plane.x(0)));
  $("plot-note").textContent = (repeated ? "Both roots coincide at this gain. " : "") + "Dotted paths show both roots from K = 0 to " + max + ".";
  svg.setAttribute("aria-label", "Complex plane at gain "+k.toFixed(2)+": root 1 "+label(roots[0])+", root 2 "+label(roots[1])+".");
  if (!currentNodes) return;
  const {x,y,path}=plane, {markers,active,overlap}=currentNodes;
  for (let i=0;i<2;i++) {
    const r = roots[i], points=[];
    for(let j=0; j<samples.length && sampleK[j]<k; j++) points.push(samples[j][i]);
    points.push(r);
    active[i].setAttribute("d",path(points));
    markers[i].setAttribute("transform","translate("+x(r.re)+" "+y(r.im)+")");
    markers[i].setAttribute("visibility",repeated ? "hidden" : "visible");
  }
  overlap.setAttribute("visibility",repeated ? "visible" : "hidden");
  overlap.setAttribute("transform","translate("+x(roots[0].re)+" "+y(roots[0].im)+")");
  if (close && !repeated) {
    markers.forEach(g=>g.querySelector("circle").setAttribute("r",0));
  } else markers.forEach(g=>g.querySelector("circle").setAttribute("r",9));
}
function stop() {
  cancelAnimationFrame(animation); animation=0;
  play.textContent="▶ Play"; play.setAttribute("aria-pressed","false");
}
play.addEventListener("click",()=>{
  if (animation) return stop();
  if (Number(slider.value) >= max) slider.value=0;
  const start = Number(slider.value), time=performance.now();
  play.textContent="Ⅱ Pause"; play.setAttribute("aria-pressed","true");
  function frame(now) {
    slider.value=Math.min(max,start+max*(now-time)/5500);
    render();
    if(Number(slider.value) < max) animation=requestAnimationFrame(frame); else stop();
  }
  animation=requestAnimationFrame(frame);
});
slider.addEventListener("input",()=>{stop();render();});
$("max").addEventListener("change",()=>{
  const raw=$("max").valueAsNumber;
  if (!Number.isFinite(raw)) {$("max").value=max;return;}
  stop();max=Math.min(10000,Math.max(1,Math.round(raw)));
  $("max").value=max;slider.max=max;$("end-label").textContent=max;
  sample();layout();
});
function setEquation() {
  const input=$("equation"), error=$("error");
  try {
    const next=LocusMath.parse(input.value);
    stop();
    coefficients=next;
    $("active-equation").textContent=input.value.trim().replace(/\^2/g,"²")+(input.value.includes("=") ? "" : " = 0");
    input.removeAttribute("aria-invalid");error.hidden=true;
    sample();layout();
  } catch (e) {
    input.setAttribute("aria-invalid","true");error.textContent=e.message;error.hidden=false;
  }
}
$("equation-form").addEventListener("submit",e=>{e.preventDefault();setEquation();});
document.querySelectorAll("[data-equation]").forEach(button=>button.addEventListener("click",()=>{
  $("equation").value=button.dataset.equation;setEquation();
}));
function setTheme(theme) {
  document.documentElement.dataset.theme=theme;
  const light=theme==="light";
  $("theme").setAttribute("aria-pressed",String(light));
  $("theme-icon").textContent=light ? "☾" : "☀";
  $("theme-name").textContent=light ? "Dark mode" : "Light mode";
}
$("theme").addEventListener("click",()=>{
  const next=document.documentElement.dataset.theme==="light" ? "dark" : "light";
  setTheme(next);try{localStorage.setItem("locus-theme",next);}catch{}
});
try { if(localStorage.getItem("locus-theme")==="light") setTheme("light"); } catch {}
sample();layout();
new ResizeObserver(layout).observe(svg.parentElement);
