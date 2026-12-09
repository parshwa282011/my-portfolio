import * as THREE from "three";
import type { MeshBuffers } from "../mesh/mesher";
import type { MeshSink } from "../world/world";
import { CS } from "../world/constants";

/**
 * Adds cheap procedural "texture" to flat-coloured voxel faces. Each voxel
 * gets its own brightness, and an 8×8 grid of texels on each face gets a
 * finer variation, all hashed from world position. This means no texture
 * atlas is needed, and greedy-merged quads still look like separate blocks.
 */
function patchVoxelShader(mat: THREE.Material) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPos;\nvarying vec3 vONrm;")
      .replace(
        "#include <worldpos_vertex>",
        "#include <worldpos_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvONrm = normal;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vWPos;
varying vec3 vONrm;
float vhash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
{
  vec3 inside = vWPos - vONrm * 0.01;
  vec3 cell = floor(inside);
  vec3 texel = floor(inside * 8.0);
  float v = 0.92 + 0.08 * vhash(cell) + 0.10 * (vhash(texel) - 0.5);
  diffuseColor.rgb *= v;
}`,
      );
  };
}

interface ChunkObj {
  opaque?: THREE.Mesh;
  translucent?: THREE.Mesh;
}

export class Renderer implements MeshSink {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private opaqueMat: THREE.MeshLambertMaterial;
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
  private crack: THREE.Mesh;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    this.camera = new THREE.PerspectiveCamera(75, 1, 0.05, 1000);
    this.fog = new THREE.Fog(0x9cc7ef, 50, 200);
    this.scene.fog = this.fog;
    this.scene.background = new THREE.Color(0x9cc7ef);

    this.opaqueMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    patchVoxelShader(this.opaqueMat);
    this.transMat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    patchVoxelShader(this.transMat);

    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.sunDisc = new THREE.Mesh(new THREE.CircleGeometry(18, 24), new THREE.MeshBasicMaterial({ color: 0xfff3c4, fog: false }));
    this.moonDisc = new THREE.Mesh(new THREE.CircleGeometry(12, 24), new THREE.MeshBasicMaterial({ color: 0xdde4ee, fog: false }));
    this.scene.add(this.sunDisc, this.moonDisc);

    const box = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004, 1.004, 1.004));
    this.highlight = new THREE.LineSegments(box, new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 }));
    this.highlight.visible = false;
    this.scene.add(this.highlight);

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
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(b.positions, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(b.normals, 3, false));
    g.setAttribute("color", new THREE.BufferAttribute(b.colors, 4, true));
    g.setIndex(new THREE.BufferAttribute(b.indices, 1));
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

  showBreakProgress(x: number, y: number, z: number, progress: number) {
    this.crack.visible = progress > 0;
    this.crack.position.set(x + 0.5, y + 0.5, z + 0.5);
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

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  get info() {
    return this.renderer.info.render;
  }
}
