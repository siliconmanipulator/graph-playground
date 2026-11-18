"use strict";

const LocusDetails = (() => {
  function differenceOfProducts(a, b, c, d) {
    const result = new Map();
    for (const [left, right, sign] of [[a, b, 1], [c, d, -1]]) {
      for (const [i, x] of left) for (const [j, y] of right) {
        const value = (result.get(i + j) ?? 0) + sign * x * y;
        if (!Number.isFinite(value)) throw new Error("Coefficient range exceeded.");
        if (value === 0) result.delete(i + j);
        else result.set(i + j, value);
      }
    }
    return result;
  }

  const derivative = terms => new Map([...terms].filter(([i]) => i > 0).map(([i, value]) => [i - 1, i * value]));
  const evaluate = (terms, x) => [...terms].reduce((sum, [i, value]) => sum + value * x ** i, 0);
  const part = (terms, parity) => new Map([...terms].filter(([i]) => i % 2 === parity)
    .map(([i, value]) => [(i - parity) / 2, value * (-1) ** ((i - parity) / 2)]));
  const wrapped = angle => ((angle % 360) + 360) % 360;
  const same = (a, b) => Math.hypot(a.re - b.re, a.im - b.im) <= 1e-8 * Math.max(1, Math.hypot(a.re, a.im), Math.hypot(b.re, b.im));

  function analyze(solver, numerator, denominator, format, rootLabel) {
    const poles = denominator.roots, zeros = numerator.roots;
    const count = roots => roots.reduce((sum, root) => sum + root.count, 0);
    const sumReal = roots => roots.reduce((sum, root) => sum + root.re * root.count, 0);
    const n = count(poles), m = count(zeros);
    const rows = [["Open-loop poles / zeros", n + " / " + m]];
    const add = (name, fn) => {
      try { rows.push([name, fn()]); }
      catch { rows.push([name, "Could not resolve numerically."]); }
    };
    let N, D;
    try {
      N = solver.terms(numerator.evaluate);
      D = solver.terms(denominator.evaluate);
    } catch {
      return [...rows, ["Parameters", "Polynomial expansion exceeded the numeric limits."]];
    }
    const opposite = Math.sign(D.get(n)) !== Math.sign(N.get(m));
    const phase = opposite ? 0 : 180;
    const asymptotes = Math.max(0, n - m);
    const angles = (size, base) => {
      const shown = Array.from({length: Math.min(size, 36)}, (_, i) => format(wrapped((base + 360 * i) / size)) + "°");
      if (size > shown.length) shown.push("… spacing " + format(360 / size) + "°");
      return shown.join(", ");
    };
    rows.push(["Branches to infinity", String(asymptotes)]);
    rows.push(["Asymptote centroid", asymptotes ? "s = " + format((sumReal(poles) - sumReal(zeros)) / asymptotes) : "None"]);
    rows.push(["Asymptote angles", asymptotes ? angles(asymptotes, phase) : "None"]);
    if (m > n) rows.push(["Improper transfer function", "Up to " + (m - n) + " branches come from infinity as K increases from 0."]);
    const shared = poles.filter(pole => zeros.some(zero => same(pole, zero)));
    if (shared.length) rows.push(["Shared poles and zeros", shared.map(root => rootLabel(root)).join(", ")]);

    add("Real-axis segments", () => {
      const points = [...poles, ...zeros].filter(root => root.im === 0).sort((a, b) => a.re - b.re);
      // Odd parity changes at an odd-multiplicity real pole or zero.
      const endpoints = new Map();
      for (const root of points) endpoints.set(root.re, (endpoints.get(root.re) ?? 0) + root.count);
      const boundaries = [-Infinity, ...endpoints.keys(), Infinity];
      let toRight = count(points);
      const sections = [];
      for (let i = 0; i < boundaries.length - 1; i++) {
        if (Boolean(toRight % 2) !== opposite) {
          sections.push("(" + (i ? format(boundaries[i]) : "−∞") + ", " +
            (i + 1 === boundaries.length - 1 ? "∞" : format(boundaries[i + 1])) + ")");
        }
        toRight -= endpoints.get(boundaries[i + 1]) ?? 0;
      }
      return sections.join("\n") || "None";
    });

    add("Breakaway / break-in", () => {
      const stationary = differenceOfProducts(derivative(D), N, D, derivative(N));
      if (!stationary.size) return "No isolated break points.";
      const slope = derivative(stationary);
      const points = (solver.solveTerms(stationary) ?? [])
        .filter(root => root.im === 0 && !zeros.some(zero => same(root, zero)))
        .sort((a, b) => a.re - b.re);
      return points.flatMap(({re, count: multiplicity}) => {
        const gain = -denominator.evaluate(re, 0) / numerator.evaluate(re, 0);
        if (!Number.isFinite(gain) || gain <= 0) return [];
        const kind = multiplicity > 1 ? "Stationary" : evaluate(slope, re) > 0 ? "Breakaway" : "Break-in";
        return [kind + " at s = " + format(re) + ", K = " + format(gain)];
      }).join("\n") || "None at positive K.";
    });

    add("Imaginary-axis crossings", () => {
      const de = part(D, 0), do_ = part(D, 1), ne = part(N, 0), no = part(N, 1);
      const equation = differenceOfProducts(de, no, do_, ne);
      const origin = N.get(0) ? -(D.get(0) ?? 0) / N.get(0) : null;
      const values = Number.isFinite(origin) && origin >= 0 ? ["s = 0, K = " + format(origin)] : [];
      if (!D.has(0) && !N.has(0)) values.push("s = 0 for all K.");
      if (!equation.size) return [...values, "Nonzero crossings are indeterminate from the crossing equation."].join("\n");
      const candidates = (solver.solveTerms(equation) ?? []).filter(root => root.im === 0 && root.re > 0).sort((a, b) => a.re - b.re);
      for (const {re: z} of candidates) {
        const omega = Math.sqrt(z);
        const a = evaluate(de, z), b = omega * evaluate(do_, z);
        const c = evaluate(ne, z), d = omega * evaluate(no, z);
        const gain = Math.abs(c) >= Math.abs(d) ? -a / c : -b / d;
        const magnitude = Math.max(Math.hypot(a, b), Math.abs(gain) * Math.hypot(c, d));
        if (Number.isFinite(gain) && gain >= 0 && Math.hypot(a + gain * c, b + gain * d) <= 1e-6 * magnitude) {
          values.push("s = ±" + format(omega) + "i, K = " + format(gain));
        }
      }
      return values.join("\n") || "None at K ≥ 0.";
    });

    function phaseSum(at, roots) {
      return roots.filter(root => !same(at, root)).reduce((sum, root) =>
        sum + root.count * Math.atan2(at.im - root.im, at.re - root.re) * 180 / Math.PI, 0);
    }
    function direction(roots, other, departure) {
      return roots.filter(root => root.im !== 0 && !other.some(otherRoot => same(root, otherRoot))).map(root => {
        const base = phase + (departure ? 1 : -1) * (phaseSum(root, zeros) - phaseSum(root, poles));
        return rootLabel(root) + " → " + angles(root.count, base);
      }).join("\n") || "None";
    }
    add("Complex-pole departure angles", () => direction(poles, zeros, true));
    add("Complex-zero arrival angles", () => direction(zeros, poles, false));
    return rows;
  }

  return {analyze};
})();
if (typeof module !== "undefined") module.exports = LocusDetails;
