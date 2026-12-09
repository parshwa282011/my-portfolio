/** Keyboard and mouse state, using pointer lock for mouse look. */
export class Input {
  keys = new Set<string>();
  /** Codes of keys pressed since the last frame. */
  pressed = new Set<string>();
  mouseDown = [false, false, false];
  mousePressed = [false, false, false];
  dx = 0;
  dy = 0;
  wheel = 0;
  locked = false;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener("keydown", (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (!e.repeat) this.pressed.add(e.code);
      this.keys.add(e.code);
      if (this.locked && (e.code === "Space" || e.code.startsWith("Arrow") || e.code === "F3" || e.code === "Tab")) e.preventDefault();
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.code));
    window.addEventListener("blur", () => {
      this.keys.clear();
      this.mouseDown = [false, false, false];
    });
    canvas.addEventListener("mousedown", (e) => {
      if (!this.locked) return;
      this.mouseDown[e.button] = true;
      this.mousePressed[e.button] = true;
      e.preventDefault();
    });
    window.addEventListener("mouseup", (e) => (this.mouseDown[e.button] = false));
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("mousemove", (e) => {
      if (!this.locked) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    window.addEventListener("wheel", (e) => {
      if (this.locked) this.wheel += Math.sign(e.deltaY);
    }, { passive: true });
    document.addEventListener("pointerlockchange", () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) this.mouseDown = [false, false, false];
    });
  }

  lock() {
    this.canvas.requestPointerLock()?.catch?.(() => {});
  }

  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }

  endFrame() {
    this.pressed.clear();
    this.mousePressed = [false, false, false];
    this.dx = this.dy = this.wheel = 0;
  }
}
