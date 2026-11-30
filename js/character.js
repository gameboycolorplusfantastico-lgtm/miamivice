import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { CONFIG } from './config.js';

const load = (loader, url) => new Promise((res, rej) => loader.load(url, res, undefined, rej));

// Ossos que pertencem à camada "corpo superior" (mira, armas, socos) vs "inferior" (locomoção)
const UPPER = /^(spine_0[1-3]|neck_01|Head|clavicle_[lr]|upperarm_[lr]|lowerarm_[lr]|hand_[lr]|(index|middle|ring|pinky|thumb)_\d\d(_leaf)?_[lr])$/;
const FINGER = /^(index|middle|ring|pinky|thumb)_/;

export async function loadCharacterAssets(report = () => {}) {
  const gl = new GLTFLoader();
  report('Carregando animações…');
  const [g1, g2] = await Promise.all([load(gl, CONFIG.paths.anim1), load(gl, CONFIG.paths.anim2)]);
  const clips = new Map();
  for (const c of [...g1.animations, ...g2.animations]) if (!clips.has(c.name)) clips.set(c.name, c);

  // Versões "só parte de cima" / "só parte de baixo" de cada clipe
  const split = new Map();
  for (const [name, clip] of clips) {
    const up = [], low = [];
    for (const t of clip.tracks) (UPPER.test(t.name.split('.')[0]) ? up : low).push(t);
    split.set(name, {
      up: new THREE.AnimationClip(name + '__up', clip.duration, up),
      low: new THREE.AnimationClip(name + '__low', clip.duration, low),
    });
  }

  report('Carregando Tommy Vercetti…');
  const mtl = await load(new MTLLoader().setPath(CONFIG.paths.tommyDir), CONFIG.paths.tommyMtl);
  mtl.preload();
  const tommy = await load(new OBJLoader().setMaterials(mtl).setPath(CONFIG.paths.tommyDir), CONFIG.paths.tommyObj);
  let tommyMesh = null; tommy.traverse((o) => { if (o.isMesh && !tommyMesh) tommyMesh = o; });
  const tex = tommyMesh.material.map || (Array.isArray(tommyMesh.material) ? tommyMesh.material[0].map : null);
  if (tex) { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; }

  report('Carregando armas…');
  const weapons = {};
  for (const w of CONFIG.weapons) {
    if (!w.model) continue;
    const m = await load(new MTLLoader().setPath(w.dir), w.mtl); m.preload();
    const o = await load(new OBJLoader().setMaterials(m).setPath(w.dir), w.obj);
    o.traverse((c) => {
      if (c.isMesh) {
        const old = c.material; const map = (Array.isArray(old) ? old[0] : old).map;
        if (map) { map.colorSpace = THREE.SRGBColorSpace; }
        c.material = new THREE.MeshLambertMaterial({ map, color: map ? 0xffffff : 0x666666, side: THREE.DoubleSide, alphaTest: 0.4 });
        c.castShadow = true;
      }
    });
    weapons[w.id] = o;
  }
  return { rig: g1.scene, clips, split, tommyGeo: tommyMesh.geometry, tommyTex: tex, weapons };
}

function firstSkinned(root) { let s = null; root.traverse((o) => { if (o.isSkinnedMesh && !s) s = o; }); return s; }

/** Gera pesos de skinning automaticamente: cada vértice do Tommy (modelo estático) é
 *  amarrado aos ossos mais próximos do esqueleto do manequim (segmentos osso→filho). */
