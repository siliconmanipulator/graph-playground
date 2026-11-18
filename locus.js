"use strict";

const Sweep = (() => {
  function sample({sources, min = 0, max}, publish, cancelled = () => false) {
    const polynomials = sources.map(Polynomial.compile);
    // Cluster near both ends of the sweep.
    const steps = 180;
    const gains = Array.from({length: steps + 1}, (_, i) => {
      const position = (1 - Math.cos(Math.PI * i / steps)) / 2;
      return min * (1 - position) + max * position;
    });
    let next = 0;
    let skipped = false;

    function chunk() {
      if (cancelled()) return;
      const time = performance.now();
      const samples = [];
      do {
        const k = gains[next++];
        const roots = [];
        for (const [index, polynomial] of polynomials.entries()) {
          try {
            for (const {re, im} of PolynomialRoots.solve(polynomial, k) ?? []) roots.push({re, im, index});
          } catch {
            skipped = true;
          }
        }
        samples.push({k, roots});
      } while (next < gains.length && performance.now() - time < 18);
      const done = next === gains.length;
      publish({samples, done, skipped});
      if (!done) setTimeout(chunk, 0);
    }
    chunk();
  }

  return {sample};
})();

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  importScripts("./math.js", "./roots.js");
  self.addEventListener("message", event => Sweep.sample(event.data, result => self.postMessage(result)));
}
