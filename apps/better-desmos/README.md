# Better Desmos

Source for `mini-proj/better-desmos/`. A static, client-only graphing calculator: no server, hosted on GitHub Pages.

```bash
cd apps/better-desmos
npm install
npm run dev      # local dev server
npm test         # Vitest (parser, compiler, geometry, SymPy translation)
npm run build    # writes the site to ../../mini-proj/better-desmos (commit the output)
```

## How it works

| Layer | Where | Notes |
|---|---|---|
| Input | MathLive `<math-field>` | LaTeX in, one field per row |
| Parse | `src/engine/parse.js` | Cortex Compute Engine, LaTeX to MathJSON, then `normalize()` |
| Classify and compile | `src/engine/analyze.js`, `inline.js`, `codegen.js` | Row type detection, user functions and variables, degree mode, MathJSON to JS. Sliders live in a shared object `P`, so moving one never recompiles |
| Calculus (fast path) | `diff.js`, `runtime.js` | Symbolic derivatives, adaptive Gauss-Kronrod integrals, numeric limits |
| Display algebra | `simplify.js`, `latex.js`, `vector.js` | Derivative results are simplified and printed as LaTeX (`∂/∂x (x²y)` → `2xy`) without SymPy; gradient, divergence and curl |
| 2D rendering | `src/render2d/` | Canvas. Adaptive curve tracing, marching squares for implicit curves, raster for inequalities, numeric roots, extrema and intersections. `field2d.js`: vector-field arrows and streamlines |
| Number systems | `complex.js`, `hyper.js`, `codegenH.js` | Complex arithmetic, and ℂ, 𝕋, ℍ and 𝕆 as arrays of components. `codegenH.js` compiles MathJSON over the chosen algebra. Factors keep the order they were typed in, so `ij ≠ ji` |
| Special functions | `special.js`, `functions.js` | About 100 functions over the complex numbers, checked against mpmath. `functions.js` is the registry: names, aliases, arity, LaTeX signature, and the catalogue for the ƒ Functions panel |
| Domain colouring | `src/render2d/domain.js` | Hue shows phase and brightness shows modulus. A coarse image is drawn at once, then refined in the background |
| 3D rendering | `src/render3d/` | three.js, lazy-loaded the first time 3D is opened. `geometry3d.js` is pure (heightfields, marching tetrahedra, tubes, field sampling) and unit-tested; `scene3d.js` is the scene, orbit controls and hover read-out |
| Exact math | `src/symbolic/` | SymPy in a Pyodide worker loaded from the jsDelivr CDN on first use (about 10 MB, cached). `toSympy.js` translates the same MathJSON |
| State | `src/state/doc.js` | One JSON document: localStorage autosave, share link in the URL hash (`#d=`), JSON import and export |

Row types in 2D: `y=f(x)`, `x=f(y)`, implicit `F(x,y)=G(x,y)`, inequalities, parametric `(x(t),y(t))`, polar `r=f(θ)`, points and lists of points, vector fields `⟨P,Q⟩`, `f(x)=…` definitions, `a=…` constants, and plain numeric expressions. Undefined symbols such as `a` or `k` become sliders automatically.

Row types in 3D: surfaces `z=f(x,y)` (also `y=f(x,z)`, `x=f(y,z)`), implicit surfaces `F(x,y,z)=G(x,y,z)`, space curves `(x(t),y(t),z(t))`, parametric surfaces `(x(u,v),y(u,v),z(u,v))`, points, and vector fields `⟨P,Q,R⟩`. A bare `f(x,y)` is drawn as `z=f(x,y)`. Each mode keeps its own list of rows. A free `w` already acts as a slider, which gives a 4D slice for free.

### Tables and regression

**+ Table** adds a table. Column headers are names (`x_1`, `y_1`, …) and every column is plotted against the first one. Paste cells from a spreadsheet or CSV to fill it. In 3D and 4D, a table with three columns is drawn as points.

