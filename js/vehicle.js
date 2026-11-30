import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const G = 9.81;
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// Parâmetros de um hatch compacto esportivo (Mini Cooper S): ~1300 kg, tração dianteira, ~190 cv.
const P = {
  mass: 1300, comY: 0.50, comZ: 0.20,
  inertia: { x: 2000, y: 1950, z: 760 },          // pitch, yaw, roll
  travel: 0.40, sag: 0.12,                       // curso total e compressão estática
  frontShare: 0.60,                              // peso no eixo dianteiro
  zeta: 0.38, mu: 1.12, cornering: 14,
  power: 125000, maxForce: 7600, vmax: 60,
  driveFront: 0.70,                              // 70% dianteira / 30% traseira (arcade-friendly)
  brakeFront: 4300, brakeRear: 2300, handbrake: 6500,
  drag: 0.5 * 1.225 * 0.70 * 2.2, rolling: 0.015,
  arb: 9000,                                     // barra estabilizadora
  restitution: 0.18,
};

export class Vehicle {
  constructor(gltf, world, paint = 0xd22b2b) {
    this.world = world;
    this.health = 100; this.occupied = false; this.onCrash = null;
    this.pivot = new THREE.Group();
    const model = SkeletonUtils.clone(gltf.scene); this.model = model;
    model.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true; o.frustumCulled = false;
      const fix = (m) => { if (/paint|carP/i.test(m.name || '')) { const c = m.clone(); c.color.set(paint); return c; } return m; };
      o.material = Array.isArray(o.material) ? o.material.map(fix) : fix(o.material);
    });
    this.pivot.add(model); this.pivot.updateMatrixWorld(true);

    // Normaliza para o comprimento real (3,86 m) e apoia as rodas em y=0
    let box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const len = Math.max(size.z, size.x);
    model.scale.multiplyScalar(3.86 / len);
    this.pivot.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(model);
    const c = box.getCenter(new THREE.Vector3());
    model.position.set(-c.x, -box.min.y, -c.z);
    this.pivot.updateMatrixWorld(true);
    this.size = box.getSize(new THREE.Vector3());

    // Rodas: acha os nós, cria pivôs de esterço+giro
    const names = [['3DWheel_Front_L', 1, 1], ['3DWheel_Front_R', 1, -1], ['3DWheel_Rear_L', 0, 1], ['3DWheel_Rear_R', 0, -1]];
    this.wheels = [];
    const com = V3(0, P.comY, P.comZ);
    for (const [nm, front, side] of names) {
      const node = model.getObjectByName(nm) || model.getObjectByName(nm.replace(/_/g, ' '));
      let center, r = 0.31;
      if (node) {
        const b = new THREE.Box3().setFromObject(node); center = b.getCenter(new THREE.Vector3()); r = Math.max(0.25, Math.min(0.4, (b.max.y - b.min.y) / 2));
      } else { center = V3(side * 0.72, 0.31, front ? 1.2 : -1.3); }
      const steer = new THREE.Group(), spin = new THREE.Group();
      steer.position.copy(center); steer.add(spin); this.pivot.add(steer);
      if (node) spin.attach(node);
      const rest = center.clone().sub(com);                       // posição do cubo relativa ao CG
      const share = front ? P.frontShare : 1 - P.frontShare;
      const load = P.mass * G * share / 2;
      const k = load / P.sag;
      const cornerM = P.mass * share / 2;
      const crit = 2 * Math.sqrt(k * cornerM);
      this.wheels.push({
        front: !!front, side, r, steer, spin, baseY: center.y, rest,
        origin: rest.clone().add(V3(0, P.travel - P.sag, 0)),    // topo do raio
        k, cb: crit * P.zeta * 0.8, cr: crit * P.zeta * 1.2, cornerM,
        c: P.sag, grounded: false, angle: 0, load,
      });
    }
    this.halfW = this.size.x / 2; this.halfL = this.size.z / 2; this.height = this.size.y;
    const hw = this.halfW - 0.05, fz = this.halfL - P.comZ, rz = -this.halfL - P.comZ;
    this.probes = [
      V3(0, 0.25, fz), V3(0, 0.25, rz), V3(hw, 0.25, 0.2), V3(-hw, 0.25, 0.2),
      V3(hw - 0.05, 0.25, fz - 0.1), V3(-hw + 0.05, 0.25, fz - 0.1), V3(hw - 0.05, 0.25, rz + 0.1), V3(-hw + 0.05, 0.25, rz + 0.1),
    ];
    // Estado do corpo rígido (posição do CG)
    this.pos = V3(); this.q = new THREE.Quaternion(); this.vel = V3(); this.w = V3();
    this.steer = 0; this.acc = 0; this.rpm = 900; this.gear = 1; this.skid = 0; this.speed = 0; this.fwdSpeed = 0;
    this.flipTimer = 0;
    this._F = V3(); this._T = V3();
  }

  place(x, y, z, yaw) {
    this.q.setFromAxisAngle(V3(0, 1, 0), yaw);
    this.pos.set(x, y + P.comY + 0.05, z); this.vel.set(0, 0, 0); this.w.set(0, 0, 0);
    this.sync();
  }

  get forward() { return V3(0, 0, 1).applyQuaternion(this.q); }
  get up() { return V3(0, 1, 0).applyQuaternion(this.q); }

  _invI(v) {
    const t = v.clone().applyQuaternion(this.q.clone().invert());
    t.set(t.x / P.inertia.x, t.y / P.inertia.y, t.z / P.inertia.z);
    return t.applyQuaternion(this.q);
  }
  _applyForce(F, r) { this._F.add(F); this._T.add(V3().crossVectors(r, F)); }

  update(dt, input) {
    this.acc = Math.min(this.acc + dt, 0.05);
    const h = 1 / 120;
    while (this.acc >= h) { this.step(h, input); this.acc -= h; }
    this.sync();
  }

  step(dt, inp) {
    const q = this.q, v = this.vel, w = this.w;
    const fwd = this.forward, up = this.up;
    this.fwdSpeed = v.dot(fwd); const fs = this.fwdSpeed; this.speed = v.length();

    // Esterço dependente da velocidade
    const maxSteer = 0.62 / (1 + (Math.abs(fs) / 19) ** 2);
    const target = (inp.steer || 0) * maxSteer;
    const rate = (Math.abs(target) > Math.abs(this.steer) ? 3.2 : 5.5) * dt;
    this.steer += Math.max(-rate, Math.min(rate, target - this.steer));

    // Intenção do motorista
    const t = inp.throttle || 0, b = inp.brake || 0;
    let drive = 0, brk = 0;
    if (t > 0.02) { if (fs < -1) brk = t; else drive = t; }
    if (b > 0.02) { if (fs > 1) brk = Math.max(brk, b); else drive = -b; }
    let force = 0;
    if (drive > 0) force = drive * Math.min(P.maxForce, P.power / Math.max(fs, 4)) * Math.max(0, 1 - fs / P.vmax);
    else if (drive < 0) force = drive * 4500 * Math.max(0, 1 - Math.abs(fs) / 9);

    this._F.set(0, -P.mass * G, 0); this._T.set(0, 0, 0);
    // Arrasto aerodinâmico
    if (this.speed > 0.01) this._F.addScaledVector(v, -P.drag * this.speed);

    // ---- passada 1: suspensão (compressões)
    const origins = [];
    for (const wl of this.wheels) {
      const o = wl.origin.clone().applyQuaternion(q).add(this.pos);
      const down = up.clone().negate();
      const maxLen = P.travel + wl.r;
      const hit = this.world.raycast(o, down, maxLen);
      wl.hit = null;
      if (hit && hit.normal.y > 0.3) {
        wl.hit = hit; wl.grounded = true; wl.o = o;
        wl.cNew = Math.max(0, Math.min(P.travel, maxLen - hit.distance));
      } else { wl.grounded = false; wl.cNew = Math.max(0, wl.c - dt * 1.5); }
      origins.push(o);
    }
    // barra estabilizadora (por eixo)
    for (const front of [true, false]) {
      const L = this.wheels.find((x) => x.front === front && x.side === 1), R = this.wheels.find((x) => x.front === front && x.side === -1);
      if (L.grounded && R.grounded) { const d = (L.cNew - R.cNew) * P.arb; L.arbF = d; R.arbF = -d; } else { L.arbF = 0; R.arbF = 0; }
    }

    // ---- passada 2: forças
    let skidAmt = 0;
    for (const wl of this.wheels) {
      wl.c = wl.cNew;
      if (!wl.grounded) { wl.angle += (this.fwdSpeed / wl.r) * dt * 0.98; continue; }
      const hit = wl.hit, n = hit.normal;
      const rO = wl.o.clone().sub(this.pos);
      const vO = v.clone().add(V3().crossVectors(w, rO));
      const cdot = vO.dot(up.clone().negate());           // >0 comprimindo
      let Fn = wl.k * wl.c + (cdot > 0 ? wl.cb : wl.cr) * cdot + (wl.arbF || 0);
      if (Fn < 0) Fn = 0;
      const cp = hit.point; const r = cp.clone().sub(this.pos);
      this._applyForce(up.clone().multiplyScalar(Fn), r);

      // Plano do pneu
      const fw = fwd.clone(); if (wl.front) fw.applyAxisAngle(up, this.steer);
      fw.addScaledVector(n, -fw.dot(n)).normalize();
      const sd = V3().crossVectors(n, fw);
      const vP = v.clone().add(V3().crossVectors(w, r));
      const vf = vP.dot(fw), vs = vP.dot(sd);
      const hb = (inp.handbrake && !wl.front);
      const mu = P.mu * (hb ? 0.55 : 1);
      const Fmax = mu * Fn;
      const alpha = Math.atan2(vs, Math.max(Math.abs(vf), 2.0));
      let Fy = -Fn * Math.max(-mu, Math.min(mu, alpha * P.cornering));
      let Fx = 0;
      const share = wl.front ? P.driveFront : 1 - P.driveFront;
      Fx += force * share / 2;
      const lim = Math.abs(vf) * wl.cornerM / dt;          // não inverter a velocidade com freio
      const sgn = Math.sign(vf);
      if (brk > 0) Fx -= sgn * Math.min(brk * (wl.front ? P.brakeFront : P.brakeRear), lim);
      if (hb) Fx -= sgn * Math.min(P.handbrake, lim);
      Fx -= sgn * Math.min(P.rolling * Fn, lim);
      const mag = Math.hypot(Fx, Fy);
      if (mag > Fmax) { const s = Fmax / mag; Fx *= s; Fy *= s; skidAmt = Math.max(skidAmt, 1); }
      else skidAmt = Math.max(skidAmt, Math.min(1, Math.abs(vs) / 6));
      const F = fw.multiplyScalar(Fx).addScaledVector(sd, Fy);
      this._applyForce(F, r);
      wl.angle += (vf / wl.r) * dt;
    }
    this.skid = skidAmt * Math.min(1, this.speed / 8);

    // ---- integração
    v.addScaledVector(this._F, dt / P.mass);
    this.pos.addScaledVector(v, dt);
    w.addScaledVector(this._invI(this._T), dt);
    w.multiplyScalar(1 - 0.35 * dt);
    if (w.length() > 14) w.setLength(14);
    const dq = new THREE.Quaternion(w.x * dt * 0.5, w.y * dt * 0.5, w.z * dt * 0.5, 0).multiply(q);
    q.set(q.x + dq.x, q.y + dq.y, q.z + dq.z, q.w + dq.w).normalize();

    this._walls();
    if (this.pos.y < -400) this.pos.y = -400;

    // Virado?
    if (up.y < 0.25 && this.speed < 2) this.flipTimer += dt; else this.flipTimer = 0;

    // RPM / marcha (áudio)
    const gearMax = [0, 13, 22, 32, 44, 60]; let gear = 1; const as = Math.abs(fs);
    while (gear < 5 && as > gearMax[gear] * 0.92) gear++;
    const lo = gearMax[gear - 1] * 0.7, hi = gearMax[gear];
    const rpmT = 1100 + Math.max(0, Math.min(1, (as - lo) / (hi - lo))) * 5200 + (drive ? 300 : 0);
    this.rpm += (rpmT - this.rpm) * Math.min(1, dt * 7); this.gear = gear; this.throttle = Math.abs(drive);
  }

  _walls() {
    let maxImpact = 0;
    const q = this.q, v = this.vel, w = this.w;
    for (const pr of this.probes) {
      const len = pr.length(); const dirL = pr.clone().normalize();
      const dir = dirL.clone().applyQuaternion(q);
      const hit = this.world.raycast(this.pos, dir, len + 0.02);
      if (!hit || hit.distance >= len) continue;
      const n = hit.normal; const pen = len - hit.distance;
      if (n.y > 0.7 && pen < 0.05) continue;                 // chão leve: deixa a suspensão cuidar
      this.pos.addScaledVector(n, Math.min(pen, 0.35) * 0.85);
      const r = dir.clone().multiplyScalar(hit.distance);
      const vc = v.clone().add(V3().crossVectors(w, r));
      const vn = vc.dot(n);
      if (vn < 0) {
        const rn = V3().crossVectors(r, n);
        const denom = 1 / P.mass + rn.dot(this._invI(rn));
        const j = -(1 + P.restitution) * vn / denom;
        const imp = n.clone().multiplyScalar(j);
        v.addScaledVector(imp, 1 / P.mass);
        w.add(this._invI(V3().crossVectors(r, imp)));
        const vt = vc.clone().addScaledVector(n, -vn); v.addScaledVector(vt, -0.04);
        maxImpact = Math.max(maxImpact, -vn);
      }
    }
    if (maxImpact > 2.5) {
      this.health = Math.max(0, this.health - Math.max(0, maxImpact - 4) * 3.5);
      if (this.onCrash) this.onCrash(maxImpact);
    }
  }

  sync() {
    const off = V3(0, P.comY, P.comZ).applyQuaternion(this.q);
    this.pivot.position.copy(this.pos).sub(off);
    this.pivot.quaternion.copy(this.q);
    for (const wl of this.wheels) {
      wl.steer.position.y = wl.baseY + (wl.c - P.sag);
      wl.steer.rotation.y = wl.front ? this.steer : 0;
      wl.spin.rotation.x = wl.angle;
    }
  }

  /** Desvira o carro no lugar. */
  rightSelf() {
    const f = this.forward; const yaw = Math.atan2(f.x, f.z);
    this.q.setFromAxisAngle(V3(0, 1, 0), yaw); this.pos.y += 1.2; this.vel.set(0, 0, 0); this.w.set(0, 0, 0); this.flipTimer = 0;
  }
  /** Posição de saída (lado esquerdo, depois direito). */
  exitPoint() {
    for (const s of [1, -1]) {
      const p = V3(s * (this.halfW + 0.6), 0, 0).applyQuaternion(this.q).add(this.pivot.position);
      p.y = this.pivot.position.y + 1.0;
      const h = this.world.raycast(p, V3(0, -1, 0), 3);
      const wall = this.world.raycast(this.pivot.position.clone().setY(this.pivot.position.y + 0.8), p.clone().sub(this.pivot.position).setY(0).normalize(), this.halfW + 0.6);
      if (h && !wall) { p.y = h.point.y; return p; }
    }
    return this.pivot.position.clone().add(V3(0, 1.5, 0));
  }
}
