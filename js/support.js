import * as THREE from 'three';
import { createPed, Animator } from './character.js';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };

/** Rastros de bala, faíscas, sangue e clarão de cano. */
export class Effects {
  constructor(scene) {
    this.scene = scene; this.items = [];
    this.tracerMat = new THREE.LineBasicMaterial({ color: 0xffe9a8, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false });
    this.sparkGeo = new THREE.SphereGeometry(0.03, 6, 4);
    this.sparkMat = new THREE.MeshBasicMaterial({ color: 0xffd27a });
    this.bloodMat = new THREE.MeshBasicMaterial({ color: 0xa00014 });
    this.flash = new THREE.Sprite(new THREE.SpriteMaterial({ color: 0xffd9a0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
    this.flash.scale.setScalar(0.5); this.flash.visible = false; scene.add(this.flash); this.flashT = 0;
    this.light = new THREE.PointLight(0xffc880, 0, 12); scene.add(this.light);
  }
  muzzle(pos, big = 1) { this.flash.position.copy(pos); this.flash.scale.setScalar(0.35 * big + Math.random() * 0.15); this.flash.visible = true; this.flashT = 0.04; this.light.position.copy(pos); this.light.intensity = 25 * big; }
  tracer(a, b) {
    const g = new THREE.BufferGeometry().setFromPoints([a, b]);
    const l = new THREE.Line(g, this.tracerMat); l.frustumCulled = false; this.scene.add(l);
    this.items.push({ obj: l, t: 0.06, kind: 'tracer' });
  }
  sparks(p, n, normal, blood = false) {
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(this.sparkGeo, blood ? this.bloodMat : this.sparkMat); m.position.copy(p);
      const v = V3(Math.random() - 0.5, Math.random() * 0.7, Math.random() - 0.5).multiplyScalar(blood ? 2.2 : 3.5);
      if (normal) v.addScaledVector(normal, 2.2);
      this.scene.add(m); this.items.push({ obj: m, t: blood ? 0.5 : 0.28, v, kind: 'spark' });
    }
  }
  update(dt) {
    if (this.flashT > 0) { this.flashT -= dt; if (this.flashT <= 0) { this.flash.visible = false; this.light.intensity = 0; } }
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i]; it.t -= dt;
      if (it.kind === 'spark') { it.v.y -= 9 * dt; it.obj.position.addScaledVector(it.v, dt); }
      if (it.t <= 0) { this.scene.remove(it.obj); if (it.kind === 'tracer') it.obj.geometry.dispose(); this.items.splice(i, 1); }
    }
  }
}