`y_1 ~ m x_1 + b` fits `m` and `b` to the table by least squares, draws the line and shows R². The **Fit…** menu under a table writes this row for you. Symbols in the model that are neither table columns nor defined elsewhere are its parameters, and other rows can use the fitted values. Models that are linear in their parameters (lines, polynomials, logarithms) are solved directly; others (`a e^{b x_1}`, `a x_1^b`) use Levenberg–Marquardt. See `tables.js` and `regression.js` in `src/engine/`.

### Vector fields

Write `⟨P,Q⟩` (or `⟨P,Q,R⟩` in 3D), or any tuple that mentions `x`, `y` or `z`. Arrows sit on a grid at multiples of the spacing ("every 0.25 / 0.5 / 1 / 2 / 5"), chosen per row or as the default in Settings. If the requested spacing would be unreadably dense for the current zoom, it is raised by a whole factor and the canvas says so. Length is either proportional to the field's size (normalised to the 90th percentile so one pole cannot flatten everything) or equal for all arrows; colour optionally encodes magnitude. 2D also has evenly spaced streamlines. The ∇·F and ∇×F buttons compute divergence and curl symbolically, and ∇f gives the gradient of a scalar row.

### ∇ notation

`∇f`, `∇f(x,y,z)`, `-∇f`, `∇·F`, `∇×F`, `∇²f` and `∇·∇f` can be typed directly (`f` must be defined in another row). They are expanded symbolically, so the result is a normal field or expression that can be plotted.

### 4D

4D mode shows **3D slices of 4D objects**. `w` is the slice position, with a slider (and play button) over the graph. Its range is the `w` range in Settings.

- `F(x,y,z,w)=G(x,y,z,w)` is a hypersurface, drawn as the slice at the current `w`. `x²+y²+z²+w²=9` gives spheres that shrink and vanish at |w| = 3. `w=f(x,y,z)` and `z=f(x,y,w)` work too.
- **Rotate in 4D** (xw, yw, zw sliders, each with a spin button) turns the slicing hyperplane in the 4th dimension, so you see a different cross-section of the same shape. Tooltips report the true 4D point.
- `(x(t),y(t),z(t),w(t))` is a curve and `(x(u,v),y(u,v),z(u,v),w(u,v))` is a surface. They are projected to 3D (orthographic or perspective) and coloured by their position along w′. A 4-tuple of constants is a point.
- `⟨P,Q,R,S⟩` is a field, drawn on the slice. The arrow shows the (x′,y′,z′) part and colour shows either size or the w′-component. `∇f` takes four partials when `f` involves `w`, and `∇·F` takes a 4-component divergence.
- `w=f(x,y,z)` (for example `w=1/z`) **sets w** in place of the slider: every 4D object is then sliced along that hypersurface instead of a flat `w = const`. Turning the row off (its colour dot) gives the slider back. To draw the hypersurface itself, use "Draw as hypersurface".
- 2D, 3D and 4D keep separate lists of rows, so switching never loses work.

### Variables defined by functions

`a = x^2 + y` is a definition. Any other row can use `a`, and the definition is inlined before the row is compiled. Definitions may depend on the coordinates and on other definitions, but not on themselves.

### Number systems

Choose the number system with the **Numbers** switch under the header. Its insert bar gains the unit buttons.

| | System | Units and rules |
|---|---|---|
| ℝ | real | the default |
| ℂ | complex `a + bi` | `i² = −1`; `z = x + iy` in 2D |
| 𝕋 | tricomplex `a + bi + cj` | `i³ = 1`, `j = i²`. Commutative and associative, isomorphic to ℝ ⊕ ℂ. There is no 3D division algebra (Frobenius), so some nonzero numbers have no inverse |
| ℍ | quaternions `a + bi + cj + dk` | `i² = j² = k² = ijk = −1`. Not commutative |
| 𝕆 | octonions, units `i j k l m n o` | Cayley–Dickson doubling of ℍ. Neither commutative nor associative, but the norm is multiplicative |