function skinTommyToRig(geoSrc, mannequin) {
  const geo = geoSrc.clone();
  geo.computeBoundingBox();
  mannequin.geometry.computeBoundingBox();
  const mb = mannequin.geometry.boundingBox, tb = geo.boundingBox;
  const s = (mb.max.y - mb.min.y) / (tb.max.y - tb.min.y);
  const pa = geo.attributes.position;
  for (let i = 0; i < pa.count; i++) {
    pa.setXYZ(i, pa.getX(i) * s, (pa.getY(i) - tb.min.y) * s + mb.min.y, pa.getZ(i) * s);
  }
  pa.needsUpdate = true; geo.computeBoundingBox();

  mannequin.updateWorldMatrix(true, true);
  const bones = mannequin.skeleton.bones;
  const inv = mannequin.matrixWorld.clone().invert();
  const bp = bones.map((b) => b.getWorldPosition(new THREE.Vector3()).applyMatrix4(inv));
  const segs = [];
  bones.forEach((b, i) => {
    if (FINGER.test(b.name) || b.name === 'root') return;
    let hasChild = false;
    b.children.forEach((c) => {
      const j = bones.indexOf(c); if (j < 0 || FINGER.test(c.name) || /leaf/.test(c.name)) return;
      hasChild = true; segs.push({ bi: i, a: bp[i], b: bp[j] });
    });
    if (!hasChild) segs.push({ bi: i, a: bp[i], b: bp[i] });
  });
  // dedup por osso: usamos distância mínima por osso
  const nb = Math.max(...segs.map((x) => x.bi)) + 1;
  const skinIndex = new Uint16Array(pa.count * 4), skinWeight = new Float32Array(pa.count * 4);
  const v = new THREE.Vector3(), ab = new THREE.Vector3(), ap = new THREE.Vector3(), q = new THREE.Vector3();
  const dist = new Float32Array(bones.length);
  for (let i = 0; i < pa.count; i++) {
    v.fromBufferAttribute(pa, i); dist.fill(1e9);
    for (const sg of segs) {
      ab.subVectors(sg.b, sg.a); ap.subVectors(v, sg.a);
      const l2 = ab.lengthSq(); let t = l2 > 1e-9 ? ap.dot(ab) / l2 : 0; t = Math.min(1, Math.max(0, t));
      q.copy(sg.a).addScaledVector(ab, t); const d = q.distanceTo(v);
      if (d < dist[sg.bi]) dist[sg.bi] = d;
    }
    // 3 ossos mais próximos
    const order = []; for (let b = 0; b < bones.length; b++) if (dist[b] < 1e8) order.push(b);
    order.sort((x, y) => dist[x] - dist[y]);
    const top = order.slice(0, 3); const dmin = dist[top[0]];
    let sum = 0; const w = top.map((b) => { const ww = Math.exp(-(dist[b] - dmin) / 0.035); sum += ww; return ww; });
    for (let k = 0; k < 4; k++) {
      if (k < top.length && w[k] / sum > 0.04) { skinIndex[i * 4 + k] = top[k]; skinWeight[i * 4 + k] = w[k] / sum; }
    }
    let tot = 0; for (let k = 0; k < 4; k++) tot += skinWeight[i * 4 + k]; for (let k = 0; k < 4; k++) skinWeight[i * 4 + k] /= tot;
  }
  // TORSO RÍGIDO: o tronco do Tommy não deforma (fica com o formato original), só acompanha o osso.
  const bi = (n) => bones.findIndex((b) => b.name === n);
  const iPel = bi('pelvis'), iSp = bi('spine_02'), iNeck = bi('neck_01'), iArm = bi('upperarm_l');
  if (iPel >= 0 && iSp >= 0 && iNeck >= 0 && iArm >= 0) {
    const yP = bp[iPel].y, yN = bp[iNeck].y, armX = Math.abs(bp[iArm].x);
    const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    for (let i = 0; i < pa.count; i++) {
      const x = pa.getX(i), y = pa.getY(i);
      if (Math.abs(x) < armX - 0.025 && y > yP - 0.02 && y < yN - 0.04) {
        const t = sstep(yP - 0.02, yP + 0.14, y);
        skinIndex[i * 4] = iSp; skinIndex[i * 4 + 1] = iPel; skinIndex[i * 4 + 2] = 0; skinIndex[i * 4 + 3] = 0;
        skinWeight[i * 4] = t; skinWeight[i * 4 + 1] = 1 - t; skinWeight[i * 4 + 2] = 0; skinWeight[i * 4 + 3] = 0;
      }
    }
  }
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  return geo;
}

