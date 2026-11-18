"use strict";

const PolynomialRoots = (() => {
  const point = (re, im = 0, count = 1) => ({re, im, count});
  const finite = value => {
    if (!Number.isFinite(value)) throw new Error("Coefficients or roots exceed the numeric range.");
    return value;
  };

  function specialize(node, gain) {
    if (node.variable === "k") return {value: gain};
    if (!node.op) return node;
    const left = specialize(node.left, gain);
    const right = specialize(node.right, gain);
    if (node.op === "*" && (left.value === 0 || right.value === 0)) return {value: 0};
    if (left.value !== undefined && right.value !== undefined) {
      return {value: node.evaluate(0, gain)};
    }
    if ((node.op === "+" || node.op === "-") && right.value === 0) return left;
    if (node.op === "+" && left.value === 0) return right;
    return {op: node.op, left, right};
  }

  function coefficients(node) {
    if (node.value !== undefined) return node.value ? new Map([[0, finite(node.value)]]) : new Map();
    if (node.variable === "x") return new Map([[1, 1]]);
    const left = coefficients(node.left);
    const right = coefficients(node.right);
    function addTerm(out, degree, value) {
      const sum = finite((out.get(degree) ?? 0) + value);
      if (sum === 0) out.delete(degree);
      else out.set(degree, sum);
      if (out.size > 1024 || !Number.isSafeInteger(degree)) {
        throw new Error("This expression is too large to expand for root finding.");
      }
    }
    function multiply(a, b) {
      const result = new Map();
      for (const [i, x] of a) {
        for (const [j, y] of b) addTerm(result, i + j, x * y);
      }
      return result;
    }
    switch (node.op) {
      case "*": return multiply(left, right);
      case "/": return new Map([...left].map(([i, value]) => [i, finite(value / right.get(0))]));
      case "^": {
        let result = new Map([[0, 1]]);
        let base = left;
        for (let exponent = node.right.value; exponent > 0; exponent = Math.floor(exponent / 2)) {
          if (exponent % 2) result = multiply(result, base);
          if (exponent > 1) base = multiply(base, base);
        }
        return result;
      }
      default: {
        const sign = node.op === "+" ? 1 : -1;
        for (const [i, value] of right) addTerm(left, i, sign * value);
        return left;
      }
    }
  }

  function gcd(a, b) {
    while (b) [a, b] = [b, a % b];
    return a;
  }

  function trim(poly) {
    while (poly.at(-1) === 0n) poly.pop();
    return poly;
  }

  function primitive(poly) {
    trim(poly);
    const content = poly.reduce((acc, value) => gcd(acc, value < 0n ? -value : value), 0n);
    return content > 1n ? poly.map(value => value / content) : poly;
  }

  // Integer inputs allow exact detection of repeated factors before numerical iteration.
  function repeatedFactor(values) {
    if (values.length > 25 || !values.every(Number.isSafeInteger)) return null;
    const original = primitive(values.map(BigInt));
    let a = original;
    let b = primitive(a.slice(1).map((value, i) => value * BigInt(i + 1)));
    while (b.length > 1) {
      let remainder = a.slice();
      while (remainder.length >= b.length) {
        const shift = remainder.length - b.length;
        const leading = remainder.at(-1);
        const divisor = b.at(-1);
        remainder = remainder.map((value, i) => value * divisor - (b[i - shift] ?? 0n) * leading);
        remainder = primitive(remainder);
      }
      [a, b] = [b, remainder];
    }
    if (b.length) return null;
    const dividend = original.slice();
    const quotient = Array(original.length - a.length + 1).fill(0n);
    for (let i = quotient.length - 1; i >= 0; i--) {
      const lead = dividend[i + a.length - 1];
      if (lead % a.at(-1)) return null;
      quotient[i] = lead / a.at(-1);
      for (let j = 0; j < a.length; j++) dividend[i + j] -= quotient[i] * a[j];
    }
    return [a, quotient].map(factor => factor.map(Number));
  }

  function quadratic(c, b, a) {
    const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c));
    const square = b * b;
    const product = 4 * a * c;
    const rawDiscriminant = square - product;
    a /= scale;
    b /= scale;
    c /= scale;
    const rawIsUsable = Number.isFinite(rawDiscriminant) &&
      Math.max(square, Math.abs(product)) >= 2.2250738585072014e-308;
    const discriminant = rawIsUsable ? rawDiscriminant : b * b - 4 * a * c;
    const distance = Math.sqrt(Math.abs(discriminant)) / (rawIsUsable ? scale : 1);
    if (discriminant < 0) {
      const re = finite(-b / (2 * a));
      const im = finite(distance / (2 * Math.abs(a)));
      return [point(re, im), point(re, -im)];
    }
    if (discriminant === 0) return [point(finite(-b / (2 * a)), 0, 2)];
    const q = -(b + (b < 0 ? -1 : 1) * distance) / 2;
    return [point(finite(q / a)), point(finite(c / q))];
  }

  function lift(root, power) {
    if (power === 1) return [root];
    const isReal = root.im === 0;
    const phase = isReal ? (root.re < 0 ? 1 : 0) : Math.atan2(root.im, root.re) / Math.PI;
    const radius = Math.exp(Math.log(Math.hypot(root.re, root.im)) / power);
    return Array.from({length: power}, (_, index) => {
      const numerator = phase + 2 * index;
      const angle = Math.PI * numerator / power;
      const real = isReal && numerator % power === 0;
      const pureImaginary = isReal && 2 * numerator % (2 * power) === power;
      return point(real ? (numerator === 0 ? radius : -radius) : pureImaginary ? 0 : radius * Math.cos(angle),
        real ? 0 : radius * Math.sin(angle), root.count);
    });
  }

  function numerical(values) {
    // Use radii from the coefficient hull to seed Ehrlich–Aberth iteration (Bini, 1996).
    // https://arpi.unipi.it/handle/11568/48066
    const degree = values.length - 1;
    const terms = values.flatMap((value, i) => value ? [{i, log: Math.log(Math.abs(value)), sign: Math.sign(value)}] : []);
    const hull = [];
    for (const next of terms) {
      while (hull.length > 1) {
        const [a, b] = hull.slice(-2);
        if ((b.log - a.log) * (next.i - b.i) > (next.log - b.log) * (b.i - a.i)) break;
        hull.pop();
      }
      hull.push(next);
    }
    const guesses = [];
    for (let i = 1; i < hull.length; i++) {
      const a = hull[i - 1], b = hull[i];
      const count = b.i - a.i;
      const radius = finite(Math.exp((a.log - b.log) / count));
      for (let j = 0; j < count; j++) {
        const angle = 2 * Math.PI * (j + .37) / count + i * .19;
        guesses.push(point(radius * Math.cos(angle), radius * Math.sin(angle)));
      }
    }

    // Evaluate P and zP' after scaling each term at |z| to keep the arithmetic finite.
    function evaluate(x, y) {
      const radius = Math.hypot(x, y);
      if (!radius || !Number.isFinite(radius)) return null;
      const logRadius = Math.log(radius);
      let maximum = -Infinity;
      for (const {i, log} of terms) maximum = Math.max(maximum, log + i * logRadius);
      const unitX = x / radius, unitY = y / radius;
      let termX = 1, termY = 0, power = 0;
      let re = 0, im = 0, derivativeX = 0, derivativeY = 0, norm = 0;
      for (const {i, log, sign} of terms) {
        for (; power < i; power++) {
          const next = termX * unitX - termY * unitY;
          termY = termX * unitY + termY * unitX;
          termX = next;
        }
        const weight = sign * Math.exp(log + i * logRadius - maximum);
        re += weight * termX;
        im += weight * termY;
        derivativeX += i * weight * termX;
        derivativeY += i * weight * termY;
        norm += Math.abs(weight);
      }
      return {re, im, derivativeX, derivativeY, norm};
    }

    // Ehrlich–Aberth updates keep the simultaneous approximations apart.
    for (let iteration = 0; iteration < 120; iteration++) {
      let settled = 0;
      for (const [i, root] of guesses.entries()) {
        const {re: x, im: y} = root;
        const p = evaluate(x, y);
        if (!p) continue;
        const radius = Math.hypot(x, y);
        let sumX = 0, sumY = 0;
        for (let j = 0; j < degree; j++) {
          if (i === j) continue;
          const deltaX = (x - guesses[j].re) / radius;
          const deltaY = (y - guesses[j].im) / radius;
          const square = deltaX * deltaX + deltaY * deltaY;
          if (!square || !Number.isFinite(square)) continue;
          sumX += deltaX / square;
          sumY -= deltaY / square;
        }
        const rotationX = x / radius, rotationY = y / radius;
        const zSumX = rotationX * sumX - rotationY * sumY;
        const zSumY = rotationX * sumY + rotationY * sumX;
        const denX = p.derivativeX - (p.re * zSumX - p.im * zSumY);
        const denY = p.derivativeY - (p.re * zSumY + p.im * zSumX);
        const den = denX * denX + denY * denY;
        if (!den) continue;
        const quotientX = (p.re * denX + p.im * denY) / den;
        const quotientY = (p.im * denX - p.re * denY) / den;
        const dx = x * quotientX - y * quotientY;
        const dy = x * quotientY + y * quotientX;
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
        if (Math.hypot(quotientX, quotientY) < 3e-13) settled++;
        root.re -= dx;
        root.im -= dy;
      }
      if (settled === degree) break;
    }

    return guesses.map(root => {
      const result = evaluate(root.re, root.im);
      if (!result || Math.hypot(result.re, result.im) > 2e-11 * result.norm ||
          Math.hypot(result.derivativeX, result.derivativeY) < 1e-10 * result.norm) {
        throw new Error("Some roots are too close or poorly conditioned to locate reliably.");
      }
      if (Math.abs(root.im) <= 2e-12 * Math.abs(root.re)) {
        const onAxis = evaluate(root.re, 0);
        if (onAxis && Math.abs(onAxis.re) <= 2e-12 * onAxis.norm) root.im = 0;
      }
      return root;
    });
  }

  function solveTerms(terms) {
    const entries = [...terms].filter(([, value]) => value !== 0).sort((a, b) => a[0] - b[0]);
    if (!entries.length) return null;
    const zeroCount = entries[0][0];
    const zeros = zeroCount ? [point(0, 0, zeroCount)] : [];
    if (entries.length === 1) return zeros;

    const step = entries.reduce((divisor, [degree]) => gcd(divisor, degree - zeroCount), 0);
    const degree = (entries.at(-1)[0] - zeroCount) / step;
    if (degree * step > 4096 || degree > 256) {
      throw new Error("Root finding supports up to degree 256 for general polynomials and 4,096 nonzero roots for sparse powers.");
    }
    const values = Array(degree + 1).fill(0);
    for (const [degree, coefficient] of entries) values[(degree - zeroCount) / step] = coefficient;
    let roots;
    if (degree === 1 && step > 1 && (!Number.isFinite(values[0] / values[1]) || values[0] / values[1] === 0)) {
      const radius = finite(Math.exp((Math.log(Math.abs(values[0])) - Math.log(Math.abs(values[1]))) / step));
      const sign = -Math.sign(values[0]) * Math.sign(values[1]);
      return zeros.concat(lift(point(sign), step).map(root => point(root.re * radius, root.im * radius)));
    }
    if (degree === 1) roots = [point(finite(-values[0] / values[1]))];
    else if (degree === 2) roots = quadratic(...values);
    else {
      const factors = repeatedFactor(values);
      roots = factors
        ? factors.flatMap(factor => solveTerms(new Map(factor.map((value, i) => [i, finite(value)]))))
        : numerical(values);
    }
    return zeros.concat(roots.flatMap(root => lift(root, step)));
  }

  function solveNode(node) {
    if (node.value !== undefined) return finite(node.value) === 0 ? null : [];
    if (node.variable === "x") return [point(0)];
    if (node.op === "^") {
      const roots = solveNode(node.left);
      return roots?.map(root => ({...root, count: root.count * node.right.value})) ?? null;
    }
    if (node.op === "*") {
      const left = solveNode(node.left);
      const right = solveNode(node.right);
      return left && right ? left.concat(right) : null;
    }
    if (node.op === "/") return solveNode(node.left);
    if (node.op === "-" && node.left.value === 0) return solveNode(node.right);

    // Keep a translated power in its original coordinates instead of expanding it.
    if ((node.op === "+" || node.op === "-") && node.left.op === "^" && node.right.value !== undefined) {
      const base = coefficients(node.left.left);
      if (base.size <= 2 && base.get(1) && [...base.keys()].every(i => i <= 1)) {
        const exponent = node.left.right.value;
        const constant = finite(node.right.value * (node.op === "+" ? 1 : -1));
        const roots = solveTerms(new Map([[0, constant], [exponent, 1]]));
        return roots.map(root => point(finite((root.re - (base.get(0) ?? 0)) / base.get(1)),
          finite(root.im / base.get(1)), root.count));
      }
    }
    return solveTerms(coefficients(node));
  }

  function solve(evaluate, gain) {
    const roots = solveNode(specialize(evaluate.tree, gain));
    if (!roots) return null;
    const merged = new Map();
    for (const root of roots) {
      const key = root.re + "," + root.im;
      const previous = merged.get(key);
      if (previous) previous.count += root.count;
      else merged.set(key, root);
    }
    return [...merged.values()];
  }
  return {solve, solveTerms, terms: evaluate => coefficients(specialize(evaluate.tree, 0))};
})();
if (typeof module !== "undefined") module.exports = PolynomialRoots;
