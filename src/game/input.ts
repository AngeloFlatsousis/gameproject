export class Input {
  keys = new Set<string>();
  private pressed = new Set<string>();
  mouseDX = 0;
  mouseDY = 0;
  wheel = 0;
  private dragging = false;
  enabled = false;
  private off: (() => void)[] = [];

  constructor(private canvas: HTMLCanvasElement, onUnlock: () => void, onKey: (code: string) => void) {
    const on = <K extends keyof WindowEventMap>(t: EventTarget, e: K | string, f: (ev: any) => void, o?: AddEventListenerOptions) => {
      t.addEventListener(e, f as EventListener, o);
      this.off.push(() => t.removeEventListener(e, f as EventListener, o));
    };
    on(window, "keydown", (e: KeyboardEvent) => {
      if (["Space", "Tab", "F3", "ArrowUp", "ArrowDown"].includes(e.code) && this.enabled) e.preventDefault();
      if (!e.repeat) {
        this.pressed.add(e.code);
        onKey(e.code);
      }
      this.keys.add(e.code);
    });
    on(window, "keyup", (e: KeyboardEvent) => this.keys.delete(e.code));
    on(window, "blur", () => this.keys.clear());
    on(canvas, "mousedown", () => {
      this.dragging = true;
      if (this.enabled) this.lock();
    });
    on(window, "mouseup", () => (this.dragging = false));
    on(window, "mousemove", (e: MouseEvent) => {
      if (!this.enabled) return;
      if (document.pointerLockElement === canvas || this.dragging) {
        this.mouseDX += e.movementX;
        this.mouseDY += e.movementY;
      }
    });
    on(canvas, "wheel", (e: WheelEvent) => {
      this.wheel += Math.sign(e.deltaY);
      e.preventDefault();
    }, { passive: false });
    let wasLocked = false;
    on(document, "pointerlockchange", () => {
      const locked = document.pointerLockElement === canvas;
      if (wasLocked && !locked && this.enabled) onUnlock();
      wasLocked = locked;
    });
  }

  lock() {
    if (document.pointerLockElement === this.canvas) return;
    try {
      const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      p?.catch?.(() => {});
    } catch {
      /* sandboxed iframe: drag-to-look still works */
    }
  }
  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
  }
  down(...codes: string[]) {
    return codes.some((c) => this.keys.has(c));
  }
  hit(code: string) {
    return this.pressed.has(code);
  }
  endFrame() {
    this.pressed.clear();
    this.mouseDX = this.mouseDY = this.wheel = 0;
  }
  dispose() {
    this.off.forEach((f) => f());
  }
}
