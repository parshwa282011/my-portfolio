// The special-function registry: canonical names, the spellings that reach them,
// how many arguments they take, and their implementations.
//
//   c(...pairs) -> pair     complex implementation (all arguments complex)
//   real(...nums) -> num    real-only functions (number theory, ...)
//
// Real mode calls c with real arguments and keeps the result when it is real.
// Hypercomplex modes extend c with algebra.liftFn (see hyper.js).
import * as S from "./special.js";
import * as Cx from "./complex.js";

const RE = (v) => [v, 0];
const P = (v) => (Array.isArray(v) ? v : [v, 0]);

// name -> { c?, real?, n: [min, max], cat, sig, doc }
export const FUNCS = {};
const def = (name, spec) => {
  FUNCS[name] = { n: [1, 1], ...spec, name };
};

// ---- complex-number utilities (handled by codegen for the hypercomplex systems)
def("Real", { c: (z) => RE(z[0]), cat: "Complex numbers", sig: "\\operatorname{Re}(z)", doc: "Real part" });
def("Imaginary", { c: (z) => RE(z[1]), cat: "Complex numbers", sig: "\\operatorname{Im}(z)", doc: "Imaginary part (the vector part for quaternions / octonions)" });
def("Argument", { c: (z) => RE(Cx.arg(z)), cat: "Complex numbers", sig: "\\arg(z)", doc: "Phase angle" });
def("Conjugate", { c: (z) => Cx.conj(z), cat: "Complex numbers", sig: "\\overline{z}", doc: "Conjugate (every imaginary unit flips sign)" });
def("Norm", { c: (z) => RE(Cx.abs(z)), cat: "Complex numbers", sig: "\\operatorname{norm}(z)", doc: "Modulus |z|" });
def("Cis", { c: (z) => S.cis(z), cat: "Complex numbers", sig: "\\operatorname{cis}(\\theta)", doc: "cos θ + i sin θ" });
def("Part", { n: [2, 2], c: (z, k) => RE(z[k[0]] ?? NaN), cat: "Complex numbers", sig: "\\operatorname{part}(q,k)", doc: "Component k of a (hyper)complex number (0 = real part)" });

// ---- elementary extras
def("Sinc", { c: S.sinc, cat: "Elementary", sig: "\\operatorname{sinc}(x)", doc: "sin x / x" });
def("Logistic", { c: S.logistic, cat: "Elementary", sig: "\\operatorname{logistic}(x)", doc: "1 / (1 + e^(−x)), the sigmoid" });
def("Gudermannian", { c: S.gd, cat: "Elementary", sig: "\\operatorname{gd}(x)", doc: "Gudermannian function" });
def("Frac", { real: (x) => x - Math.floor(x), cat: "Elementary", sig: "\\operatorname{frac}(x)", doc: "Fractional part" });
def("Trunc", { real: Math.trunc, cat: "Elementary", sig: "\\operatorname{trunc}(x)", doc: "Round toward zero" });
def("Heaviside", { real: (x) => (x > 0 ? 1 : x < 0 ? 0 : 0.5), cat: "Elementary", sig: "\\operatorname{step}(x)", doc: "Heaviside step (½ at 0)" });
def("Clamp", { n: [3, 3], real: (x, a, b) => Math.min(Math.max(x, a), b), cat: "Elementary", sig: "\\operatorname{clamp}(x,a,b)", doc: "x limited to [a, b]" });
def("Agm", { n: [2, 2], c: S.agm, cat: "Elementary", sig: "\\operatorname{agm}(a,b)", doc: "Arithmetic–geometric mean" });

