import { LIQUID } from "../chem/materials";
import { sweepAxis, type AABB, type SolidQuery } from "../engine/physics/collide";
import type { Input } from "./input";

/** Physical constants. Gravity is Earth's real value. */
export const GRAVITY = 9.81;
const WALK = 4.3; // m/s, a brisk walk
const SPRINT = 6.5;
const JUMP_V = 5.2; // m/s, about a 1.4 m jump
const FLY = 11;
const FLY_FAST = 30;
const EYE = 1.62;

/** Material at a bit position (16 per metre); -1 if not loaded. */
export type BitGetter = (bx: number, by: number, bz: number) => number;

/** Highest ledge you can walk up without jumping: 9 bits ≈ 56 cm, about two stair steps. */
const STEP = 9 / 16;

export class Player {
  box: AABB = { x: 0.5, y: 80, z: 0.5, hw: 0.3, h: 1.8 };
  vel = [0, 0, 0];
  yaw = 0;
  pitch = 0;
  flying = false;
  onGround = false;
  inWater = false;
  headInWater = false;
  sensitivity = 0.0022;
  /** Speed of the last hard landing in m/s, read and cleared by the game for fall damage. */
  landingSpeed = 0;
  /** 1 = unloaded; less than 1 when carrying a heavy load. */
  speedFactor = 1;
  private lastSpace = -1;

  get eye(): [number, number, number] {
    return [this.box.x, this.box.y + EYE, this.box.z];
  }

  get look(): [number, number, number] {
    const cp = Math.cos(this.pitch);
    return [-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp];
  }

  update(dt: number, input: Input, bit: BitGetter, query: SolidQuery, canFly: boolean, now: number) {
    this.yaw -= input.dx * this.sensitivity;
    this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - input.dy * this.sensitivity));

    // Double-tap space to toggle flight (creative only).
    if (input.pressed.has("Space")) {
      if (canFly && now - this.lastSpace < 0.3) {
        this.flying = !this.flying;
        this.vel[1] = 0;
      }
      this.lastSpace = now;
    }
    if (!canFly) this.flying = false;

    const k = input.keys;
    let fx = 0, fz = 0;
    if (k.has("KeyW")) fz -= 1;
    if (k.has("KeyS")) fz += 1;
    if (k.has("KeyA")) fx -= 1;
    if (k.has("KeyD")) fx += 1;
    const fl = Math.hypot(fx, fz) || 1;
    fx /= fl; fz /= fl;
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    const wx = fx * cos + fz * sin;
    const wz = -fx * sin + fz * cos;
    const sprint = k.has("ControlLeft") || k.has("ShiftRight");

    const b16 = (v: number) => Math.floor(v * 16);
    const feet = bit(b16(this.box.x), b16(this.box.y + 0.3), b16(this.box.z));
    const head = bit(b16(this.box.x), b16(this.box.y + EYE), b16(this.box.z));
    this.inWater = feet > 0 && LIQUID[feet] === 1;
    this.headInWater = head > 0 && LIQUID[head] === 1;

    if (this.flying) {
      const sp = sprint ? FLY_FAST : FLY;
      const tv = [wx * sp, (k.has("Space") ? 1 : 0) * sp - (k.has("ShiftLeft") ? 1 : 0) * sp, wz * sp];
      const a = Math.min(1, dt * 10);
      for (let i = 0; i < 3; i++) this.vel[i] += (tv[i] - this.vel[i]) * a;
    } else if (this.inWater) {
      // Buoyancy almost cancels the body's weight (human density ≈ 985 kg/m³), and drag is strong.
      const sp = 2.2;
      const a = Math.min(1, dt * 4);
      this.vel[0] += (wx * sp - this.vel[0]) * a;
      this.vel[2] += (wz * sp - this.vel[2]) * a;
      this.vel[1] -= GRAVITY * 0.15 * dt;
      if (k.has("Space")) this.vel[1] += 12 * dt;
      if (k.has("ShiftLeft")) this.vel[1] -= 8 * dt;
      this.vel[1] *= Math.max(0, 1 - 2.5 * dt);
    } else {
      const sp = (sprint ? SPRINT : WALK) * this.speedFactor;
      const a = Math.min(1, dt * (this.onGround ? 14 : 2));
      this.vel[0] += (wx * sp - this.vel[0]) * a;
      this.vel[2] += (wz * sp - this.vel[2]) * a;
      this.vel[1] -= GRAVITY * dt;
      // Quadratic air drag gives a terminal velocity of about 55 m/s.
      this.vel[1] -= Math.sign(this.vel[1]) * 0.0032 * this.vel[1] * this.vel[1] * dt;
      if (this.onGround && k.has("Space")) this.vel[1] = JUMP_V * Math.sqrt(this.speedFactor);
    }

    const steps = Math.max(1, Math.ceil((Math.hypot(this.vel[0], this.vel[1], this.vel[2]) * dt) / 0.4));
    const h = dt / steps;
    const wasOnGround = this.onGround;
    this.onGround = false;
    for (let s = 0; s < steps; s++) {
      const vy = this.vel[1];
      const dy = vy * h;
      const my = sweepAxis(this.box, 1, dy, query);
      if (my !== dy) {
        if (dy < 0) {
          this.onGround = true;
          if (!this.flying && !this.inWater && -vy > this.landingSpeed) this.landingSpeed = -vy;
        }
        this.vel[1] = 0;
      }
      for (const ax of [0, 2] as const) {
        const d = this.vel[ax] * h;
        if (d === 0) continue;
        const m = sweepAxis(this.box, ax, d, query);
        if (m === d) continue;
        // Blocked: try stepping up a low ledge (stairs, carved steps, a pebble).
        if ((wasOnGround || this.onGround) && !this.flying && this.tryStep(ax, d - m, query)) continue;
        // Climb out onto a ledge when swimming against it.
        if (this.inWater) this.vel[1] = Math.max(this.vel[1], 3.5);
        this.vel[ax] = 0;
      }
    }
    if (this.flying && this.onGround && !k.has("Space")) this.flying = false;
  }

  private tryStep(axis: 0 | 2, remaining: number, query: SolidQuery): boolean {
    const save = { ...this.box };
    const up = sweepAxis(this.box, 1, STEP, query);
    const moved = sweepAxis(this.box, axis, remaining, query);
    sweepAxis(this.box, 1, -up, query);
    if (Math.abs(moved) > Math.abs(remaining) * 0.5 && this.box.y > save.y + 1e-3) return true;
    Object.assign(this.box, save);
    return false;
  }
}