/** Câmera em terceira pessoa: a pé, mirando e dirigindo. Colide com o cenário. */
export class CameraRig {
  constructor(camera, world) {
    this.cam = camera; this.world = world;
    this.yaw = 0; this.pitch = -0.12; this.dist = 3.6; this.shoulder = 0.35; this.fov = 62;
    this.lastLook = 0; this.shake = 0; this.t = 0;
    camera.rotation.order = 'YXZ';
  }
  look(inp, dt) {
    if (Math.abs(inp.lookX) + Math.abs(inp.lookY) > 1e-4) this.lastLook = this.t;
    this.yaw -= inp.lookX; this.pitch = clamp(this.pitch - inp.lookY, -1.05, 0.6);
  }
  forwardDir() { const cp = Math.cos(this.pitch); return V3(Math.sin(this.yaw) * cp, Math.sin(this.pitch), Math.cos(this.yaw) * cp); }
  update(dt, mode, target, car) {
    this.t += dt;
    let dist, shoulder, fov, height;
    if (mode === 'car') {
      const sp = car.speed;
      const f = car.forward; const moving = sp > 3 ? car.vel.clone().setY(0).normalize() : f.clone().setY(0).normalize();
      const heading = Math.atan2(moving.x, moving.z);
      if (this.t - this.lastLook > 1.3) {
        this.yaw += angDiff(this.yaw, heading) * Math.min(1, dt * 2.4);
        this.pitch += (-0.2 - this.pitch) * Math.min(1, dt * 1.5);
      }
      dist = 6.2 + sp * 0.035; shoulder = 0; fov = 62 + Math.min(24, sp * 0.45); height = 1.4;
    } else if (mode === 'aim') { dist = 1.85; shoulder = 0.62; fov = 46; height = 1.6; }
    else { dist = 3.6; shoulder = 0.35; fov = 62; height = 1.6; }
    const k = Math.min(1, dt * 9);
    this.dist += (dist - this.dist) * k; this.shoulder += (shoulder - this.shoulder) * k; this.fov += (fov - this.fov) * k;
    if (this.cam.fov !== this.fov) { this.cam.fov = this.fov; this.cam.updateProjectionMatrix(); }

    const pivot = target.clone(); pivot.y += height;
    const fwd = this.forwardDir(); const right = V3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    const want = pivot.clone().addScaledVector(fwd, -this.dist).addScaledVector(right, this.shoulder);
    // colisão: 5 raios do pivô até a câmera (centro + 4 deslocados), pega o mais curto
    const to = want.clone().sub(pivot); const L = to.length(); to.normalize();
    const up = V3(0, 1, 0); let frac = 1;
    for (const [rx, ry] of [[0, 0], [0.22, 0], [-0.22, 0], [0, 0.22], [0, -0.22]]) {
      const end = want.clone().addScaledVector(right, rx).addScaledVector(up, ry);
      const d = end.clone().sub(pivot); const Ld = d.length(); d.normalize();
      const h = this.world.raycast(pivot, d, Ld);
      if (h) frac = Math.min(frac, Math.max(0.08, (h.distance - 0.2) / Ld));
    }
    const target_use = L * frac;
    if (this.use === undefined) this.use = target_use;
    // aproxima na hora quando bate na parede; afasta suave quando libera
    this.use = target_use < this.use ? target_use : this.use + (target_use - this.use) * Math.min(1, dt * 4);
    this.cam.position.copy(pivot).addScaledVector(to, this.use);
    // não deixa a câmera entrar no chão
    const gd = this.world.raycast(this.cam.position.clone().setY(this.cam.position.y + 1.2), V3(0, -1, 0), 1.6);
    if (gd && this.cam.position.y < gd.point.y + 0.35) this.cam.position.y = gd.point.y + 0.35;
    if (this.shake > 0) { this.cam.position.add(V3((Math.random() - 0.5), (Math.random() - 0.5), (Math.random() - 0.5)).multiplyScalar(this.shake * 0.15)); this.shake = Math.max(0, this.shake - dt * 2.5); }
    this.cam.rotation.set(this.pitch, this.yaw + Math.PI, 0);
  }
}