// ---- gamma family
def("Gamma", {
  n: [1, 2],
  c: (a, b) => (b ? S.gammaUpper(a, b) : S.gamma(a)),
  cat: "Gamma & factorials",
  sig: "\\Gamma(z)",
  doc: "Gamma function; Γ(s, x) is the upper incomplete gamma",
});
def("GammaLower", { n: [2, 2], c: S.gammaLower, cat: "Gamma & factorials", sig: "\\operatorname{gammalower}(s,x)", doc: "Lower incomplete gamma γ(s, x)" });
def("GammaP", { n: [2, 2], c: S.gammaP, cat: "Gamma & factorials", sig: "\\operatorname{gammap}(s,x)", doc: "Regularised P(s, x) = γ(s, x)/Γ(s)" });
def("GammaQ", { n: [2, 2], c: S.gammaQ, cat: "Gamma & factorials", sig: "\\operatorname{gammaq}(s,x)", doc: "Regularised Q(s, x) = Γ(s, x)/Γ(s)" });
def("LogGamma", { c: S.loggamma, cat: "Gamma & factorials", sig: "\\operatorname{lgamma}(z)", doc: "log Γ(z) (principal branch; ln|Γ(x)| on the real line)", realFast: S.lgammaReal });
def("Digamma", { c: S.digamma, cat: "Gamma & factorials", sig: "\\psi(z)", doc: "Digamma ψ(z) = Γ′(z)/Γ(z)" });
def("Polygamma", { n: [2, 2], c: S.polygamma, cat: "Gamma & factorials", sig: "\\operatorname{polygamma}(n,z)", doc: "Polygamma ψ⁽ⁿ⁾(z)" });
def("Beta", { n: [2, 2], c: S.beta, cat: "Gamma & factorials", sig: "\\operatorname{B}(a,b)", doc: "Beta function Γ(a)Γ(b)/Γ(a+b)" });
def("BetaRegularized", { n: [3, 3], real: S.betaReg, cat: "Gamma & factorials", sig: "\\operatorname{betainc}(x,a,b)", doc: "Regularised incomplete beta I_x(a, b)" });
def("Binomial", { n: [2, 2], c: S.binomial, cat: "Gamma & factorials", sig: "\\binom{n}{k}", doc: "Binomial coefficient (any complex n, k)" });
def("Pochhammer", { n: [2, 2], c: S.pochhammer, cat: "Gamma & factorials", sig: "\\operatorname{pochhammer}(a,n)", doc: "Rising factorial (a)ₙ" });
def("FallingFactorial", { n: [2, 2], c: S.fallingFactorial, cat: "Gamma & factorials", sig: "\\operatorname{npr}(n,k)", doc: "Falling factorial n!/(n−k)!" });
def("Harmonic", { c: S.harmonic, cat: "Gamma & factorials", sig: "\\operatorname{harmonic}(n)", doc: "Harmonic number H_n (any complex n)" });

// ---- zeta family
def("Zeta", { n: [1, 2], c: (s, a) => (a ? S.hurwitz(s, a) : S.zeta(s)), cat: "Zeta & L-functions", sig: "\\zeta(s)", doc: "Riemann zeta; ζ(s, a) is the Hurwitz zeta" });
def("DirichletEta", { c: S.eta, cat: "Zeta & L-functions", sig: "\\eta(s)", doc: "Dirichlet eta (alternating zeta)" });
def("RiemannXi", { c: S.xi, cat: "Zeta & L-functions", sig: "\\xi(s)", doc: "Riemann ξ(s) = ½ s(s−1) π^(−s/2) Γ(s/2) ζ(s)" });
def("DirichletBeta", { c: S.dirichletBeta, cat: "Zeta & L-functions", sig: "\\beta(s)", doc: "Dirichlet beta Σ (−1)ᵏ/(2k+1)ˢ" });
def("SiegelZ", { c: S.siegelZ, cat: "Zeta & L-functions", sig: "\\operatorname{siegelz}(t)", doc: "Riemann–Siegel Z(t): real on the real line, zero where ζ(½+it) is" });
def("SiegelTheta", { c: S.siegelTheta, cat: "Zeta & L-functions", sig: "\\operatorname{siegeltheta}(t)", doc: "Riemann–Siegel θ(t)" });
def("PolyLog", { n: [2, 2], c: S.polylog, cat: "Zeta & L-functions", sig: "\\operatorname{Li}_{s}(z)", doc: "Polylogarithm Liₛ(z)" });
def("Bernoulli", {
  n: [1, 2],
  c: (n, x) => (x ? (Cx.isInt(n) && n[0] >= 0 ? S.bernoulliPoly(n[0], x) : Cx.NAN) : Cx.isInt(n) ? RE(S.bernoulli(n[0])) : Cx.NAN),
  cat: "Zeta & L-functions",
  sig: "\\operatorname{bernoulli}(n)",
  doc: "Bernoulli number Bₙ; bernoulli(n, x) is the polynomial",
});

