"use strict";

const Polynomial = (() => {
  function compile(source) {
    if (source.length > 1000) throw new Error("Keep each polynomial under 1,000 characters.");
    const superscripts = "⁰¹²³⁴⁵⁶⁷⁸⁹";
    const expression = source.toLowerCase()
      .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, digits => "^" + [...digits].map(digit => superscripts.indexOf(digit)).join(""))
      .replace(/[−–]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/").replace(/\*\*/g, "^")
      .replace(/^\s*(?:y|f\(\s*x\s*\))\s*=\s*/, "");
    const tokens = (expression.match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z]+|[^\s]/g) ?? [])
      .flatMap(token => /^[xk]+$/.test(token) ? [...token] : [token]);
    let index = 0;
    const peek = () => tokens[index];
    const take = () => tokens[index++];
    const number = token => token !== undefined && /^[\d.]/.test(token) && Number.isFinite(Number(token));
    const constant = value => ({value, evaluate: () => value});
    const x = {variable: "x", evaluate: value => value};
    const k = {variable: "k", evaluate: (_, gain) => gain};
    const operations = {
      "+": (a, b) => a + b,
      "-": (a, b) => a - b,
      "*": (a, b) => a * b,
      "/": (a, b) => a / b,
      "^": (a, b) => a ** b,
    };
    function combine(op, left, right) {
      const operation = operations[op];
      if (left.value !== undefined && right.value !== undefined) {
        const value = operation(left.value, right.value);
        if (!Number.isFinite(value)) throw new Error("A constant in this polynomial is too large.");
        return constant(value);
      }
      if (op === "*") {
        return {op, left, right, evaluate: (x, k) => {
          const a = left.evaluate(x, k);
          const b = right.evaluate(x, k);
          return a === 0 || b === 0 ? 0 : a * b;
        }};
      }
      return {op, left, right, evaluate: (x, k) => operation(left.evaluate(x, k), right.evaluate(x, k))};
    }
    function atom() {
      const token = take();
      if (token === "(") {
        const result = sum();
        if (take() !== ")") throw new Error("Close each opening parenthesis.");
        return result;
      }
      if (token === "x") return x;
      if (token === "k") return k;
      if (number(token)) return constant(Number(token));
      if (token === undefined) throw new Error("Finish the polynomial.");
      throw new Error("Unexpected “" + token + "”. Use only numbers, X, K, and polynomial operations.");
    }
    function power() {
      const base = atom();
      if (peek() !== "^") return base;
      take();
      const exponent = atom();
      if (!Number.isSafeInteger(exponent.value) || exponent.value < 0) {
        throw new Error("Use a nonnegative whole number as the exponent.");
      }
      if (exponent.value === 0) return constant(1);
      return combine("^", base, exponent);
    }
    function unary() {
      if (peek() === "+") { take(); return unary(); }
      if (peek() === "-") { take(); return combine("*", constant(-1), unary()); }
      return power();
    }
    function product() {
      let left = unary();
      while (["*", "/", "x", "k", "("].includes(peek())) {
        const token = peek();
        const explicit = token === "*" || token === "/";
        if (explicit) take();
        const right = unary();
        if (token === "/" && (right.value === undefined || right.value === 0)) {
          throw new Error("Divide only by a nonzero constant to keep the expression polynomial.");
        }
        left = combine(explicit ? token : "*", left, right);
      }
      return left;
    }
    function sum() {
      let left = product();
      while (peek() === "+" || peek() === "-") {
        const op = take();
        left = combine(op, left, product());
      }
      return left;
    }

    // Accept both a function and a characteristic equation. Plot the residual for an equation.
    let polynomial = sum();
    if (peek() === "=") {
      take();
      polynomial = combine("-", polynomial, sum());
    }
    if (peek() !== undefined) throw new Error("Unexpected “" + peek() + "”. Check the polynomial syntax.");
    return Object.assign((x, k) => polynomial.evaluate(x, k), {tree: polynomial});
  }
  return {compile};
})();
if (typeof module !== "undefined") module.exports = Polynomial;