In ℍ and 𝕆, analytic functions (`exp`, `sin`, `ζ`, `Γ` and the others) act on `q = a + v` through the complex slice: `f(a + |v| i)` with `i` replaced by `v/|v|`. In 𝕋 they act through the ℝ ⊕ ℂ splitting.

How each mode draws a row:

- **2D, ℂ.** A function of `z` is drawn by domain colouring. Hover the graph to read `z` and `f(z)`. `|z^2-1|=1` is an implicit curve. A constant such as `(1+2i)^2` shows its value and a point.
- **3D, ℂ.** `f(x+iy)` is a surface with height `|f|`, coloured by phase.
- **4D, ℂ.** `w = f(z)` is the graph of a complex function in ℂ² = ℝ⁴: the axes are Re z, Im z, Re w, Im w, and 4D rotation applies to it.
- **3D and 4D, 𝕋, ℍ and 𝕆.** `q = x + yi + zj (+ wk)` is the point. A bare `f(q)` is drawn as the level set `|f(q)| = level`, coloured by phase, and the level can be edited. `F(q) = G(q)` uses the real part. Components that do not fit in the view, such as `l…o` in 𝕆, become sliders `q_l … q_o`.

### Special functions

Open **ƒ Functions** to search the catalogue and insert a function. It covers:

- **Gamma family:** Γ (also the incomplete forms), log Γ, ψ, ψ⁽ⁿ⁾, B, binomials, Pochhammer symbols and harmonic numbers.
- **Zeta family:** ζ (and Hurwitz ζ), η, ξ, Siegel Z and θ, Dirichlet β, polylogarithms and Bernoulli numbers.
- **Error functions and integrals:** erf, erfc and erfi, Ei, E₁, li, Si, Ci, Shi, Chi, and the Fresnel integrals.
- **Bessel and Airy:** Bessel J, Y, I and K, the Hankel functions, spherical Bessel functions, and Airy Ai and Bi.
- **Lambert W:** every branch k.
- **Elliptic and modular:** the elliptic integrals K, E and F, Jacobi sn, cn and dn, Jacobi θ, Dedekind η, and Klein's j.
- **Hypergeometric:** ₀F₁, ₁F₁ and ₂F₁.
- **Orthogonal polynomials:** Legendre (including associated), spherical harmonics, Hermite, Laguerre, Chebyshev T and U, and Gegenbauer.
- **Number theory:** gcd, lcm, primes, π(n), φ, σₖ, μ, partitions, and the Fibonacci, Lucas and Catalan numbers.

Subscript forms work: `J_0(x)`, `W_{-1}(x)`, `\psi_1(x)`. Every function takes complex arguments, and lifts to 𝕋, ℍ and 𝕆. In ℝ, a value that is not real is shown as a gap.

Derivatives of most of these functions are exact (`d/dx Γ(x) = Γ(x)ψ(x)`, `d/dx J_0(x) = (J₋₁(x) − J₁(x))/2`). The rest fall back to numeric derivatives.

### Fractals (2D)

A row that is just one of these is drawn as a fractal in any number system:

| Row | Draws |
|---|---|
| `mandelbrot`, `mandelbrot(p)`, `mandelbrot(p, N)` | Mandelbrot set (multibrot for p ≠ 2) |
| `julia(c)`, `julia(c, p)`, `julia(c, p, N)` | Julia set, e.g. `julia(-0.8+0.156i)`. `c` can be a slider |
| `burningship`, `burningship(N)` | Burning Ship |
| `newton(f)`, `newton(f, N)` | Newton fractal of any f(z), coloured by the root reached |

Without `N`, the iteration limit grows as you zoom in. Hovering shows the escape time, or the root for `newton`.

## Planned

Hidden-surface projection of whole hypersurfaces (they are shown as slices for now).

## Notes

- Pyodide only works over `http(s)`, so test through a server, not `file://`.
- Opening a share link keeps edits in the URL and never overwrites the viewer's own saved graph.