// ---- error functions and integrals
def("Erf", { c: S.erf, cat: "Error functions & integrals", sig: "\\operatorname{erf}(z)", doc: "Error function" });
def("Erfc", { c: S.erfc, cat: "Error functions & integrals", sig: "\\operatorname{erfc}(z)", doc: "Complementary error function" });
def("Erfi", { c: S.erfi, cat: "Error functions & integrals", sig: "\\operatorname{erfi}(z)", doc: "Imaginary error function" });
def("Ei", { c: S.ei, cat: "Error functions & integrals", sig: "\\operatorname{Ei}(z)", doc: "Exponential integral Ei" });
def("E1", { c: S.e1, cat: "Error functions & integrals", sig: "\\operatorname{E1}(z)", doc: "Exponential integral E₁" });
def("LogIntegral", { c: S.li, cat: "Error functions & integrals", sig: "\\operatorname{li}(x)", doc: "Logarithmic integral li(x)" });
def("Si", { c: S.si, cat: "Error functions & integrals", sig: "\\operatorname{Si}(z)", doc: "Sine integral" });
def("Ci", { c: S.ci, cat: "Error functions & integrals", sig: "\\operatorname{Ci}(z)", doc: "Cosine integral" });
def("Shi", { c: S.shi, cat: "Error functions & integrals", sig: "\\operatorname{Shi}(z)", doc: "Hyperbolic sine integral" });
def("Chi", { c: S.chi, cat: "Error functions & integrals", sig: "\\operatorname{Chi}(z)", doc: "Hyperbolic cosine integral" });
def("FresnelS", { c: S.fresnelS, cat: "Error functions & integrals", sig: "\\operatorname{fresnels}(z)", doc: "Fresnel S(z) = ∫ sin(πt²/2) dt" });
def("FresnelC", { c: S.fresnelC, cat: "Error functions & integrals", sig: "\\operatorname{fresnelc}(z)", doc: "Fresnel C(z) = ∫ cos(πt²/2) dt" });

// ---- Bessel, Airy, Lambert
const B2 = { n: [2, 2], cat: "Bessel, Airy, Lambert W" };
def("BesselJ", { ...B2, c: S.besselJ, sig: "J_{\\nu}(z)", doc: "Bessel J_ν(z) (also besselj(ν, z))" });
def("BesselY", { ...B2, c: S.besselY, sig: "Y_{\\nu}(z)", doc: "Bessel Y_ν(z)" });
def("BesselI", { ...B2, c: S.besselI, sig: "I_{\\nu}(z)", doc: "Modified Bessel I_ν(z)" });
def("BesselK", { ...B2, c: S.besselK, sig: "K_{\\nu}(z)", doc: "Modified Bessel K_ν(z)" });
def("HankelH1", { ...B2, c: S.hankel1, sig: "\\operatorname{hankel1}(\\nu,z)", doc: "Hankel H⁽¹⁾_ν(z) = J + iY" });
def("HankelH2", { ...B2, c: S.hankel2, sig: "\\operatorname{hankel2}(\\nu,z)", doc: "Hankel H⁽²⁾_ν(z) = J − iY" });
def("SphericalBesselJ", { ...B2, c: S.sphJ, sig: "j_{n}(z)", doc: "Spherical Bessel jₙ(z)" });
def("SphericalBesselY", { ...B2, c: S.sphY, sig: "y_{n}(z)", doc: "Spherical Bessel yₙ(z)" });
def("AiryAi", { c: S.airyAi, cat: "Bessel, Airy, Lambert W", sig: "\\operatorname{Ai}(z)", doc: "Airy Ai" });
def("AiryBi", { c: S.airyBi, cat: "Bessel, Airy, Lambert W", sig: "\\operatorname{Bi}(z)", doc: "Airy Bi" });
def("LambertW", {
  n: [1, 2],
  c: (a, b) => (b ? S.lambertW(a, b) : S.lambertW([0, 0], a)),
  cat: "Bessel, Airy, Lambert W",
  sig: "W(z)",
  doc: "Lambert W (product log); W_{k}(z) or W(k, z) for branch k",
});

