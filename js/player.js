import * as THREE from 'three';
import { createTommy, Animator, holdWeapon, solveArmIK } from './character.js';
import { CONFIG } from './config.js';
import { angDiff } from './support.js';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const P = CONFIG.player;

export class Player {
  constructor(scene, world, assets, sound, fx, peds) {
    this.scene = scene; this.world = world; this.sound = sound; this.fx = fx; this.peds = peds;
    const t = createTommy(assets);
    this.root = t.root; this.bones = t.bones; scene.add(this.root);
    this.anim = new Animator(this.root, assets);
    this.pos = this.root.position; this.vel = V3(); this.vy = 0;
    this.yaw = 0; this.grounded = false;
    this.health = P.health; this.state = 'foot'; this.car = null;
    this.time = 0; this.deadT = 0;

    this.inv = CONFIG.weapons.map((w) => ({ def: w, mag: w.mag || 0, reserve: w.reserve || 0 }));
    this.holders = {};
    for (const w of CONFIG.weapons) if (w.model) { const h = holdWeapon(this.bones, assets.weapons[w.id], w.id); h.visible = false; this.holders[w.id] = h; }
    this.cur = 2; // Colt .45
    this.crouch = false; this.rollT = 0; this.landT = 0; this.air = false; this.jumpT = 0;
    this.nextFire = 0; this.reloadT = 0; this.lastShot = -9; this.lockUp = 0; this.meleeT = 0; this.meleeHit = false; this.punchSide = 0;
    this.aiming = false; this.kick = 0; this.hitFlash = 0;
    this.god = false; this.fly = false; this.speedMul = 1; this.infAmmo = false;
    this.swimming = false; this.ikW = 0; this.armedPose = false;
    this._equip(this.cur);
    this.anim.base('Idle_Loop', 0);
  }

  get def() { return this.inv[this.cur].def; }
  get slot() { return this.inv[this.cur]; }

  _equip(i) {
    this.cur = i; for (const h of Object.values(this.holders)) h.visible = false;
    const d = this.def; if (this.holders[d.id] && this.state === 'foot') this.holders[d.id].visible = true;
    this.reloadT = 0; this.meleeT = 0; this.anim.overlay(null);
  }

  respawn() {
    const s = this.world.spawn; this.pos.set(s.x, s.y + 0.1, s.z); this.vel.set(0, 0, 0); this.vy = 0;
    this.health = P.health; this.state = 'foot'; this.car = null; this.deadT = 0; this.root.rotation.set(0, 0, 0); this.spawnTime = this.time;
    this.scene.add(this.root); this.anim.base('Idle_Loop', 0.1); this.anim.overlay(null);
    this._equip(this.cur);
  }

  damage(n) {
    if (this.god || this.state === 'dead' || this.time - (this.spawnTime ?? -9) < 3) return; this.health -= n; this.hitFlash = 0.25;
    if (this.health <= 0) this.die();
  }
  die() {
    if (this.car) this.exitCar(true);
    this.state = 'dead'; this.deadT = 0; this.health = 0;
    for (const h of Object.values(this.holders)) h.visible = false;
    this.anim.base('Death01', 0.1, { full: true, once: true });
  }

  enterCar(v) {
    this.car = v; v.occupied = true; this.state = 'drive';
    for (const h of Object.values(this.holders)) h.visible = false;
    const s = CONFIG.driverSeat;
    v.pivot.add(this.root); this.root.position.set(s.x, s.y, s.z); this.root.rotation.set(0, s.yaw, 0);
    this.anim.base('Driving_Loop', 0.2, { full: true });
    this.vel.set(0, 0, 0); this.vy = 0;
  }
  exitCar(silent) {
    const v = this.car; if (!v) return;
    const p = v.exitPoint(); this.scene.add(this.root);
    this.root.position.copy(p); this.root.rotation.set(0, Math.atan2(v.forward.x, v.forward.z), 0);
    this.yaw = this.root.rotation.y; v.occupied = false; this.car = null; this.state = 'foot';
    this.vel.set(0, 0, 0); this.vy = 0; this.anim.base('Idle_Loop', 0.15); this._equip(this.cur);
  }

  nearestCar(cars) {
    let best = null, bd = 3.8;
    for (const c of cars) { if (c.occupied || c.dead) continue; const d = c.pivot.position.distanceTo(this.pos); if (d < bd) { bd = d; best = c; } }
    return best;
  }

