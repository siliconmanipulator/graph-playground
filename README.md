# Locus Lab

A dependency-free Cartesian algebraic plotter. Open `dist/index.html` or serve `dist` with any static host.

Enter one expression per row and use **+ Add** to plot several at once. Enter algebraic functions such as `y=sqrt(x)`, rational functions such as `y=1/(x-2)`, implicit equations such as `x^2+y^2=4`, or named functions such as `f(x)=x^2` and `y=f(x-1)`. Expressions such as `y=a*x^2+b` create sliders for `a` and `b`, each with its own minimum and maximum. Parameters with the same name are shared between expressions. For polynomial equations such as `X^100 + K = 0`, the graph shows the difference between the two sides. Polynomial root trails sweep the most recently adjusted parameter while holding the others at their current values.

Drag to pan, scroll to zoom at the pointer, or use the graph buttons. With the graph focused, the arrow keys pan and +/− zoom.

Real roots are marked with crosses on the Cartesian x-axis. The complex plane is always visible and shows nonreal roots when present. The counts include multiplicity. The numerical solver handles general degrees through 256, with larger sparse powers and multiplicities supported by the algebraic paths. Ill-conditioned results that cannot be resolved are reported beside the graph.

The Root locus panel shows sampled roots for nonnegative gains. Bright dots highlight the sweep from zero to the selected gain. Gain values and coordinates display up to one decimal place. The gain controls retain their 0.001 increments. Hover over an open-loop pole or zero for its full computed coordinates.

Enter numerator and denominator polynomials in s in the Transfer function form. The Root locus panel uses the roots of D(s) + K·N(s) for negative unity feedback. It marks open-loop poles with crosses and finite zeros with circles, using the entered numerator and denominator as written. The polynomial graph and transfer function have independent gain sliders, gain limits, and sweeps.