// ---- elliptic and modular
const EL = { cat: "Elliptic & modular" };
def("EllipticK", { ...EL, c: S.ellipticK, sig: "\\operatorname{ellipk}(m)", doc: "Complete elliptic integral K(m), m = k²" });
def("EllipticE", { ...EL, n: [1, 2], c: (a, b) => (b ? S.ellipticEinc(a, b) : S.ellipticE(a)), sig: "\\operatorname{ellipe}(m)", doc: "Complete E(m); ellipe(φ, m) is incomplete" });
def("EllipticF", { ...EL, n: [2, 2], c: S.ellipticF, sig: "\\operatorname{ellipf}(\\phi,m)", doc: "Incomplete elliptic integral F(φ | m)" });
def("JacobiSN", { ...EL, n: [2, 2], c: (u, m) => S.jacobi(u, m)[0], sig: "\\operatorname{sn}(u,m)", doc: "Jacobi sn (0 ≤ m ≤ 1, complex u)" });
def("JacobiCN", { ...EL, n: [2, 2], c: (u, m) => S.jacobi(u, m)[1], sig: "\\operatorname{cn}(u,m)", doc: "Jacobi cn" });
def("JacobiDN", { ...EL, n: [2, 2], c: (u, m) => S.jacobi(u, m)[2], sig: "\\operatorname{dn}(u,m)", doc: "Jacobi dn" });
def("JacobiTheta", {
  ...EL,
  n: [3, 3],
  c: (n, z, q) => (Cx.isInt(n) && n[0] >= 1 && n[0] <= 4 ? S.theta(n[0], z, q) : Cx.NAN),
  sig: "\\operatorname{jtheta}(n,z,q)",
  doc: "Jacobi theta ϑₙ(z, q), n = 1..4 (also \\vartheta_n(z,q))",
});
def("DedekindEta", { ...EL, c: S.dedekindEta, sig: "\\operatorname{dedekindeta}(\\tau)", doc: "Dedekind η(τ), Im τ > 0" });
def("KleinJ", { ...EL, c: S.kleinJ, sig: "\\operatorname{kleinj}(\\tau)", doc: "Klein j-invariant, Im τ > 0 (j(i) = 1728)" });

// ---- hypergeometric
const HY = { cat: "Hypergeometric" };
def("Hyp0F1", { ...HY, n: [2, 2], c: S.hyp0f1, sig: "\\operatorname{hyp0f1}(b,z)", doc: "₀F₁(; b; z)" });
def("Hyp1F1", { ...HY, n: [3, 3], c: S.hyp1f1, sig: "\\operatorname{hyp1f1}(a,b,z)", doc: "Kummer ₁F₁(a; b; z)" });
def("Hyp2F1", { ...HY, n: [4, 4], c: S.hyp2f1, sig: "\\operatorname{hyp2f1}(a,b,c,z)", doc: "Gauss ₂F₁(a, b; c; z)" });

