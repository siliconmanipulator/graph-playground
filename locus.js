"use strict";

const Sweep = (() => {
  const anchor = (min, max) => Math.max(min, Math.min(max, 0));

  function sample({sources, min, max}, publish, cancelled = () => false) {
    const polynomials = sources.map(Polynomial.compile);
    const start = anchor(min, max);
    const ends = [min, max].filter(end => end !== start);
    const gains = [start];
    for (let i = 1; i <= 100; i++) {
      // Cluster near both ends, including K = 0 where several branches can meet.
      const fraction = (1 - Math.cos(Math.PI * i / 100)) / 2;
      for (const end of ends) gains.push(start + (end - start) * fraction);
    }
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

  return {anchor, sample};
})();

if (typeof WorkerGlobalScope !== "undefined" && self instanceof WorkerGlobalScope) {
  importScripts("./math.js", "./roots.js");
  self.addEventListener("message", event => Sweep.sample(event.data, result => self.postMessage(result)));
}
