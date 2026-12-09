import * as THREE from "three";
import { MATERIALS } from "../../chem/materials";
import { meshBits, type MeshBuffers } from "../mesh/mesher";
import { buildTextureArray, TEX } from "./textures";
import { Effects } from "./effects";
import type { MeshSink } from "../world/world";
import { CS } from "../world/constants";

/**
 * Voxel material: Lambert lighting plus textures from a procedural texture
 * array. UVs come from the object-space position, so one texel always
 * covers one bit (1/16 m), whether the face belongs to a whole block, a
 * split block or a held piece. Each vertex carries its texture layer.
 */
export function makeVoxelMaterial(tex: THREE.DataArrayTexture, translucent: boolean): THREE.MeshLambertMaterial {
  const mat = new THREE.MeshLambertMaterial(
    translucent ? { transparent: true, depthWrite: false, side: THREE.DoubleSide } : {},
  );
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTex = { value: tex };
    shader.uniforms.uEmis = { value: emissiveMask() };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float layer;\nflat varying float vLayer;\nvarying vec3 vObjPos;\nvarying vec3 vONrm;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvLayer = layer;\nvObjPos = position;\nvONrm = normal;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform highp sampler2DArray uTex;
uniform sampler2D uEmis;
flat varying float vLayer;
varying vec3 vObjPos;
varying vec3 vONrm;
vec4 voxelTexel;`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  vec3 p = vObjPos - vONrm * 0.001;
  vec2 uv = abs(vONrm.y) > 0.5 ? p.xz : (abs(vONrm.x) > 0.5 ? p.zy : p.xy);
  voxelTexel = textureGrad(uTex, vec3(fract(uv), vLayer), dFdx(uv), dFdy(uv));
  diffuseColor.rgb *= voxelTexel.rgb;
  ${translucent ? "diffuseColor.a *= voxelTexel.a;" : ""}
}`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
totalEmissiveRadiance += voxelTexel.rgb * 0.95 * texelFetch(uEmis, ivec2(int(vLayer + 0.5) / 3, 0), 0).r;`,
      );
  };
  return mat;
}

/** One texel per material: 1 for materials that glow by themselves (lava, molten metals). */
let emisTex: THREE.DataTexture | null = null;
function emissiveMask(): THREE.DataTexture {
  if (emisTex) return emisTex;
  const data = new Uint8Array(MATERIALS.length * 4);
  for (const m of MATERIALS) if (m.emissive) data.fill(255, m.id * 4, m.id * 4 + 4);
  emisTex = new THREE.DataTexture(data, MATERIALS.length, 1);
  emisTex.needsUpdate = true;
  return emisTex;
}

export function makeTextureArray(): THREE.DataArrayTexture {
  const data = buildTextureArray();
  const t = new THREE.DataArrayTexture(data, TEX, TEX, data.length / (TEX * TEX * 4));
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.NearestMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

export function geometryFrom(b: MeshBuffers): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(b.positions, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(b.normals, 3, false));
  g.setAttribute("layer", new THREE.BufferAttribute(b.layers, 1, false));
  g.setIndex(new THREE.BufferAttribute(b.indices, 1));
  return g;
}

interface ChunkObj {
  opaque?: THREE.Mesh;
  translucent?: THREE.Mesh;
}

export class Renderer implements MeshSink {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly tex: THREE.DataArrayTexture;
  private opaqueMat: THREE.MeshLambertMaterial;
  /** First-person view of whatever the player is holding, drawn on top of the world. */
  private viewScene = new THREE.Scene();
  private viewCam: THREE.PerspectiveCamera;
  private viewLight: THREE.HemisphereLight;
  private viewHolder = new THREE.Group();
  private viewKey = "";
  private swing = 0;
  private transMat: THREE.MeshLambertMaterial;
  private chunks = new Map<string, ChunkObj>();
  private sun = new THREE.DirectionalLight(0xffffff, 2.2);
  private hemi = new THREE.HemisphereLight(0xbfd8ff, 0x6b5a45, 1.0);
  private sunDisc: THREE.Mesh;
  private moonDisc: THREE.Mesh;
  private fog: THREE.Fog;
  private fogNear = 50;
  private fogFar = 200;
  readonly highlight: THREE.LineSegments;
  readonly effects = new Effects();
  private crack: THREE.Mesh;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.camera = new THREE.PerspectiveCamera(75, 1, 0.05, 1000);
    this.fog = new THREE.Fog(0x9cc7ef, 50, 200);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0x9cc7ef);

    this.tex = makeTextureArray();
    this.opaqueMat = makeVoxelMaterial(this.tex, false);
    this.transMat = makeVoxelMaterial(this.tex, true);
    this.viewCam = new THREE.PerspectiveCamera(60, 1, 0.01, 10);
    const vl = new THREE.DirectionalLight(0xffffff, 1.6);
    vl.position.set(0.4, 1, 0.6);
    this.viewLight = new THREE.HemisphereLight(0xffffff, 0x777777, 1.2);
    this.viewScene.add(vl, this.viewLight, this.viewHolder);

    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.sunDisc = new THREE.Mesh(new THREE.CircleGeometry(18, 24), new THREE.MeshBasicMaterial({ color: 0xfff3c4, fog: false }));
    this.moonDisc = new THREE.Mesh(new THREE.CircleGeometry(12, 24), new THREE.MeshBasicMaterial({ color: 0xdde4ee, fog: false }));
    this.scene.add(this.sunDisc, this.moonDisc);

    const box = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004));
    this.highlight = new THREE.LineSegments(box, new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 }));
    this.highlight.visible = false;
    this.scene.add(this.highlight);
    this.scene.add(this.effects.group);

    this.crack = new THREE.Mesh(
      new THREE.BoxGeometry(1.01, 1.01, 1.01),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, depthWrite: false }),
    );
    this.crack.visible = false;
    this.scene.add(this.crack);

    this.resize();
    window.addEventListener("resize", () => this.resize());
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewCam.aspect = w / h;
    this.viewCam.updateProjectionMatrix();
    this.effects.setPixelScale(h * this.renderer.getPixelRatio());
  }

  /** Wraps the cursor box around the bit cube that the next action will affect. */
  setHighlight(x: number, y: number, z: number, size: number) {
    this.highlight.visible = true;
    this.highlight.scale.setScalar(size);
    this.highlight.position.set(x + size / 2, y + size / 2, z + size / 2);
  }

  /**
   * Shows what's in the player's hand. `key` changes only when the item
   * does, so the mesh is rebuilt only then. `bits` is a 16³ grid, or null
   * for an empty hand.
   */
  setHeld(key: string, bits: Uint16Array | null, scale: number, offset: [number, number, number]) {
    if (key === this.viewKey) return;
    this.viewKey = key;
    for (const c of [...this.viewHolder.children]) {
      this.viewHolder.remove(c);
      c.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
    }
    if (!bits) {
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.34), new THREE.MeshLambertMaterial({ color: 0xc99a78 }));
      hand.position.set(0, -0.02, 0.05);
      this.viewHolder.add(hand);
      return;
    }
    const m = meshBits(bits);
    for (const [b, mat] of [[m.opaque, this.opaqueMat], [m.translucent, this.transMat]] as const) {
      if (!b.quads) continue;
      const mesh = new THREE.Mesh(geometryFrom(b), mat);
      mesh.scale.setScalar(scale);
      mesh.position.set(offset[0] * scale, offset[1] * scale, offset[2] * scale);
      const pivot = new THREE.Group();
      pivot.rotation.set(0.3, -0.6, 0.15);
      pivot.add(mesh);
      this.viewHolder.add(pivot);
    }
  }

  /** Starts a swing animation (mining or placing). */
  swingHand() {
    this.swing = 1;
  }

  setRenderDistance(chunks: number) {
    const far = chunks * CS;
    this.fogNear = far * 0.45;
    this.fogFar = far * 0.95;
    this.camera.far = far + 64;
    this.camera.updateProjectionMatrix();
  }

  private makeMesh(b: MeshBuffers, mat: THREE.Material): THREE.Mesh | undefined {
    if (b.quads === 0) return undefined;
    const g = geometryFrom(b);
    g.boundingBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(CS, CS, CS));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(CS / 2, CS / 2, CS / 2), CS * 0.8661);
    const m = new THREE.Mesh(g, mat);
    m.matrixAutoUpdate = false;
    return m;
  }

  setChunkMesh(key: string, cx: number, cy: number, cz: number, opaque: MeshBuffers, translucent: MeshBuffers) {
    this.removeChunkMesh(key);
    const obj: ChunkObj = { opaque: this.makeMesh(opaque, this.opaqueMat), translucent: this.makeMesh(translucent, this.transMat) };
    for (const m of [obj.opaque, obj.translucent]) {
      if (!m) continue;
      m.position.set(cx * CS, cy * CS, cz * CS);
      m.updateMatrix();
      this.scene.add(m);
    }
    if (obj.translucent) obj.translucent.renderOrder = 1;
    this.chunks.set(key, obj);
  }

  removeChunkMesh(key: string) {
    const obj = this.chunks.get(key);
    if (!obj) return;
    for (const m of [obj.opaque, obj.translucent]) {
      if (!m) continue;
      this.scene.remove(m);
      m.geometry.dispose();
    }
    this.chunks.delete(key);
  }

  clearChunks() {
    for (const k of [...this.chunks.keys()]) this.removeChunkMesh(k);
  }

  /** Darkens the cube being worked on as progress goes from 0 to 1. */
  showBreakProgress(x: number, y: number, z: number, size: number, progress: number) {
    this.crack.visible = progress > 0;
    this.crack.scale.setScalar(size);
    this.crack.position.set(x + size / 2, y + size / 2, z + size / 2);
    (this.crack.material as THREE.MeshBasicMaterial).opacity = Math.min(0.6, progress * 0.6);
  }

  /**
   * Day/night cycle. `t` runs from 0 to 1: 0.25 is noon, 0.75 is midnight.
   * The sky colour follows the sun's height, with a reddish tint near the
   * horizon (from Rayleigh scattering along the longer light path).
   */
  setTimeOfDay(t: number, underwater: boolean) {
    const ang = t * Math.PI * 2;
    const sunDir = new THREE.Vector3(Math.cos(ang) * 0.3, Math.sin(ang), Math.cos(ang)).normalize();
    const elev = sunDir.y;
    const day = THREE.MathUtils.smoothstep(elev, -0.15, 0.25);
    const dusk = Math.max(0, 1 - Math.abs(elev) / 0.25) * (elev > -0.2 ? 1 : 0);

    const dayCol = new THREE.Color(0x8fc3f0);
    const nightCol = new THREE.Color(0x070b16);
    const duskCol = new THREE.Color(0xe08a5a);
    const sky = nightCol.clone().lerp(dayCol, day).lerp(duskCol, dusk * 0.55);
    if (underwater) sky.set(0x12406e);
    (this.scene.background as THREE.Color).copy(sky);
    this.fog.color.copy(sky);
    this.fog.near = underwater ? 1 : this.fogNear;
    this.fog.far = underwater ? 24 : this.fogFar;

    this.sun.intensity = 2.4 * day;
    this.sun.color.setRGB(1, 0.85 + 0.15 * (1 - dusk), 0.7 + 0.3 * (1 - dusk));
    this.hemi.intensity = 0.25 + 0.9 * day;

    const cam = this.camera.position;
    this.sun.position.copy(cam).addScaledVector(sunDir, 100);
    this.sun.target.position.copy(cam);
    const dist = this.camera.far * 0.85;
    this.sunDisc.scale.setScalar(dist / 400);
    this.moonDisc.scale.setScalar(dist / 400);
    this.sunDisc.position.copy(cam).addScaledVector(sunDir, dist);
    this.sunDisc.lookAt(cam);
    this.moonDisc.position.copy(cam).addScaledVector(sunDir, -dist);
    this.moonDisc.lookAt(cam);
  }

  render(dt = 0.016, walkPhase = 0) {
    this.renderer.autoClear = true;
    this.renderer.render(this.scene, this.camera);
    // The held item goes on top, with its own depth buffer so it never clips into walls.
    this.swing = Math.max(0, this.swing - dt * 4);
    const s = Math.sin(this.swing * Math.PI);
    const bob = Math.sin(walkPhase) * 0.012;
    this.viewHolder.position.set(0.32, -0.3 + bob - s * 0.08, -0.55 + s * 0.12);
    this.viewHolder.rotation.set(-s * 0.9, 0, 0);
    this.viewLight.intensity = 0.3 + this.hemi.intensity;
    this.renderer.autoClear = false;
    this.renderer.clearDepth();
    this.renderer.render(this.viewScene, this.viewCam);
  }

  get info() {
    return this.renderer.info.render;
  }
}