// ---- orthogonal polynomials
const PO = { cat: "Orthogonal polynomials" };
def("LegendreP", { ...PO, n: [2, 3], c: (n, a, b) => (b ? S.assocLegendre(n, a, b) : S.legendreP(n, a)), sig: "P_{n}(x)", doc: "Legendre Pₙ(x); legendre(l, m, x) is the associated P_l^m" });
def("SphericalHarmonicY", { ...PO, n: [4, 4], c: S.sphericalY, sig: "\\operatorname{ylm}(l,m,\\theta,\\phi)", doc: "Spherical harmonic Y_l^m(θ, φ)" });
def("HermiteH", { ...PO, n: [2, 2], c: S.hermiteH, sig: "H_{n}(x)", doc: "Hermite Hₙ(x) (physicists')" });
def("LaguerreL", { ...PO, n: [2, 3], c: (n, a, b) => (b ? S.laguerreL(n, a, b) : S.laguerreL(n, [0, 0], a)), sig: "L_{n}(x)", doc: "Laguerre Lₙ(x); laguerre(n, α, x) is generalised" });
def("ChebyshevT", { ...PO, n: [2, 2], c: S.chebyshevT, sig: "T_{n}(x)", doc: "Chebyshev Tₙ(x)" });
def("ChebyshevU", { ...PO, n: [2, 2], c: S.chebyshevU, sig: "U_{n}(x)", doc: "Chebyshev Uₙ(x)" });
def("GegenbauerC", { ...PO, n: [3, 3], c: S.gegenbauerC, sig: "\\operatorname{gegenbauer}(n,\\lambda,x)", doc: "Gegenbauer Cₙ^(λ)(x)" });

// ---- number theory (integers)
const NT = { cat: "Number theory" };
def("GCD", { ...NT, n: [2, 2], real: S.gcd, sig: "\\gcd(a,b)", doc: "Greatest common divisor" });
def("LCM", { ...NT, n: [2, 2], real: S.lcm, sig: "\\operatorname{lcm}(a,b)", doc: "Least common multiple" });
def("IsPrime", { ...NT, real: S.isPrime, sig: "\\operatorname{isprime}(n)", doc: "1 if n is prime, else 0" });
def("Prime", { ...NT, real: S.nthPrime, sig: "\\operatorname{prime}(n)", doc: "The n-th prime" });
def("PrimePi", { ...NT, real: S.primePi, sig: "\\operatorname{primepi}(x)", doc: "Prime-counting function π(x)" });
def("Totient", { ...NT, real: S.totient, sig: "\\operatorname{totient}(n)", doc: "Euler's φ(n)" });
def("DivisorSigma", { ...NT, n: [1, 2], real: (a, b) => (b === undefined ? S.divisorSigma(1, a) : S.divisorSigma(a, b)), sig: "\\operatorname{sigma}(k,n)", doc: "Divisor sum σₖ(n) (σ(n) = σ₁(n))" });
def("Mobius", { ...NT, real: S.mobius, sig: "\\operatorname{mobius}(n)", doc: "Möbius μ(n)" });
def("Partitions", { ...NT, real: S.partitions, sig: "\\operatorname{partitions}(n)", doc: "Number of partitions p(n)" });
def("Fibonacci", { ...NT, c: S.fibonacci, sig: "\\operatorname{fib}(n)", doc: "Fibonacci Fₙ (any complex n, via Binet)" });
def("Lucas", { ...NT, c: S.lucas, sig: "\\operatorname{lucas}(n)", doc: "Lucas numbers Lₙ" });
def("Catalan", { ...NT, c: S.catalan, sig: "\\operatorname{catalan}(n)", doc: "Catalan numbers" });

