import * as THREE from "three";

/**
 * Approximate colour of a black body at temperature T in kelvin (Tanner
 * Helland's fit to Planck's law). Hot objects start to glow dull red at
 * about 525 °C (the Draper point), then turn orange, yellow and white.
 */
export function blackbody(T: number): THREE.Color {
  const t = Math.max(1000, T) / 100;
  let r: number, g: number, b: number;
  if (t <= 66) {
    r = 255;
    g = 99.47 * Math.log(t) - 161.12;
    b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  } else {
    r = 329.7 * Math.pow(t - 60, -0.1332);
    g = 288.12 * Math.pow(t - 60, -0.0755);
    b = 255;
  }
  const c = (v: number) => Math.max(0, Math.min(255, v)) / 255;
  // Below 1000 K the fit doesn't hold; just make it redder.
  const cool = T < 1000 ? Math.max(0, (T - 798) / 202) : 1;
  return new THREE.Color(c(r), c(g) * (0.35 + 0.65 * cool), c(b) * cool);
}

/** A random point just outside a unit cube's surface, weighted towards the top. */
function surfacePoint(): [number, number, number] {
  const f = Math.floor(Math.random() * 8);
  const u = 0.1 + Math.random() * 0.8, v = 0.1 + Math.random() * 0.8;
  if (f < 3) return [u, 1.02, v];
  if (f === 3) return [-0.05, v, u];
  if (f === 4) return [1.05, v, u];
  if (f === 5) return [u, v, -0.05];
  if (f === 6) return [u, v, 1.05];
  return [u, 0.9, v];
}

interface Particle {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  life: number; max: number;
  size: number; grow: number;
  r: number; g: number; b: number; a: number;
  kind: 0 | 1 | 2; // flame, smoke, steam
}

const MAX = 3000;

function makeSprite(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 32;
  const ctx = c.getContext("2d")!;
  const grd = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.4, "rgba(255,255,255,0.6)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

class ParticleLayer {
  readonly points: THREE.Points;
  readonly list: Particle[] = [];
  private pos = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 4);
  private size = new Float32Array(MAX);

  constructor(additive: boolean, tex: THREE.Texture) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("size", new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      uniforms: { tex: { value: tex }, scale: { value: 600 } },
      vertexShader: `attribute float size; attribute vec4 color; varying vec4 vC;
        uniform float scale;
        void main() { vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D tex; varying vec4 vC;
        void main() { vec4 t = texture2D(tex, gl_PointCoord); gl_FragColor = vec4(vC.rgb, vC.a * t.a); if (gl_FragColor.a < 0.01) discard; }`,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
  }

  spawn(p: Particle) {
    if (this.list.length < MAX) this.list.push(p);
  }

  update(dt: number) {
    let n = 0;
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i];
      p.life += dt;
      if (p.life >= p.max) continue;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.size += p.grow * dt;
      const t = p.life / p.max;
      this.list[n++] = p;
      const j = n - 1;
      this.pos[j * 3] = p.x; this.pos[j * 3 + 1] = p.y; this.pos[j * 3 + 2] = p.z;
      if (p.kind === 0) {
        // A flame cools as it rises: white-yellow, then orange, then dim red.
        this.col[j * 4] = 1; this.col[j * 4 + 1] = 0.5 - 0.35 * t; this.col[j * 4 + 2] = 0.08 - 0.08 * t;
        this.col[j * 4 + 3] = (1 - t) * p.a;
      } else {
        this.col[j * 4] = p.r; this.col[j * 4 + 1] = p.g; this.col[j * 4 + 2] = p.b;
        this.col[j * 4 + 3] = Math.sin(Math.PI * t) * p.a;
      }
      this.size[j] = p.size;
    }
    this.list.length = n;
    const g = this.points.geometry;
    g.setDrawRange(0, n);
    for (const a of ["position", "color", "size"]) (g.getAttribute(a) as THREE.BufferAttribute).needsUpdate = true;
  }
}

