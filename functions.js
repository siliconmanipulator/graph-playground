"use strict";

// Compile expressions to numeric functions without executing input as JavaScript.
const GraphFunctions = (() => {
  const builtins = {
    sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs
  };
  const operators = {
    "+": [1, (a, b) => a + b], "-": [1, (a, b) => a - b],
    "*": [2, (a, b) => a * b], "/": [2, (a, b) => a / b],
    "^": [4, (a, b) => a ** b]
  };
  const comparisons = {
    "<": (a, b) => a < b, ">": (a, b) => a > b,
    "<=": (a, b) => a <= b, ">=": (a, b) => a >= b,
    "=": (a, b) => a === b
  };
  const definition = /^([a-z][a-z0-9_]*)\s*\(\s*x\s*\)\s*=/i;

  function normalize(text) {
    const superscripts = "⁰¹²³⁴⁵⁶⁷⁸⁹";
    return text.toLowerCase().replace(/π/g, "pi")
      .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, digits => "^" + [...digits].map(digit => superscripts.indexOf(digit)).join(""))
      .replace(/[−–]/g, "-").replace(/[×·]/g, "*").replace(/÷/g, "/")
      .replace(/≤/g, "<=").replace(/≥/g, ">=").replace(/\*\*/g, "^");
  }

  function compile(source, resolve) {
    const normalized = normalize(source).replace(definition, "");
    const explicit = normalized.match(/^y\s*=\s*(.*)$/);
    const expression = explicit && !/\by\b/.test(explicit[1].split("{", 1)[0]) ? explicit[1] : normalized;
    const implicitEquation = /\by\b/.test(expression.split("{", 1)[0]) || /^x\s*=/.test(expression);
    const tokens = expression.match(/(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z][a-z0-9_]*|<=|>=|[^\s]/g) ?? [];
    let index = 0;
    const peek = () => tokens[index];
    const take = () => tokens[index++];
    function expect(token) {
      if (take() !== token) throw new Error("Expected “" + token + "”.");
    }
    function atom() {
      const token = take();
      if (token === "(" || token === "|") {
        const inner = parse(1);
        expect(token === "|" ? "|" : ")");
        return token === "|" ? (x, k, y) => Math.abs(inner(x, k, y)) : inner;
      }
      if (token === "+") return parse(3);
      if (token === "-") {
        const inner = parse(3);
        return (x, k, y) => -inner(x, k, y);
      }
      if (token === "x") return x => x;
      if (token === "y" && implicitEquation) return (_, __, y) => y;
      if (token === "k") return (_, k) => k;
      if (token === "pi") return () => Math.PI;
      if (token === "e") return () => Math.E;
      if (/^[\d.]/.test(token) && Number.isFinite(Number(token))) return () => Number(token);
      if (token && /^[a-z]/.test(token) && peek() === "(") {
        const fn = Object.hasOwn(builtins, token) ? builtins[token] : resolve(token);
        take();
        const argument = parse(1);
        expect(")");
        return (x, k, y) => fn(argument(x, k, y), k);
      }
      throw new Error(token ? "Unexpected “" + token + "”." : "Finish the expression.");
    }
    function parse(minimum) {
      let left = atom();
      while (peek() !== undefined) {
        const token = peek();
        const explicit = Object.hasOwn(operators, token);
        const implicit = token === "(" || /^[a-z\d.]/.test(token);
        if (!explicit && !implicit) break;
        const [precedence, operation] = operators[explicit ? token : "*"];
        if (precedence < minimum) break;
        if (explicit) take();
        const previous = left;
        const right = parse(precedence + (token === "^" ? 0 : 1));
        left = (x, k, y) => operation(previous(x, k, y), right(x, k, y));
      }
      return left;
    }
    let curve = parse(1);
    if (implicitEquation) {
      expect("=");
      const left = curve;
      const right = parse(1);
      curve = (x, k, y) => left(x, k, y) - right(x, k, y);
    }
    const conditions = [];
    while (peek() === "{") {
      take();
      let left = parse(1);
      do {
        const op = take();
        if (!Object.hasOwn(comparisons, op)) throw new Error("Enter a comparison inside braces.");
        const right = parse(1);
        const previous = left;
        conditions.push((x, k, y) => comparisons[op](previous(x, k, y), right(x, k, y)));
        left = right;
      } while (Object.hasOwn(comparisons, peek()));
      expect("}");
    }
    if (peek() !== undefined) throw new Error("Unexpected “" + peek() + "”.");
    const evaluate = conditions.length
      ? (x, k, y) => conditions.every(check => check(x, k, y)) ? curve(x, k, y) : NaN
      : curve;
    return Object.assign(evaluate, {implicit: implicitEquation});
  }

  function program(sources) {
    const definitions = new Map(), resolved = new Map(), active = new Set();
    for (const source of sources) {
      const name = source.match(definition)?.[1].toLowerCase();
      if (name && !definitions.has(name)) definitions.set(name, source);
    }
    function resolve(name) {
      if (resolved.has(name)) return resolved.get(name);
      if (!definitions.has(name)) throw new Error("Unknown function “" + name + "”.");
      if (active.has(name)) throw new Error("Circular function definition for “" + name + "”.");
      active.add(name);
      try {
        const evaluate = compile(definitions.get(name), resolve);
        resolved.set(name, evaluate);
        return evaluate;
      } finally {
        active.delete(name);
      }
    }
    return source => compile(source, resolve);
  }
  return {program};
})();
if (typeof module !== "undefined") module.exports = GraphFunctions;