// ---------------------------------------------------------------- spelling
// Lower-cased spelling -> canonical name, optionally depending on the argument count.
const ALIAS = {
  re: "Real", real: "Real", im: "Imaginary", imag: "Imaginary", imaginary: "Imaginary",
  arg: "Argument", argument: "Argument", phase: "Argument", angle: "Argument",
  conj: "Conjugate", conjugate: "Conjugate", norm: "Norm", cis: "Cis", part: "Part", comp: "Part",
  sinc: "Sinc", logistic: "Logistic", sigmoid: "Logistic", expit: "Logistic", gd: "Gudermannian", gudermannian: "Gudermannian",
  frac: "Frac", fpart: "Frac", trunc: "Trunc", step: "Heaviside", heaviside: "Heaviside", clamp: "Clamp", agm: "Agm",
  gamma: (n) => (n === 2 ? "GammaLower" : "Gamma"),
  gammalower: "GammaLower", lowergamma: "GammaLower", gammainc: "GammaLower", gammaupper: "Gamma", uppergamma: "Gamma",
  gammap: "GammaP", gammaq: "GammaQ", gammaregularized: "GammaQ",
  lgamma: "LogGamma", loggamma: "LogGamma", lngamma: "LogGamma", gammaln: "LogGamma",
  digamma: "Digamma", psi: (n) => (n === 2 ? "Polygamma" : "Digamma"), polygamma: "Polygamma",
  beta: (n) => (n === 2 ? "Beta" : "DirichletBeta"), dirichletbeta: "DirichletBeta",
  betainc: "BetaRegularized", betareg: "BetaRegularized", betaregularized: "BetaRegularized",
  binomial: "Binomial", choose: "Binomial", ncr: "Binomial", npr: "FallingFactorial",
  pochhammer: "Pochhammer", rising: "Pochhammer", risingfactorial: "Pochhammer", falling: "FallingFactorial", fallingfactorial: "FallingFactorial",
  harmonic: "Harmonic", harmonicnumber: "Harmonic",
  zeta: "Zeta", hurwitz: "Zeta", hurwitzzeta: "Zeta", riemannzeta: "Zeta",
  eta: "DirichletEta", dirichleteta: "DirichletEta", xi: "RiemannXi", riemannxi: "RiemannXi",
  siegelz: "SiegelZ", riemannsiegelz: "SiegelZ", siegeltheta: "SiegelTheta", riemannsiegeltheta: "SiegelTheta",
  polylog: "PolyLog", li: (n) => (n === 2 ? "PolyLog" : "LogIntegral"), logintegral: "LogIntegral",
  bernoulli: "Bernoulli", bernoullib: "Bernoulli",
  erf: "Erf", erfc: "Erfc", erfi: "Erfi", ei: "Ei", expintegralei: "Ei", e1: "E1", e_1: "E1", expint: "E1",
  si: "Si", sinint: "Si", sinintegral: "Si", ci: "Ci", cosint: "Ci", cosintegral: "Ci", shi: "Shi", chi: "Chi",
  fresnels: "FresnelS", fresnelc: "FresnelC",
  besselj: "BesselJ", bessely: "BesselY", besseli: "BesselI", besselk: "BesselK",
  hankel1: "HankelH1", hankelh1: "HankelH1", hankel2: "HankelH2", hankelh2: "HankelH2",
  sphericalbesselj: "SphericalBesselJ", sphericalbessely: "SphericalBesselY",
  ai: "AiryAi", airyai: "AiryAi", bi: "AiryBi", airybi: "AiryBi",
  lambertw: "LambertW", productlog: "LambertW",
  ellipk: "EllipticK", elliptick: "EllipticK", ellipe: "EllipticE", elliptice: "EllipticE", ellipf: "EllipticF", ellipticf: "EllipticF",
  sn: "JacobiSN", cn: "JacobiCN", dn: "JacobiDN", jacobisn: "JacobiSN", jacobicn: "JacobiCN", jacobidn: "JacobiDN",
  jtheta: "JacobiTheta", jacobitheta: "JacobiTheta", dedekindeta: "DedekindEta", kleinj: "KleinJ", jinvariant: "KleinJ",
  hyp0f1: "Hyp0F1", hyp1f1: "Hyp1F1", kummer: "Hyp1F1", hyp2f1: "Hyp2F1", hypergeometric: "Hyp2F1",
  legendre: "LegendreP", legendrep: "LegendreP", ylm: "SphericalHarmonicY", sphericalharmonic: "SphericalHarmonicY", sphericalharmonicy: "SphericalHarmonicY",
  hermite: "HermiteH", hermiteh: "HermiteH", laguerre: "LaguerreL", laguerrel: "LaguerreL",
  chebyshevt: "ChebyshevT", chebyshevu: "ChebyshevU", gegenbauer: "GegenbauerC", gegenbauerc: "GegenbauerC",
  gcd: "GCD", lcm: "LCM", isprime: "IsPrime", prime: "Prime", nthprime: "Prime", primepi: "PrimePi",
  totient: "Totient", eulerphi: "Totient", divisorsigma: "DivisorSigma",
  mobius: "Mobius", moebius: "Mobius", partitions: "Partitions", partition: "Partitions",
  fib: "Fibonacci", fibonacci: "Fibonacci", lucas: "Lucas", catalan: "Catalan",
};

