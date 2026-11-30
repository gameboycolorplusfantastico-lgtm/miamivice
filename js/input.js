// Entrada unificada: teclado+mouse (PC), toque (mobile) e Gamepad API (controles / navegadores de console).
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.down = new Set();
    this.mouse = [false, false, false];
    this.mdx = 0; this.mdy = 0; this.wheel = 0;
    this.locked = false;
    this.sens = 1;
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.joy = { x: 0, y: 0 };
    this.tlook = { dx: 0, dy: 0 };
    this.tbtn = new Map();
    this.now = {}; this.prev = {};
    this.s = {};
    this.padName = '';

    addEventListener('keydown', (e) => {
      this.down.add(e.code);
      if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => { this.down.clear(); this.mouse = [false, false, false]; });
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('mousedown', (e) => { if (this.locked) this.mouse[e.button] = true; });
    addEventListener('mouseup', (e) => { this.mouse[e.button] = false; });
    addEventListener('mousemove', (e) => { if (this.locked) { this.mdx += e.movementX; this.mdy += e.movementY; } });
    addEventListener('wheel', (e) => { this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === canvas;
      if (!this.locked) { this.mouse = [false, false, false]; this.onUnlock && this.onUnlock(); }
    });
    if (this.isTouch) { document.body.classList.add('is-touch'); this._initTouch(); }
  }

  lock() { if (!this.isTouch && !this.locked) this.canvas.requestPointerLock && this.canvas.requestPointerLock(); }

  _initTouch() {
    const joy = document.getElementById('joy'), base = document.getElementById('joyBase'), knob = document.getElementById('joyKnob');
    let jid = null, cx = 0, cy = 0;
    const R = 60;
    const upd = (e) => {
      let dx = e.clientX - cx, dy = e.clientY - cy; const l = Math.hypot(dx, dy);
      if (l > R) { dx = dx / l * R; dy = dy / l * R; }
      this.joy.x = dx / R; this.joy.y = -dy / R;
      knob.style.left = (40 + dx) + 'px'; knob.style.top = (40 + dy) + 'px';
    };
    joy.addEventListener('pointerdown', (e) => {
      jid = e.pointerId; joy.setPointerCapture(jid);
      const r = base.getBoundingClientRect(); cx = r.left + r.width / 2; cy = r.top + r.height / 2; upd(e);
    });
    joy.addEventListener('pointermove', (e) => { if (e.pointerId === jid) upd(e); });
    const end = (e) => { if (e.pointerId === jid) { jid = null; this.joy.x = this.joy.y = 0; knob.style.left = '40px'; knob.style.top = '40px'; } };
    joy.addEventListener('pointerup', end); joy.addEventListener('pointercancel', end);

    const look = document.getElementById('lookzone'); let lid = null, lx = 0, ly = 0;
    look.addEventListener('pointerdown', (e) => { lid = e.pointerId; look.setPointerCapture(lid); lx = e.clientX; ly = e.clientY; });
    look.addEventListener('pointermove', (e) => { if (e.pointerId === lid) { this.tlook.dx += e.clientX - lx; this.tlook.dy += e.clientY - ly; lx = e.clientX; ly = e.clientY; } });
    const lend = (e) => { if (e.pointerId === lid) lid = null; };
    look.addEventListener('pointerup', lend); look.addEventListener('pointercancel', lend);

    document.querySelectorAll('[data-act]').forEach((el) => {
      const act = el.dataset.act;
      el.addEventListener('pointerdown', (e) => { e.stopPropagation(); el.setPointerCapture(e.pointerId); this.tbtn.set(act, (this.tbtn.get(act) || 0) + 1); el.classList.add('on'); });
      const up = (e) => { if (!el.hasPointerCapture || el.hasPointerCapture(e.pointerId)) { this.tbtn.set(act, Math.max(0, (this.tbtn.get(act) || 1) - 1)); if (!this.tbtn.get(act)) el.classList.remove('on'); } };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  }

  _pad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected) { this.padName = p.id; return p; }
    return null;
  }

  update(dt) {
    const k = (c) => this.down.has(c);
    const t = (a) => (this.tbtn.get(a) || 0) > 0;
    const p = this._pad();
    const dz = (v) => (Math.abs(v) < 0.16 ? 0 : v);
    let mx = (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0);
    let my = (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0);
    mx += this.joy.x; my += this.joy.y;
    let lx = this.mdx * 0.0022 * this.sens + this.tlook.dx * 0.0034 * this.sens;
    let ly = this.mdy * 0.0022 * this.sens + this.tlook.dy * 0.0034 * this.sens;
    this.mdx = this.mdy = 0; this.tlook.dx = this.tlook.dy = 0;
    let lt = 0, rt = 0, b = (i) => false;
    if (p) {
      mx += dz(p.axes[0] || 0); my += -dz(p.axes[1] || 0);
      lx += dz(p.axes[2] || 0) * dt * 3.0 * this.sens; ly += dz(p.axes[3] || 0) * dt * 2.2 * this.sens;
      lt = p.buttons[6] ? p.buttons[6].value : 0; rt = p.buttons[7] ? p.buttons[7].value : 0;
      b = (i) => !!(p.buttons[i] && p.buttons[i].pressed);
    }
    const lim = (v) => Math.max(-0.28, Math.min(0.28, v)); lx = lim(lx); ly = lim(ly);
    const len = Math.hypot(mx, my); if (len > 1) { mx /= len; my /= len; }
    const slot = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'].findIndex((c) => k(c)) + 1;
    const s = this.s;
    s.moveX = mx; s.moveY = my; s.lookX = lx; s.lookY = ly;
    s.fire = this.mouse[0] || k('KeyJ') || rt > 0.3 || t('fire');
    s.aim = this.mouse[2] || lt > 0.3 || t('aim');
    s.jump = k('Space') || b(0) || t('jump');
    s.sprint = k('ShiftLeft') || k('ShiftRight') || b(10) || t('sprint') || len > 0.92 && this.isTouch;
    s.crouch = k('KeyC') || k('ControlLeft') || b(1);
    s.roll = k('KeyV') || b(8);
    s.use = k('KeyF') || b(3) || t('use');
    s.reload = k('KeyR') || b(2) || t('reload');
    s.next = k('KeyE') || b(5) || t('next') || this.wheel > 0;
    s.prev = k('KeyQ') || b(4) || this.wheel < 0;
    s.slot = slot;
    s.throttle = Math.max(0, my, rt); s.brake = Math.max(0, -my, lt);
    s.steer = -mx; // + = esquerda
    s.handbrake = s.jump;
    this.wheel = 0;
    Object.assign(this, s);   // moveX, moveY, fire, aim, jump, sprint... acessíveis como inp.xxx
    for (const key of ['use', 'reload', 'next', 'prev', 'roll', 'jump', 'fire']) {
      this.now[key] = !!s[key];
    }
    this.now.slot = s.slot;
    return s;
  }
  pressed(key) { return this.now[key] && !this.prev[key]; }
  endFrame() { this.prev = { ...this.now }; this.prev.slot = this.now.slot; }
  slotPressed() { return this.now.slot && this.now.slot !== this.prev.slot ? this.now.slot : 0; }
}