/** Camada dupla de animação: inferior (pernas/locomoção) + superior (mira/armas/socos). */
export class Animator {
  constructor(root, assets) {
    this.mixer = new THREE.AnimationMixer(root); this.assets = assets;
    this.low = null; this.up = null; this.lowName = ''; this.upName = '';
    this.override = null; this.lowFull = false; this.baseName = '';
  }
  has(name) { return this.assets.clips.has(name); }
  _fade(cur, clip, fade, once) {
    const a = this.mixer.clipAction(clip);
    a.enabled = true; a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = !!once;
    a.setEffectiveTimeScale(1); a.setEffectiveWeight(1); a.reset(); a.play();
    if (cur && cur !== a) cur.crossFadeTo(a, fade, false); else a.fadeIn(fade);
    return a;
  }
  /** Locomoção: par (cima+baixo) sincronizado, ou clipe de corpo inteiro (full=true). */
  base(name, fade = 0.2, { full = false, once = false } = {}) {
    if (!this.has(name)) return null;
    const key = name + (full ? '#f' : '');
    if (this.lowName === key && !once) return this.low;
    const sp = this.assets.split.get(name);
    if (full) {
      this.low = this._fade(this.low, this.assets.clips.get(name), fade, once);
      this.lowFull = true; this.fadeUpper(fade);
    } else {
      this.low = this._fade(this.low, sp.low, fade, once); this.lowFull = false;
      if (!this.override) { this.up = this._fade(this.up, sp.up, fade, once); this.upName = name + '#loc'; }
    }
    this.lowName = key; this.baseName = name;
    return this.low;
  }
  fadeUpper(fade = 0.2) { if (this.up) { this.up.fadeOut(fade); this.up = null; this.upName = ''; } }
  /** Override da parte de cima (mira/tiro/recarga/soco). null = volta para a da locomoção. */
  overlay(name, fade = 0.12, once = false) {
    if (!name) {
      if (this.override || !this.up) {
        this.override = null;
        if (!this.lowFull && this.baseName) {
          this.up = this._fade(this.up, this.assets.split.get(this.baseName).up, 0.2, false); this.upName = this.baseName + '#loc';
        }
      }
      return null;
    }
    if (!this.has(name) || this.lowFull) return null;
    const key = name + '#ov'; if (this.upName === key && !once) return this.up;
    this.override = name;
    this.up = this._fade(this.up, this.assets.split.get(name).up, fade, once); this.upName = key;
    return this.up;
  }
  duration(name) { const c = this.assets.clips.get(name); return c ? c.duration : 0.5; }
  update(dt) { this.mixer.update(dt); }
}

/** Cria o Tommy: clona o rig do manequim e cola a malha do Tommy no esqueleto. */
export function createTommy(assets) {
  const root = SkeletonUtils.clone(assets.rig);
  const mannequin = firstSkinned(root);
  // o manequim tem 2 malhas (corpo laranja + juntas ROXAS): esconder todas
  root.traverse((o) => { if (o.isSkinnedMesh || o.isMesh) o.visible = false; });
  root.updateMatrixWorld(true);
  const geo = skinTommyToRig(assets.tommyGeo, mannequin);
  const mat = new THREE.MeshLambertMaterial({ map: assets.tommyTex, color: assets.tommyTex ? 0xffffff : 0xcc9966, side: THREE.DoubleSide });
  const sm = new THREE.SkinnedMesh(geo, mat);
  sm.frustumCulled = false; sm.castShadow = true;
  mannequin.parent.add(sm);
  sm.bind(mannequin.skeleton, mannequin.bindMatrix);
  sm.matrixAutoUpdate = mannequin.matrixAutoUpdate;
  sm.position.copy(mannequin.position); sm.quaternion.copy(mannequin.quaternion); sm.scale.copy(mannequin.scale);
  const bones = {}; mannequin.skeleton.bones.forEach((b) => { bones[b.name] = b; });
  return { root, skinned: sm, bones };
}

