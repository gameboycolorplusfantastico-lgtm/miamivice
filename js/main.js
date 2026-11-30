import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CONFIG } from './config.js';
import { Input } from './input.js';
import { Sound } from './audio.js';
import { World, createSky } from './world.js';
import { loadCharacterAssets } from './character.js';
import { Vehicle } from './vehicle.js';
import { Player } from './player.js';
import { Effects, CameraRig, Peds } from './support.js';
import { setupDebug } from './debug.js';

const $ = (id) => document.getElementById(id);
const setLoad = (f, t) => { if (t) $('loadTxt').textContent = t; $('loadBar').style.width = Math.round(f * 100) + '%'; };
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

const canvas = $('view');
const input = new Input(canvas);
const sound = new Sound();
let qualityKey = localStorage.getItem('ms_q') || (input.isTouch ? 'low' : 'high');
let Q = CONFIG.quality[qualityKey];

const renderer = new THREE.WebGLRenderer({ canvas, antialias: !input.isTouch, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.08, 1600);
scene.add(camera);

function applyQuality() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, Q.pr));
  renderer.setSize(innerWidth, innerHeight, false);
  renderer.shadowMap.enabled = Q.shadows;
  if (sky) { sky.sun.castShadow = Q.shadows; if (Q.shadows) { sky.sun.shadow.mapSize.set(Q.shadowRes, Q.shadowRes); if (sky.sun.shadow.map) { sky.sun.shadow.map.dispose(); sky.sun.shadow.map = null; } } }
  scene.fog && (scene.fog.far = Q.fogFar);
  scene.traverse((o) => { if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach((m) => (m.needsUpdate = true)); } });
}
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight, false); });

let sky, world, assets, player, camRig, fx, peds, carGltf, dbg; const cars = [];
let kills = 0, running = false;

const hud = {
  _hm: 0,
  hitmarker() { const h = $('hit'); h.classList.add('on'); clearTimeout(this._hm); this._hm = setTimeout(() => h.classList.remove('on'), 120); },
  kill() { kills++; $('msg').textContent = 'Abates: ' + kills; },
  hint(t) { const h = $('hint'); if (t) { h.textContent = t; h.classList.add('on'); } else h.classList.remove('on'); },
};

async function boot() {
  try {
    setLoad(0.02, 'Preparando o mundo…');
    sky = createSky(scene, renderer); applyQuality();
    assets = await loadCharacterAssets((t) => setLoad(0.05, t));
    setLoad(0.08, 'Carregando o Mini Cooper…');
    carGltf = await new Promise((res, rej) => new GLTFLoader().load(CONFIG.paths.car, res, undefined, rej));
    world = new World(scene);
    await world.load((f, t) => setLoad(0.1 + f * 0.88, t));
    fx = new Effects(scene);
    camRig = new CameraRig(camera, world);
    peds = new Peds(scene, world, assets, Q.npcs);
    player = new Player(scene, world, assets, sound, fx, peds);
    player.respawn();

    // carros: o primeiro perto do jogador, os outros espalhados pelas ruas (sempre em pontos de rua válidos)
    const paints = [0xd22b2b, 0x1f6fd1, 0xf2c200, 0x2b2b2f, 0xe8e8ea, 0x2aa66a, 0xff7a1a, 0x8e44ad];
    const taken = [world.spawn];
    const mk = (g, i) => {
      if (!g) return null; taken.push(g);
      return addCar(g, world.roadYaw(g) + (Math.random() < 0.5 ? 0 : Math.PI), paints[i % paints.length]);
    };
    // 1º carro (Mini vermelho) GARANTIDO perto do jogador, alinhado com a rua
    mk(world.findNearbyFlat(5, 12, taken) || world.findRoadSpot(5, 60, taken) || world.findNearbyFlat(5, 40, taken), 0);
    for (let i = 1; i < Q.cars; i++) mk(world.findRoadSpot(20, 260, taken) || world.findNearbyFlat(15, 90, taken), i);
    camRig.yaw = (world.spawnYaw || 0);
    $('msg').textContent = 'Spawn: ' + world.spawnSource + ' · carros: ' + cars.length;
    dbg = setupDebug({ scene, renderer, player, world, cars, peds, sky, camRig, addCar, input, getQ: () => Q });
    $('loading').classList.add('hidden'); $('start').classList.remove('hidden');
  } catch (e) {
    console.error(e);
    $('loadTxt').textContent = 'Erro ao carregar: ' + (e.message || e) + ' — abra o console (F12). Use um servidor local (veja LEIAME.txt).';
  }
}