  /** Atualiza um frame. cam: CameraRig. cars: Vehicle[]. */
  update(dt, inp, cam, cars, hud) {
    this.time += dt; this.hitFlash = Math.max(0, this.hitFlash - dt);
    if (this.state === 'dead') {
      this.deadT += dt; this.anim.update(dt);
      if (this.deadT > 5.5) { this.respawn(); }
      return;
    }
    // trocar de arma
    const sp = inp.slotPressed();
    if (this.state === 'foot') {
      if (sp && sp - 1 < this.inv.length) this._equip(sp - 1);
      if (inp.pressed('next')) this._equip((this.cur + 1) % this.inv.length);
      if (inp.pressed('prev')) this._equip((this.cur + this.inv.length - 1) % this.inv.length);
    }
    // entrar / sair do carro
    if (inp.pressed('use')) {
      if (this.state === 'drive') this.exitCar();
      else if (this.state === 'foot') { const c = this.nearestCar(cars); if (c) this.enterCar(c); }
    }
    if (this.state === 'drive') { this.anim.update(dt); this.aiming = false; return; }

    if (this.fly) { this._fly(dt, inp, cam); this.anim.update(dt); return; }
    this._foot(dt, inp, cam);
    this.anim.update(dt);
  }

  _foot(dt, inp, cam) {
    const def = this.def, melee = !!def.melee;
    const world = this.world;
    // ---------- direção desejada (relativa à câmera)
    const fwd = V3(Math.sin(cam.yaw), 0, Math.cos(cam.yaw)), right = V3(-Math.cos(cam.yaw), 0, Math.sin(cam.yaw));
    const mag = Math.min(1, Math.hypot(inp.moveX, inp.moveY));
    const wish = V3().addScaledVector(fwd, inp.moveY).addScaledVector(right, inp.moveX);
    if (wish.lengthSq() > 1) wish.normalize();

    this.aiming = !melee && inp.aim;
    const firingRecent = this.time - this.lastShot < 1.4;
    const armedPose = !melee && (this.aiming || firingRecent); this.armedPose = armedPose;
    if (inp.crouch && !this.crouchHeld) this.crouch = !this.crouch; this.crouchHeld = inp.crouch;
    if (this.swimming) this.crouch = false;

    let speed = P.jog; let clip = 'Jog_Fwd_Loop';
    if (this.crouch) { speed = P.crouch; clip = 'Crouch_Fwd_Loop'; }
    else if (this.aiming) { speed = P.aimMove; clip = 'Walk_Loop'; }
    else if (inp.sprint && mag > 0.5) { speed = P.sprint; clip = 'Sprint_Loop'; }
    else if (mag < 0.5) { speed = P.walk; clip = 'Walk_Loop'; }
    if (this.reloadT > 0) speed *= 0.6;
    speed *= this.speedMul;
    const moving = mag > 0.08;

    // ---------- rolar
    if (inp.pressed('roll') && this.grounded && this.rollT <= 0 && !this.swimming) {
      this.rollT = Math.max(0.6, this.anim.duration('Roll')); this.rollDir = wish.lengthSq() > 0.01 ? wish.clone().normalize() : V3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      this.yaw = Math.atan2(this.rollDir.x, this.rollDir.z); this.anim.base('Roll', 0.08, { full: true, once: true }); this.crouch = false;
    }
    let target = V3();
    if (this.rollT > 0) { this.rollT -= dt; target.copy(this.rollDir).multiplyScalar(5.2); if (this.rollT <= 0) { this.anim.lowName = ''; } }
    else if (this.landT > 0) { this.landT -= dt; }
    else if (moving) target.copy(wish).multiplyScalar(speed * (this.swimming ? 0.55 : 1));
    const accel = this.grounded || this.swimming ? 14 : 2.5;
    this.vel.x += (target.x - this.vel.x) * Math.min(1, accel * dt);
    this.vel.z += (target.z - this.vel.z) * Math.min(1, accel * dt);

    // ---------- orientação do corpo
    if (this.rollT <= 0) {
      let want = this.yaw;
      if (armedPose || (this.meleeT > 0 && this.meleeT > 0)) want = cam.yaw;
      else if (moving) want = Math.atan2(wish.x, wish.z);
      this.yaw += angDiff(this.yaw, want) * Math.min(1, dt * (armedPose ? 16 : 11));
    }

    // ---------- pulo
    if (inp.pressed('jump') && this.grounded && !this.crouch && this.rollT <= 0 && !this.swimming) {
      this.vy = P.jump; this.grounded = false; this.air = true; this.jumpT = 0;
      this.anim.base('Jump_Start', 0.08, { full: true, once: true });
    }

    // ---------- movimento + colisão
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    world.pushOut(this.pos, P.radius, [0.35, 0.95, 1.55]);
    // empurra pedestres/ carros? (carros: raios de parede já cobrem a carroceria do carro mas não o contrário)
    this.vy = Math.max(-35, this.vy - P.gravity * dt);
    const preY = this.pos.y; this.pos.y += this.vy * dt;
    const gh = world.groundAt(this.pos.x, this.pos.z, preY + 0.9, 0.9 + 0.5 + Math.max(0, -this.vy * dt));
    let groundY = gh ? gh.point.y : -1e9;
    // água
    let swim = false;
    if (world.waterY != null && world.waterBox && preY < world.waterY + 1.0 && this.pos.x > world.waterBox.min.x && this.pos.x < world.waterBox.max.x && this.pos.z > world.waterBox.min.z && this.pos.z < world.waterBox.max.z) {
      const floatY = world.waterY - 1.15;
      if (groundY < floatY - 0.05) { groundY = floatY; swim = true; }
    }
    const wasAir = !this.grounded;
    if (this.vy <= 0 && this.pos.y <= groundY + 0.03) {
      if (wasAir && this.vy < -13 && !swim) this.damage((-this.vy - 13) * 6);
      if (wasAir && this.vy < -4 && !swim && this.rollT <= 0) { this.landT = 0.28; this.anim.base('Jump_Land', 0.05, { full: true, once: true }); this.vel.multiplyScalar(0.3); }
      this.pos.y = groundY; this.vy = 0; this.grounded = true; this.air = false;
    } else if (this.grounded && this.vy <= 0 && this.pos.y - groundY < 0.4 && groundY > -1e8) {
      this.pos.y = groundY; this.vy = 0;
    } else this.grounded = false;
    this.swimming = swim && this.grounded;
    if (this.pos.y < world.spawn.y - 250) { this.respawn(); return; }
    this.root.rotation.y = this.yaw;

    // ---------- combate
    const now = this.time;
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) this._finishReload(); }
    if (this.meleeT > 0) {
      this.meleeT -= dt;
      if (!this.meleeHit && this.meleeT < this.meleeLen * 0.55) {
        this.meleeHit = true;
        const o = V3(this.pos.x, this.pos.y, this.pos.z); const f = V3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
        const hit = this.peds.melee(o, f, def.range, def.dmg);
        if (hit) { this.sound.punch(); this.fx.sparks(V3(hit.pos.x, hit.pos.y + 1.3, hit.pos.z), 8, null, true); hud.hitmarker(); }
      }
    }
    const canAct = this.rollT <= 0 && this.landT <= 0 && !this.swimming;
    if (melee) {
      if (canAct && inp.fire && now >= this.nextFire && this.meleeT <= 0) this._melee(def);
    } else if (canAct) {
      const wants = def.auto ? inp.fire : inp.pressed('fire');
      if (inp.pressed('reload') || (wants && this.slot.mag <= 0)) this._startReload();
      if (wants && this.reloadT <= 0 && now >= this.nextFire) { if (this.slot.mag > 0) this._shoot(def, cam, hud); else { this.sound.click(); this.nextFire = now + 0.3; } }
    }

    // ---------- seleção de animação
    if (this.rollT > 0 || this.landT > 0 || this.air && this.jumpT >= 0 && !this.grounded) {
      if (!this.grounded && this.rollT <= 0 && this.landT <= 0) {
        this.jumpT += dt;
        if (this.anim.lowName.startsWith('Jump_Start') === false && this.anim.lowName !== 'Jump_Loop#f' && this.jumpT > 0.05) this.anim.base('Jump_Loop', 0.15, { full: true });
        else if (this.anim.lowName === 'Jump_Start#f' && this.jumpT > 0.35) this.anim.base('Jump_Loop', 0.15, { full: true });
      }
      return;
    }
    if (this.swimming) { this.anim.base(moving ? 'Swim_Fwd_Loop' : 'Swim_Idle_Loop', 0.2, { full: true }); this.anim.overlay(null); return; }
    const idleName = this.crouch ? 'Crouch_Idle_Loop' : 'Idle_Loop';
    this.anim.base(moving ? clip : idleName, 0.2);

    // sobreposição do corpo superior
    if (now < this.lockUp) return;
    if (melee) { if (this.meleeT <= 0) this.anim.overlay(null); return; }
    if (this.reloadT > 0) return;
    if (armedPose) {
      const p = cam.pitch; const name = p > 0.22 ? 'Pistol_Aim_Up' : p < -0.22 ? 'Pistol_Aim_Down' : 'Pistol_Aim_Neutral';
      this.anim.overlay(name, 0.12);
    } else this.anim.overlay(null);
  }

  /** Modo voar (debug): sem gravidade nem colisão. Pular = subir, agachar = descer. */
  _fly(dt, inp, cam) {
    const f = cam.forwardDir(); const right = V3(-Math.cos(cam.yaw), 0, Math.sin(cam.yaw));
    const v = V3().addScaledVector(f, inp.moveY).addScaledVector(right, inp.moveX);
    v.y += (inp.jump ? 1 : 0) - (inp.crouch ? 1 : 0);
    const sp = (inp.sprint ? 45 : 14) * this.speedMul;
    this.pos.addScaledVector(v, sp * dt); this.vel.set(0, 0, 0); this.vy = 0; this.grounded = false; this.air = false;
    if (Math.hypot(inp.moveX, inp.moveY) > 0.1) this.yaw = Math.atan2(f.x, f.z);
    this.root.rotation.y = this.yaw; this.anim.base('Idle_Loop', 0.2); this.anim.overlay(null);
  }

  /** Chamar DEPOIS da animação: mão esquerda segura a arma de duas mãos (espingarda, AK, Uzi). */
  applyIK(dt) {
    const h = this.holders[this.def.id];
    const want = (this.state === 'foot' && h && h.userData.two && h.userData.fore && this.armedPose && this.reloadT <= 0 && this.rollT <= 0 && this.grounded) ? 1 : 0;
    this.ikW += (want - this.ikW) * Math.min(1, dt * 10);
    if (this.ikW < 0.03 || !h) return;
    const b = this.bones; if (!b.upperarm_l || !b.lowerarm_l || !b.hand_l) return;
    const target = h.userData.fore.getWorldPosition(new THREE.Vector3());
    solveArmIK(b.upperarm_l, b.lowerarm_l, b.hand_l, target, this.ikW);
  }

  _melee(def) {
    const now = this.time;
    let clip;
    if (def.id === 'fists') { clip = this.punchSide++ % 2 ? 'Punch_Cross' : 'Punch_Jab'; }
    else clip = this.anim.has('Melee_Hook') ? 'Melee_Hook' : 'Sword_Attack';
    const len = Math.min(0.9, this.anim.duration(clip));
    this.meleeLen = len; this.meleeT = len; this.meleeHit = false; this.nextFire = now + 1 / def.rate;
    this.anim.overlay(clip, 0.06, true); this.lockUp = now + len;
    this.sound.swing();
  }

  _startReload() {
    const s = this.slot, d = this.def;
    if (d.melee || this.reloadT > 0 || s.mag >= d.mag || s.reserve <= 0) return;
    this.reloadT = d.reload; this.anim.overlay('Pistol_Reload', 0.1, true); this.lockUp = this.time + Math.min(d.reload, this.anim.duration('Pistol_Reload'));
    this.sound.reload();
  }
  _finishReload() {
    const s = this.slot, d = this.def; const take = Math.min(d.mag - s.mag, s.reserve); s.mag += take; s.reserve -= take;
  }

  _shoot(def, cam, hud) {
    const now = this.time, s = this.slot;
    if (!this.infAmmo) s.mag--; this.nextFire = now + 1 / def.rate; this.lastShot = now;
    this.anim.overlay('Pistol_Shoot', 0.03, true); this.lockUp = now + 0.12;
    this.sound.gun(def.snd);
    const holder = this.holders[def.id];
    const muzzle = V3(); if (holder) holder.userData.muzzle.getWorldPosition(muzzle); else muzzle.copy(this.pos).add(V3(0, 1.4, 0));
    this.fx.muzzle(muzzle, def.id === 'shotgun' ? 1.6 : 1);
    // alvo = onde a mira da câmera aponta
    const camDir = cam.forwardDir(); const camPos = cam.cam.position.clone();
    const tgtHit = this.world.raycast(camPos.clone().addScaledVector(camDir, cam.dist * 0.9), camDir, 250);
    const aimPoint = tgtHit ? tgtHit.point : camPos.clone().addScaledVector(camDir, 250);
    for (let i = 0; i < def.pellets; i++) {
      const dir = aimPoint.clone().sub(muzzle).normalize();
      dir.x += (Math.random() - 0.5) * def.spread * 2; dir.y += (Math.random() - 0.5) * def.spread * 2; dir.z += (Math.random() - 0.5) * def.spread * 2; dir.normalize();
      const wh = this.world.raycast(muzzle, dir, 250); const wd = wh ? wh.distance : 250;
      const ph = this.peds.rayHit(muzzle, dir, wd);
      let end;
      if (ph && ph.dist < wd) {
        end = muzzle.clone().addScaledVector(dir, ph.dist);
        const killed = this.peds.damage(ph.ped, def.dmg * (ph.head ? 3 : 1), this.pos);
        this.fx.sparks(end, 6, dir.clone().negate(), true); hud.hitmarker(killed);
        this.sound.bullet(); if (killed) hud.kill();
      } else if (wh) { end = wh.point; this.fx.sparks(end, 4, wh.normal); }
      else end = muzzle.clone().addScaledVector(dir, 120);
      if (i < 3) this.fx.tracer(muzzle, end);
    }
    this.peds.scare(this.pos, 30);
    cam.pitch = Math.min(1, cam.pitch + (def.id === 'shotgun' ? 0.035 : def.id === 'pistol' ? 0.012 : 0.006));
  }
}