/** Pedestre: o manequim com uma cor de roupa. */
export function createPed(assets, color) {
  const root = SkeletonUtils.clone(assets.rig);
  const m = firstSkinned(root);
  m.material = (Array.isArray(m.material) ? m.material[0] : m.material).clone();
  if (m.material.color) m.material.color.set(color);
  m.frustumCulled = false; m.castShadow = true; m.visible = true;
  const bones = {}; m.skeleton.bones.forEach((b) => { bones[b.name] = b; });
  return { root, skinned: m, bones };
}

/** Coloca a arma na mão direita: o ponto do cabo (grip) fica dentro do punho; cria pontos 'muzzle' e 'fore'. */
export function holdWeapon(bones, model, id) {
  const holder = new THREE.Group();
  // eixos da arma → eixos da mão: x_w→y_h (dedos/cano), y_w→z_h (polegar/topo), z_w→x_h
  const m = new THREE.Matrix4().set(
    0, 0, 1, 0,
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 0, 1);
  holder.quaternion.setFromRotationMatrix(m);
  const e = CONFIG.weaponHold;
  holder.position.set(e.pos[0], e.pos[1], e.pos[2]);
  holder.rotateX(THREE.MathUtils.degToRad(e.rot[0])); holder.rotateY(THREE.MathUtils.degToRad(e.rot[1])); holder.rotateZ(THREE.MathUtils.degToRad(e.rot[2]));
  const g = CONFIG.weaponGrip[id] || { grip: [0, 0], fore: null, two: false };
  const inner = model.clone();
  const bb = new THREE.Box3().setFromObject(inner);
  const cz = (bb.min.z + bb.max.z) / 2, cy = (bb.min.y + bb.max.y) / 2;
  inner.position.set(-g.grip[0], -g.grip[1], -cz);   // cabo no centro da palma
  holder.add(inner);
  const muzzle = new THREE.Object3D(); muzzle.position.set(bb.max.x, id === 'bat' ? bb.max.y : cy + 0.01, cz); inner.add(muzzle);
  if (id === 'bat') { muzzle.position.set((bb.min.x + bb.max.x) / 2, bb.max.y, cz); }
  holder.userData.muzzle = muzzle;
  if (g.fore) { const f = new THREE.Object3D(); f.position.set(g.fore[0], g.fore[1], cz); inner.add(f); holder.userData.fore = f; }
  holder.userData.two = !!g.two;
  bones.hand_r.add(holder);
  return holder;
}

/** IK de 2 ossos (CCD) para o braço esquerdo alcançar a empunhadura da arma. w = peso 0..1. */
export function solveArmIK(upper, lower, hand, target, w) {
  const saved = [upper, lower, hand].map((b) => b.quaternion.clone());
  const pS = upper.getWorldPosition(new THREE.Vector3());
  const l1 = lower.getWorldPosition(new THREE.Vector3()).distanceTo(pS);
  const l2 = hand.getWorldPosition(new THREE.Vector3()).distanceTo(lower.getWorldPosition(new THREE.Vector3()));
  const dir = target.clone().sub(pS); const dist = Math.min(dir.length(), (l1 + l2) * 0.985);
  const T = pS.clone().add(dir.normalize().multiplyScalar(dist));
  const bp = new THREE.Vector3(), ep = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  const dq = new THREE.Quaternion(), wq = new THREE.Quaternion(), pq = new THREE.Quaternion();
  for (let it = 0; it < 6; it++) {
    for (const bone of [lower, upper]) {
      bone.getWorldPosition(bp); hand.getWorldPosition(ep);
      a.copy(ep).sub(bp).normalize(); b.copy(T).sub(bp).normalize();
      dq.setFromUnitVectors(a, b);
      bone.getWorldQuaternion(wq); dq.multiply(wq);
      bone.parent.getWorldQuaternion(pq); pq.invert();
      bone.quaternion.copy(pq.multiply(dq)); bone.updateMatrixWorld(true);
    }
  }
  [upper, lower, hand].forEach((bn, i) => { const solved = bn.quaternion.clone(); bn.quaternion.copy(saved[i]).slerp(solved, w); });
  upper.updateMatrixWorld(true);
}