// Subscripted heads: J_0(x) -> BesselJ(0, x), W_{-1}(x) -> LambertW(-1, x), ...
export const SUBSCRIPT = {
  J: "BesselJ", Y: "BesselY", I: "BesselI", K: "BesselK", j: "SphericalBesselJ", y: "SphericalBesselY",
  W: "LambertW", P: "LegendreP", H: "HermiteH", L: "LaguerreL", T: "ChebyshevT", U: "ChebyshevU",
  thetaSymbol: "JacobiTheta", vartheta: "JacobiTheta", B: "Bernoulli", psi: "Polygamma", Li: "PolyLog",
};

// heads that the Compute Engine already produces with the right meaning
const NATIVE = new Set(Object.keys(FUNCS));

export function resolveFunction(head, nargs) {
  if (typeof head !== "string") return null;
  if (NATIVE.has(head)) return head;
  if (head === "Choose") return "Binomial";
  if (head === "W") return "LambertW"; // single letters are matched exactly (w is a coordinate)
  if (head.length < 2) return null;
  const a = ALIAS[head.toLowerCase()];
  if (!a) return null;
  return typeof a === "function" ? a(nargs) : a;
}

export const FUNCTION_NAMES = NATIVE;

// ---------------------------------------------------------------- real mode
const realTol = (v) => Math.abs(v[1]) <= 1e-9 * Math.max(1, Math.abs(v[0]));

// name -> (...numbers) -> number
export const REAL_FUNCS = {};
for (const [name, f] of Object.entries(FUNCS)) {
  if (f.real) REAL_FUNCS[name] = f.real;
  else if (f.realFast) REAL_FUNCS[name] = f.realFast;
  else {
    const c = f.c;
    REAL_FUNCS[name] = (...xs) => {
      for (const x of xs) if (Number.isNaN(x)) return NaN;
      const v = c(...xs.map((x) => [x, 0]));
      return realTol(v) ? v[0] : NaN;
    };
  }
}

// ---------------------------------------------------------------- hypercomplex modes
// name -> (...values) -> value, for one algebra
export function hyperFuncs(H) {
  const out = {};
  for (const [name, f] of Object.entries(FUNCS)) {
    if (name === "Real") out[name] = H.re;
    else if (name === "Imaginary") out[name] = H.im;
    else if (name === "Argument") out[name] = H.arg;
    else if (name === "Conjugate") out[name] = H.conj;
    else if (name === "Norm") out[name] = H.abs;
    else if (name === "Part") out[name] = H.part;
    else if (name === "Frac") out[name] = H.frac;
    else if (name === "Trunc") out[name] = H.trunc;
    else if (f.real) {
      const g = f.real;
      out[name] = (...vs) => H.r(g(...vs.map(H.strict)));
    } else {
      const c = f.c;
      out[name] = (...vs) => H.liftFn(c, vs);
    }
  }
  return out;
}

// Grouped list for the reference panel.
export function functionCatalog() {
  const groups = new Map();
  for (const f of Object.values(FUNCS)) {
    if (!groups.has(f.cat)) groups.set(f.cat, []);
    groups.get(f.cat).push(f);
  }
  // whole-row fractals (2D): drawn by fractal.js, not callable inside expressions
  groups.set("Fractals (2D rows)", [
    { name: "mandelbrot", sig: "\\operatorname{mandelbrot}(p,N)", doc: "Mandelbrot set z ← z^p + c (p = 2 if left out; N = iterations)" },
    { name: "julia", sig: "\\operatorname{julia}(c,p,N)", doc: "Julia set of z ← z^p + c, e.g. julia(−0.8 + 0.156i); c can be a slider" },
    { name: "burningship", sig: "\\operatorname{burningship}(N)", doc: "Burning Ship fractal" },
    { name: "newton", sig: "\\operatorname{newton}(f)", doc: "Newton fractal of f(z), coloured by the root reached, e.g. newton(z³ − 1)" },
  ]);
  return [...groups];
}

export { P as asPair };
