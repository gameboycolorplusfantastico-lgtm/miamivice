// Menu de debug: spawnar veículos, teleportar, armas, voar, hora do dia, pedestres. Abre com ` (crase), F2 ou o botão 🛠.
import * as THREE from 'three';
import { CONFIG } from './config.js';

const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const PAINTS = [0xd22b2b, 0x1f6fd1, 0xf2c200, 0x2b2b2f, 0xe8e8ea, 0x2aa66a, 0xff7a1a, 0x8e44ad, 0xff6fa8, 0x00bcd4];

export function setupDebug(ctx) {
  const { scene, renderer, player, world, cars, peds, sky, camRig, addCar, input } = ctx;
  const el = document.getElementById('dbg'), btn = document.getElementById('dbgBtn');
  const api = { open: false, update() {} };
  let fps = 60, acc = 0, n = 0;
  const toast = (t) => { const m = document.getElementById('msg'); m.textContent = t; };

  const nearestCar = () => { let b = null, bd = 1e9; for (const c of cars) { const d = c.pivot.position.distanceTo(player.pos); if (d < bd) { bd = d; b = c; } } return b; };
  const currentCar = () => player.car || nearestCar();
  const tp = (p, yaw) => {
    if (!p) { toast('Nenhum ponto válido encontrado'); return; }
    if (player.car) player.exitCar();
    player.pos.set(p.x, p.y + 0.2, p.z); player.vel.set(0, 0, 0); player.vy = 0; player.spawnTime = player.time;
    if (yaw !== undefined) camRig.yaw = yaw;
  };
  const front = (dist) => {
    const f = V3(Math.sin(player.yaw), 0, Math.cos(player.yaw));
    const o = player.pos.clone().addScaledVector(f, dist); o.y = player.pos.y + 3;
    const h = world.raycast(o, V3(0, -1, 0), 10);
    return h ? h.point : player.pos.clone().addScaledVector(f, dist);
  };

  const section = (title) => { const h = document.createElement('h3'); h.textContent = title; el.appendChild(h); const r = document.createElement('div'); r.className = 'row'; el.appendChild(r); return r; };
  const button = (row, label, fn, toggle) => {
    const b = document.createElement('button'); b.textContent = label;
    b.addEventListener('click', () => { const r = fn(); if (toggle) b.classList.toggle('on', !!r); });
    row.appendChild(b); return b;
  };

  el.innerHTML = '<b>🛠 DEBUG</b> <small>(` ou F2 fecha)</small>';

  let r = section('Veículos — Mini Cooper');
  PAINTS.forEach((c) => {
    const b = document.createElement('button'); b.className = 'sw'; b.style.background = '#' + c.toString(16).padStart(6, '0'); b.title = 'Spawnar Mini';
    b.addEventListener('click', () => { const g = front(5.5); addCar(g, player.yaw, c); toast('Mini spawnado à frente'); });
    r.appendChild(b);
  });
  button(r, 'Mini aleatório (rua)', () => { const g = world.findRoadSpot(30, 320, cars.map((c) => c.pivot.position)) || world.findNearbyFlat(15, 100, []); if (g) addCar(g, world.roadYaw(g), PAINTS[Math.floor(Math.random() * PAINTS.length)]); else toast('Sem ponto livre'); });
  button(r, 'Entrar no mais próximo', () => { const c = nearestCar(); if (c && !player.car) player.enterCar(c); });
  button(r, 'Consertar carro', () => { const c = currentCar(); if (c) { c.health = 100; c.dead = false; toast('Carro consertado'); } });
  button(r, 'Desvirar carro', () => { const c = currentCar(); if (c) c.rightSelf(); });
  button(r, 'Remover vazios', () => { for (let i = cars.length - 1; i >= 0; i--) if (!cars[i].occupied) { scene.remove(cars[i].pivot); cars.splice(i, 1); } toast('Carros restantes: ' + cars.length); });

  r = section('Jogador');
  button(r, 'Curar', () => { player.health = 100; });
  button(r, 'Modo Deus', () => (player.god = !player.god), true);
  button(r, 'Munição infinita', () => (player.infAmmo = !player.infAmmo), true);
  button(r, 'Munição cheia', () => { player.inv.forEach((s) => { if (s.def.mag) { s.mag = s.def.mag; s.reserve = s.def.reserve; } }); toast('Munição cheia'); });
  button(r, 'Voar (pular↑ agachar↓)', () => { player.fly = !player.fly; return player.fly; }, true);
  const spd = button(r, 'Velocidade ×1', () => { player.speedMul = player.speedMul >= 4 ? 1 : player.speedMul * 2; spd.textContent = 'Velocidade ×' + player.speedMul; });
  button(r, 'Respawn', () => player.respawn());

  r = section('Armas');
  CONFIG.weapons.forEach((w, i) => button(r, w.name, () => { player._equip(i); }));

  r = section('Teletransporte');
  button(r, 'Spawn', () => tp(world.spawn, world.spawnYaw));
  button(r, 'Rua aleatória', () => tp(world.findRoadSpot(60, 600, []) || world.findNearbyFlat(20, 150, []), Math.random() * 6.28));
  button(r, 'Ao lado do carro', () => { const c = nearestCar(); if (c) tp(c.exitPoint()); });
  button(r, 'Ver o mapa de cima', () => { player.fly = true; player.pos.set(world.spawn.x, world.spawn.y + 160, world.spawn.z); camRig.pitch = -0.9; });

  r = section('Mundo');
  button(r, 'Recriar pedestres', () => peds.respawnAll());
  button(r, 'Matar pedestres', () => peds.killAll());
  button(r, 'Assustar pedestres', () => peds.scare(player.pos, 250));
  const lab = document.createElement('div'); lab.textContent = 'Hora do dia'; el.appendChild(lab);
  const sl = document.createElement('input'); sl.type = 'range'; sl.min = 0; sl.max = 1; sl.step = 0.01; sl.value = 0.42; el.appendChild(sl);
  const applyTime = () => {
    const t = parseFloat(sl.value); const a = Math.PI * (0.04 + 0.92 * t); const e = Math.max(0, Math.sin(a));
    sky.sunDir.set(Math.cos(a) * 0.8, Math.max(0.02, Math.sin(a)), 0.35).normalize();
    sky.sun.intensity = 2.3 * Math.max(0.04, e); sky.hemi.intensity = 0.18 + 0.97 * e;
    renderer.toneMappingExposure = 0.45 + 0.55 * e;
    sky.sky.material.uniforms.dim.value = 0.07 + 0.93 * Math.pow(e, 0.6);
    const day = new THREE.Color(0xe4d6c2), night = new THREE.Color(0x0a1020); const col = night.lerp(day, Math.pow(e, 0.6));
    scene.fog.color.copy(col); scene.background = col.clone();
  };
  sl.addEventListener('input', applyTime);

  r = section('Info');
  const info = document.createElement('div'); info.className = 'info'; el.appendChild(info);

  api.update = (dt) => {
    acc += dt; n++;
    if (acc >= 0.5) {
      fps = n / acc; acc = 0; n = 0;
      if (api.open) {
        const c = player.car; const p = player.pos;
        info.textContent = `FPS ${fps.toFixed(0)}  draw ${renderer.info.render.calls}  tris ${(renderer.info.render.triangles / 1000).toFixed(0)}k\n` +
          `XYZ ${p.x.toFixed(0)}, ${p.y.toFixed(1)}, ${p.z.toFixed(0)}\n` +
          `carros ${cars.length}${c ? '  vel ' + Math.round(Math.abs(c.fwdSpeed) * 3.6) + ' km/h  vida ' + Math.round(c.health) : ''}\n` +
          `spawn: ${world.spawnSource}  ruas: ${world.roadPoints.length}\nágua y=${world.waterY?.toFixed(1)}`;
      }
    }
  };

  const toggle = () => {
    api.open = !api.open; el.style.display = api.open ? 'block' : 'none';
    if (api.open) { if (document.pointerLockElement) document.exitPointerLock(); } else input.lock();
  };
  btn.addEventListener('click', toggle);
  addEventListener('keydown', (e) => { if (e.code === 'Backquote' || e.code === 'F2') { e.preventDefault(); toggle(); } });
  const showBtn = () => { btn.style.display = 'block'; };
  document.getElementById('playBtn').addEventListener('click', showBtn);
  return api;
}