/** Pedestres andando pela cidade; reagem a tiros, atropelamentos e morrem. */
export class Peds {
  constructor(scene, world, assets, count) {
    this.scene = scene; this.world = world; this.assets = assets; this.list = [];
    const cols = [0xc0392b, 0x2980b9, 0x27ae60, 0xf1c40f, 0x8e44ad, 0xe67e22, 0x16a085, 0xecf0f1, 0x34495e, 0xff7aa8];
    for (let i = 0; i < count; i++) {
      const p = createPed(assets, cols[i % cols.length]);
      p.root.visible = false; scene.add(p.root);
      const anim = new Animator(p.root, assets);
      this.list.push({ root: p.root, anim, pos: V3(), yaw: 0, state: 'idle', t: 0, hp: 40, placed: false, turn: 0, speed: 1.4, deadT: 0 });
    }
  }
  _place(p, center) {
    for (let tries = 0; tries < 14; tries++) {
      const a = Math.random() * Math.PI * 2, r = 18 + Math.random() * 70;
      const x = center.x + Math.cos(a) * r, z = center.z + Math.sin(a) * r;
      const h = this.world.groundAt(x, z, center.y + 25, 60);
      if (h && h.normal.y > 0.92 && Math.abs(h.point.y - center.y) < 14) {
        p.pos.copy(h.point); p.yaw = Math.random() * 6.28; p.state = Math.random() < 0.2 ? 'idle' : 'walk';
        p.hp = 40; p.t = 2 + Math.random() * 5; p.speed = 1.1 + Math.random() * 0.5; p.placed = true; p.root.visible = true;
        p.anim.base(p.state === 'walk' ? 'Walk_Loop' : 'Idle_Loop', 0.1, { full: true });
        return;
      }
    }
    p.placed = false; p.root.visible = false;
  }
  respawnAll() { for (const p of this.list) { p.placed = false; p.root.visible = false; p.state = 'idle'; } }
  killAll() { for (const p of this.list) if (p.placed && p.state !== 'dead') { p.state = 'dead'; p.deadT = 0; p.anim.base('Death01', 0.08, { full: true, once: true }); } }
  scare(pos, radius) {
    for (const p of this.list) if (p.placed && p.state !== 'dead' && p.pos.distanceTo(pos) < radius) { p.state = 'flee'; p.t = 6; p.fleeFrom = pos.clone(); p.anim.base('Jog_Fwd_Loop', 0.15, { full: true }); }
  }
  /** Raio contra pedestres. Devolve o mais próximo { ped, dist, head } ou null. */
  rayHit(origin, dir, maxDist) {
    let best = null;
    for (const p of this.list) {
      if (!p.placed || p.state === 'dead') continue;
      for (const [cy, r, head] of [[1.55, 0.2, true], [1.2, 0.34, false], [0.55, 0.3, false]]) {
        const c = V3(p.pos.x, p.pos.y + cy, p.pos.z); const oc = c.clone().sub(origin);
        const t = oc.dot(dir); if (t < 0 || t > maxDist) continue;
        const d2 = oc.lengthSq() - t * t; if (d2 > r * r) continue;
        const td = t - Math.sqrt(r * r - d2);
        if (!best || td < best.dist) best = { ped: p, dist: Math.max(0, td), head };
      }
    }
    return best;
  }
  melee(origin, forward, range, dmg) {
    let hit = null;
    for (const p of this.list) {
      if (!p.placed || p.state === 'dead') continue;
      const d = V3(p.pos.x - origin.x, 0, p.pos.z - origin.z); const L = d.length();
      if (L < range && (L < 0.6 || d.normalize().dot(forward) > 0.35)) { this.damage(p, dmg, origin); hit = p; }
    }
    return hit;
  }
  damage(p, dmg, from) {
    if (p.state === 'dead') return false;
    p.hp -= dmg;
    if (p.hp <= 0) { p.state = 'dead'; p.deadT = 0; p.anim.base('Death01', 0.08, { full: true, once: true }); return true; }
    p.state = 'flee'; p.t = 7; p.fleeFrom = from.clone(); p.anim.base('Jog_Fwd_Loop', 0.1, { full: true });
    return false;
  }
  update(dt, player, vehicles, kills) {
    const c = player.pos;
    for (const p of this.list) {
      if (!p.placed) { this._place(p, c); continue; }
      const dist = p.pos.distanceTo(c);
      if (dist > 130 && p.state !== 'dead') { this._place(p, c); continue; }
      if (p.state === 'dead') { p.deadT += dt; p.anim.update(dt); if (p.deadT > 12 || dist > 160) this._place(p, c); continue; }
      // atropelamento
      for (const v of vehicles) {
        if (v.speed > 4 && v.pivot.position.distanceTo(p.pos) < 2.4) {
          const rel = p.pos.clone().sub(v.pivot.position); rel.y = 0;
          if (Math.abs(rel.dot(v.forward)) < 2.1 && Math.abs(rel.dot(V3(1, 0, 0).applyQuaternion(v.q))) < 1.1) {
            if (this.damage(p, v.speed * 4, v.pivot.position)) kills(p);
          }
        }
      }
      if (p.state === 'dead') continue;
      p.t -= dt;
      if (p.state === 'flee') {
        const away = p.pos.clone().sub(p.fleeFrom || c); away.y = 0; if (away.lengthSq() < 0.01) away.set(1, 0, 0); p.yaw += angDiff(p.yaw, Math.atan2(away.x, away.z)) * Math.min(1, dt * 6);
        if (p.t <= 0) { p.state = 'walk'; p.anim.base('Walk_Loop', 0.2, { full: true }); }
      } else if (p.t <= 0) {
        if (p.state === 'walk' && Math.random() < 0.3) { p.state = 'idle'; p.anim.base('Idle_Loop', 0.25, { full: true }); }
        else { p.state = 'walk'; p.yaw += (Math.random() - 0.5) * 2.4; p.anim.base('Walk_Loop', 0.25, { full: true }); }
        p.t = 3 + Math.random() * 7;
      }
      if (p.state !== 'idle') {
        const sp = p.state === 'flee' ? 4.4 : p.speed;
        const dir = V3(Math.sin(p.yaw), 0, Math.cos(p.yaw));
        const ahead = this.world.raycast(V3(p.pos.x, p.pos.y + 0.6, p.pos.z), dir, 0.9);
        if (ahead && ahead.normal.y < 0.5) { p.yaw += (Math.random() < 0.5 ? 1 : -1) * (1.2 + Math.random()); }
        else {
          const nx = p.pos.x + dir.x * sp * dt, nz = p.pos.z + dir.z * sp * dt;
          const g = this.world.groundAt(nx, nz, p.pos.y + 0.8, 2.2);
          if (g && g.normal.y > 0.8) { p.pos.set(nx, g.point.y, nz); } else p.yaw += 1.6;
        }
      }
      p.root.position.copy(p.pos); p.root.rotation.y = p.yaw;
      p.anim.update(dt);
      p.root.visible = dist < 150;
    }
  }
}
