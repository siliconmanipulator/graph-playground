"use strict";
const LocusMath = (() => {
  const constant = n => new Map([[0, n]]);
  function put(p, k, n) {
    if (!Number.isFinite(n)) throw Error("A coefficient is too large.");
    if (n === 0) p.delete(k); else p.set(k, n);
  }
  function add(a, b, sign = 1) {
    const p = new Map(a);
    for (const [k, n] of b) put(p, k, (p.get(k) ?? 0) + sign * n);
    return p;
  }
  function multiply(a, b) {
    const p = new Map();
    for (const [i, x] of a) for (const [j, y] of b) {
      if (Math.floor(i / 16) + Math.floor(j / 16) > 8 || i % 16 + j % 16 > 8) throw Error("Use powers up to 8.");
      put(p, i + j, (p.get(i + j) ?? 0) + x * y);
    }
    return p;
  }
  function parse(source) {
    if (source.length > 160) throw Error("Keep the equation under 160 characters.");
    const s = source.toLowerCase().replace(/[−–]/g, "-").replace(/²/g, "^2").replace(/³/g, "^3").replace(/[×·]/g, "*").replace(/÷/g, "/");
    const tokens = s.match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[xk+\-*/^()=]|[^\s]/g) ?? [];
    let i = 0;
    const peek = () => tokens[i];
    const take = () => tokens[i++];
    const num = token => token != null && /^[\d.]/.test(token) && Number.isFinite(Number(token));
    const invalid = () => { throw Error("Check the equation near “" + (peek() ?? "end") + "”."); };
    function atom() {
      if (peek() === "(") { take(); const p = sum(); if (peek() !== ")") invalid(); take(); return p; }
      if (peek() === "x") { take(); return new Map([[16, 1]]); }
      if (peek() === "k") { take(); return new Map([[1, 1]]); }
      if (num(peek())) return constant(Number(take()));
      return invalid();
    }
    function power() {
      const p = atom();
      if (peek() !== "^") return p;
      take();
      if (!num(peek()) || !Number.isInteger(Number(peek())) || Number(peek()) > 8) throw Error("Use a whole-number power from 0 to 8.");
      const count = Number(take());
      let result = constant(1);
      for (let j = 0; j < count; j++) result = multiply(result, p);
      return result;
    }
    function unary() {
      if (peek() === "+") { take(); return unary(); }
      if (peek() === "-") { take(); return multiply(constant(-1), unary()); }
      return power();
    }
    function product() {
      let left = unary();
      while (["*", "/", "x", "k", "("].includes(peek()) || (num(peek()) && [")", "x", "k"].includes(tokens[i-1]))) {
        const op = peek();
        if (op === "*" || op === "/") take();
        const right = unary();
        if (op === "/") {
          const d = right.get(0);
          if (!d || right.size !== 1) throw Error("Divide only by a nonzero number.");
          left = multiply(left, constant(1 / d));
        } else left = multiply(left, right);
      }
      return left;
    }
    function sum() {
      let left = product();
      while (peek() === "+" || peek() === "-") { const sign = take() === "-" ? -1 : 1; left = add(left, product(), sign); }
      return left;
    }
    let p = sum();
    if (peek() === "=") { take(); p = add(p, sum(), -1); }
    if (peek() != null) invalid();
    const a = p.get(32) ?? 0;
    if (!a || [...p.keys()].some(k => ![0, 1, 16, 17, 32].includes(k))) throw Error("Use a fixed X² coefficient and keep the other terms linear in K.");
    const coefficients = [16, 17, 0, 1].map(k => (p.get(k) ?? 0) / a);
    if (coefficients.some(n => !Number.isFinite(n) || Math.abs(n) > 1e12)) throw Error("Try coefficients closer in size.");
    return coefficients;
  }
  function discriminant(b, c4) {
    const d = b * b - c4;
    return Math.abs(d) <= 4 * Number.EPSILON * (b * b + Math.abs(c4)) ? 0 : d;
  }
  function roots([b0, b1, c0, c1], k) {
    const b = b0 + k * b1, c = c0 + k * c1;
    const d = discriminant(b, 4 * c);
    if (d < 0) return [{re:-b/2, im:Math.sqrt(-d)/2}, {re:-b/2, im:-Math.sqrt(-d)/2}];
    if (!d) return [{re:-b/2, im:0}, {re:-b/2, im:0}];
    const q = -(b + (b < 0 ? -1 : 1) * Math.sqrt(d)) / 2;
    const other = c / q;
    return [{re:Math.max(q, other), im:0}, {re:Math.min(q, other), im:0}];
  }
  function crossings([b0, b1, c0, c1], max) {
    const A = b1 * b1, B = 2*b0*b1 - 4*c1, C = b0*b0 - 4*c0;
    if (!A) return B && -C/B > 0 && -C/B < max ? [-C/B] : [];
    const d = discriminant(B, 4*A*C);
    if (d < 0) return [];
    const q = -(B + (B < 0 ? -1 : 1) * Math.sqrt(d)) / 2;
    return (q ? [q/A, C/q] : [0]).filter(k => k > 0 && k < max);
  }
  return {parse, roots, crossings};
})();
if (typeof module !== "undefined") module.exports = LocusMath;