/**
 * Visual effects driven by the simulation: a glow over hot blocks coloured
 * by their black-body temperature, flames and smoke over burning blocks,
 * and steam over boiling water.
 */
export class Effects {
  readonly group = new THREE.Group();
  private glow: THREE.InstancedMesh;
  private add: ParticleLayer;
  private blend: ParticleLayer;
  private m = new THREE.Matrix4();

  constructor() {
    const tex = makeSprite();
    this.glow = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1.02, 1.02, 1.02),
      new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.85 }),
      2000,
    );
    this.glow.count = 0;
    this.glow.frustumCulled = false;
    this.add = new ParticleLayer(true, tex);
    this.blend = new ParticleLayer(false, tex);
    this.group.add(this.glow, this.blend.points, this.add.points);
  }

  /** `hot` holds [x, y, z, T, burning, liquidLevel]; `boiling` holds block positions. */
  update(dt: number, hot: [number, number, number, number, boolean, number][], boiling: [number, number, number][]) {
    let n = 0;
    for (const [x, y, z, T, burning, level] of hot) {
      if (T >= 798 && n < 2000) {
        const k = Math.min(1, (T - 798) / 900);
        this.m.makeScale(1, level, 1).setPosition(x + 0.5, y + level / 2, z + 0.5);
        this.glow.setMatrixAt(n, this.m);
        this.glow.setColorAt(n, blackbody(T).multiplyScalar(burning ? 0.05 + 0.1 * k : 0.25 + 0.6 * k));
        n++;
      }
      if (burning) {
        const rate = 26 * dt;
        for (let i = 0; i < rate || Math.random() < rate - i; i++) {
          // Flames come off every face; the ones inside neighbouring blocks are hidden by them.
          const [fx, fy, fz] = surfacePoint();
          this.add.spawn({
            x: x + fx, y: y + fy, z: z + fz,
            vx: (Math.random() - 0.5) * 0.3, vy: 1.2 + Math.random() * 1.2, vz: (Math.random() - 0.5) * 0.3,
            life: 0, max: 0.5 + Math.random() * 0.5, size: 0.45 + Math.random() * 0.35, grow: -0.4,
            r: 1, g: 0.7, b: 0.2, a: 0.6, kind: 0,
          });
        }
        if (Math.random() < 6 * dt) {
          const g = 0.18 + Math.random() * 0.12;
          this.blend.spawn({
            x: x + 0.5 + (Math.random() - 0.5) * 0.6, y: y + 1.6, z: z + 0.5 + (Math.random() - 0.5) * 0.6,
            vx: (Math.random() - 0.5) * 0.4, vy: 0.9 + Math.random() * 0.5, vz: (Math.random() - 0.5) * 0.4,
            life: 0, max: 3 + Math.random() * 2, size: 0.8, grow: 0.7, r: g, g, b: g, a: 0.55, kind: 1,
          });
        }
      }
    }
    for (const [x, y, z] of boiling) {
      if (Math.random() < 8 * dt)
        this.blend.spawn({
          x: x + Math.random(), y: y + 1, z: z + Math.random(),
          vx: (Math.random() - 0.5) * 0.3, vy: 0.8 + Math.random() * 0.6, vz: (Math.random() - 0.5) * 0.3,
          life: 0, max: 1.5 + Math.random(), size: 0.5, grow: 0.8, r: 0.95, g: 0.97, b: 1, a: 0.35, kind: 2,
        });
    }
    this.glow.count = n;
    this.glow.instanceMatrix.needsUpdate = true;
    if (this.glow.instanceColor) this.glow.instanceColor.needsUpdate = true;
    this.add.update(dt);
    this.blend.update(dt);
  }

  setPixelScale(h: number) {
    for (const l of [this.add, this.blend]) (l.points.material as THREE.ShaderMaterial).uniforms.scale.value = h / 1.2;
  }
}