function addCar(g, yaw, paint) {
  const v = new Vehicle(carGltf, world, paint);
  v.place(g.x, g.y, g.z, yaw); v.onCrash = (imp) => onCrash(v, imp);
  scene.add(v.pivot); cars.push(v); return v;
}

function onCrash(v, imp) {
  sound.impact(imp);
  if (v === player.car) { camRig.shake = Math.min(1.5, imp * 0.12); if (imp > 9) player.damage((imp - 9) * 2.2); }
}

function start() {
  sound.init(); sound.setVolume(parseFloat($('vol').value));
  $('start').classList.add('hidden'); $('hud').classList.remove('hidden'); $('gear').style.display = 'block';
  input.lock(); running = true; last = performance.now();
}
$('playBtn').addEventListener('click', start);
canvas.addEventListener('click', () => { if (running && !(dbg && dbg.open)) input.lock(); });
input.onUnlock = () => { if (running && !input.isTouch && !(dbg && dbg.open)) { running = false; $('start').classList.remove('hidden'); $('playBtn').textContent = 'CONTINUAR'; } };
$('gear').addEventListener('click', () => { const s = $('settings'); s.style.display = s.style.display === 'block' ? 'none' : 'block'; });
$('qual').value = qualityKey;
$('qual').addEventListener('change', (e) => { qualityKey = e.target.value; localStorage.setItem('ms_q', qualityKey); Q = CONFIG.quality[qualityKey]; applyQuality(); });
$('sens').addEventListener('input', (e) => { input.sens = parseFloat(e.target.value); });
$('vol').addEventListener('input', (e) => sound.setVolume(parseFloat(e.target.value)));

let last = performance.now(), fpsAcc = 0, fpsN = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (!player) return;
  let dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (!running) { renderer.render(scene, camera); return; }
  const s = input.update(dt);
  camRig.look(s, dt);
  const driving = player.state === 'drive';

  // ---- carros
  const p0 = player.pos;
  for (const c of cars) {
    const near = c.pivot.position.distanceTo(p0) < 140 || c === player.car;
    if (!near) continue;
    if (c === player.car && !c.dead) c.update(dt, { throttle: s.throttle, brake: s.brake, steer: s.steer, handbrake: s.handbrake });
    else c.update(dt, { throttle: 0, brake: 0, steer: 0, handbrake: true });
    if (c.health <= 0 && !c.dead) {
      c.dead = true;
      if (c === player.car) { player.exitCar(); player.damage(45); $('msg').textContent = 'O carro quebrou!'; }
    }
  }
  if (driving && input.pressed('reload') && player.car.flipTimer > 1.5) player.car.rightSelf();

  player.update(dt, input, camRig, cars, hud);
  player.applyIK(dt);
  peds.update(dt, { pos: driving ? player.car.pivot.position : player.pos }, cars, () => hud.kill());
  fx.update(dt);
  dbg && dbg.update(dt);

  // ---- câmera
  const mode = player.state === 'drive' ? 'car' : (player.aiming ? 'aim' : 'foot');
  const tgt = player.state === 'drive' ? player.car.pivot.position : player.pos;
  camRig.update(dt, mode, tgt, player.car);
  sky.follow(tgt);

  // ---- áudio do motor
  const car = player.car;
  sound.engine(!!car && !car.dead, car ? car.rpm : 900, car ? car.throttle || 0 : 0, car ? car.skid : 0);

  // ---- HUD
  $('hp').style.width = Math.max(0, player.health) + '%';
  $('hp').style.background = player.health > 50 ? '#4cd964' : player.health > 25 ? '#ffcc00' : '#ff3b30';
  $('wasted').classList.toggle('on', player.state === 'dead' && player.deadT > 1);
  $('crosshair').classList.toggle('on', mode === 'aim' || (player.time - player.lastShot < 1.2 && !player.def.melee));
  const sl = player.slot;
  $('wname').textContent = player.def.name;
  $('wammo').textContent = player.def.melee ? '' : (player.reloadT > 0 ? 'Recarregando…' : sl.mag + ' / ' + sl.reserve);
  $('speed').classList.toggle('hidden', !car);
  if (car) $('spd').textContent = Math.round(Math.abs(car.fwdSpeed) * 3.6);
  document.body.classList.toggle('in-car', !!car);
  const nc = player.state === 'foot' ? player.nearestCar(cars) : null;
  hud.hint(player.state === 'drive' ? (car.flipTimer > 1.5 ? 'R — desvirar o carro' : '') : nc ? 'F — entrar no carro' : '');
  input.endFrame();
  renderer.render(scene, camera);
}
requestAnimationFrame(frame);
boot();
window.__game = { get player() { return player; }, get world() { return world; }, cars };
