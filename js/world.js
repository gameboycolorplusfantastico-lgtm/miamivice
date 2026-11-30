import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { MeshBVH } from 'three-mesh-bvh';
import { CONFIG } from './config.js';

const CELL = 96; // metros por "chunk" de renderização
const tick = () => new Promise((r) => setTimeout(r, 0));

export class World {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.chunks = [];      // meshes de renderização
    this.colliders = [];   // subconjunto com BVH
    this.roadPoints = [];
    this.waterBox = null; this.waterY = null;
    this.spawn = new THREE.Vector3(0, 5, 0);
    this._ray = new THREE.Ray();
    this._o = new THREE.Vector3(); this._d = new THREE.Vector3();
    this.matCache = new Map();
  }

  async load(onProgress) {
    const mgr = new THREE.LoadingManager();
    mgr.setURLModifier((url) => {
      const name = url.replace(/\\/g, '/').split('/').pop();
      if (/\.(png|jpe?g|tga|bmp)$/i.test(name)) return CONFIG.paths.mapTextures + name;
      return url;
    });
    onProgress(0, 'Baixando o mapa de Miami…');
    const fbx = await new Promise((res, rej) =>
      new FBXLoader(mgr).load(CONFIG.paths.map, res, (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total * 0.5, 'Baixando o mapa de Miami…'); }, rej));
    onProgress(0.5, 'Processando o mapa…'); await tick();

    // O FBX traz ~640 luzes: remover todas (custo absurdo em tempo real). Iluminação é nossa.
    const lights = []; fbx.traverse((o) => { if (o.isLight || o.isCamera) lights.push(o); });
    lights.forEach((l) => l.removeFromParent());
    fbx.scale.setScalar(CONFIG.map.scale);
    fbx.updateMatrixWorld(true);

    const meshes = []; fbx.traverse((o) => { if (o.isMesh && !o.isSkinnedMesh && o.geometry && o.geometry.attributes.position) meshes.push(o); });

    // Agrupa por (célula, material) => poucos draw calls e frustum culling decente.
    const buckets = new Map();
    let n = 0;
    for (const mesh of meshes) {
      let vis = true; for (let o = mesh; o; o = o.parent) if (o.visible === false) { vis = false; break; }
      if (!vis) continue;
      const geo = mesh.geometry;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const groups = (Array.isArray(mesh.material) && geo.groups.length) ? geo.groups
        : [{ start: 0, count: geo.index ? geo.index.count : geo.attributes.position.count, materialIndex: 0 }];
      const flip = mesh.matrixWorld.determinant() < 0;
      for (const g of groups) {
        const m = mats[g.materialIndex] || mats[0]; if (!m) continue;
        const info = this._mat(m, mesh);
        const part = this._extract(geo, g, mesh.matrixWorld, flip);
        if (!part) continue;
        this._bucket(buckets, info, part, /^boulevard(\.\d+|_\d+)?$/i.test(mesh.name || ''));
      }
      if (++n % 120 === 0) { onProgress(0.5 + 0.2 * (n / meshes.length), 'Otimizando geometria…'); await tick(); }
    }
    // libera o FBX original
    fbx.traverse((o) => { if (o.geometry) o.geometry.dispose(); });

    let bi = 0; const total = buckets.size; const seaYs = [];
    for (const b of buckets.values()) {
      const geo = new THREE.BufferGeometry();
      let count = 0; for (const p of b.parts) count += p.P.length;
      const P = new Float32Array(count), N = new Float32Array(count), U = new Float32Array(count / 3 * 2);
      let o3 = 0, o2 = 0, needN = false;
      for (const p of b.parts) { P.set(p.P, o3); N.set(p.N, o3); U.set(p.U, o2); o3 += p.P.length; o2 += p.U.length; if (!p.hasN) needN = true; }
      geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(U, 2));
      if (needN) geo.computeVertexNormals();
      geo.computeBoundingBox(); geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, b.info.mat);
      mesh.matrixAutoUpdate = false; mesh.frustumCulled = true;
      mesh.castShadow = !b.info.water && !b.info.cut; mesh.receiveShadow = !b.info.water;
      mesh.userData.collide = b.info.collide;
      this.group.add(mesh); this.chunks.push(mesh);
      if (b.info.sea) {   // só o mar/rio de verdade (planos de reflexo de prédios NÃO contam)
        const bb = geo.boundingBox.clone();
        this.waterBox = this.waterBox ? this.waterBox.union(bb) : bb;
        seaYs.push(bb.max.y);
      }
      if (++bi % 8 === 0) { onProgress(0.7 + 0.1 * (bi / total), 'Montando cenário…'); await tick(); }
    }

    // BVH nos que colidem
    const cols = this.chunks.filter((m) => m.userData.collide);
    let ci = 0;
    for (const m of cols) {
      m.geometry.boundsTree = new MeshBVH(m.geometry, { maxLeafTris: 10 });
      m.userData.box = m.geometry.boundingBox;
      this.colliders.push(m);
      if (++ci % 6 === 0) { onProgress(0.8 + 0.2 * (ci / cols.length), 'Construindo colisão…'); await tick(); }
    }
    if (seaYs.length) { seaYs.sort((a, b) => a - b); this.waterY = seaYs[Math.floor(seaYs.length / 2)]; }
    this._findSpawn();
    console.log('[mapa] spawn', this.spawn.toArray().map((n) => n.toFixed(1)), 'fonte', this.spawnSource, 'pontos de rua', this.roadPoints.length, 'nível da água', this.waterY);
    onProgress(1, 'Pronto');
  }

  _mat(m, mesh) {
    let r = this.matCache.get(m.uuid); if (r) return r;
    const nm = (m.name || '').toLowerCase();   // só o material: o nome da malha engana (ex.: 'Grass_Trees' usa o material do chão)
    const water = nm.includes('water');
    const sea = water && !/reflect/.test(nm);
    const cut = /tree|fence|sign|palm|leaf/.test(nm);
    const road = false;
    const tex = m.map || null;
    if (tex) { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; }
    const mat = new THREE.MeshLambertMaterial({
      map: tex, color: tex ? 0xffffff : (m.color ? m.color.clone() : 0xbbbbbb),
      side: THREE.DoubleSide, alphaTest: cut ? 0.5 : 0,
      transparent: water, opacity: water ? 0.78 : 1, depthWrite: !water,
    });
    if (water) mat.color.set(0x8fd0e8);
    const noCol = /tree|sign/.test(nm);   // cercas e portões AGORA colidem
    r = { mat, water, sea, cut, road, collide: !water && !noCol };
    this.matCache.set(m.uuid, r); return r;
  }

  _extract(geo, g, matrix, flip) {
    const pa = geo.attributes.position, na = geo.attributes.normal, ua = geo.attributes.uv, idx = geo.index;
    let n = g.count; if (g.count === Infinity) n = (idx ? idx.count : pa.count) - g.start;
    n -= n % 3; if (n <= 0) return null;
    const P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2);
    const v = new THREE.Vector3(); const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    for (let i = 0; i < n; i++) {
      let k = g.start + i; if (idx) k = idx.getX(k);
      let o = i; if (flip) { const r = i % 3; o = i - r + (r === 0 ? 0 : 3 - r); }
      v.fromBufferAttribute(pa, k).applyMatrix4(matrix); P[o * 3] = v.x; P[o * 3 + 1] = v.y; P[o * 3 + 2] = v.z;
      if (na) { v.fromBufferAttribute(na, k).applyMatrix3(nm).normalize(); N[o * 3] = v.x; N[o * 3 + 1] = v.y; N[o * 3 + 2] = v.z; }
      if (ua) { U[o * 2] = ua.getX(k); U[o * 2 + 1] = ua.getY(k); }
    }
    return { P, N, U, hasN: !!na, tris: n / 3 };
  }

  _bucket(buckets, info, part, isRoad = false) {
    const add = (p, cx, cz) => {
      const key = cx + ',' + cz + '|' + info.mat.uuid;
      let b = buckets.get(key); if (!b) { b = { info, parts: [], road: [] }; buckets.set(key, b); }
      b.parts.push(p); return b;
    };
    const grab = (b, P) => { if (!isRoad) return; for (let i = 0; i < P.length; i += 90) if (this.roadPoints.length < 20000) this.roadPoints.push(new THREE.Vector3(P[i], P[i + 1], P[i + 2])); };
    if (part.tris <= 1500) {
      const b = add(part, Math.floor(part.P[0] / CELL), Math.floor(part.P[2] / CELL)); grab(b, part.P); return;
    }
    // partes grandes (chão): divide por triângulo
    const tmp = new Map(); const P = part.P, N = part.N, U = part.U;
    for (let t = 0; t < part.tris; t++) {
      const i = t * 9; const cx = Math.floor((P[i] + P[i + 3] + P[i + 6]) / 3 / CELL), cz = Math.floor((P[i + 2] + P[i + 5] + P[i + 8]) / 3 / CELL);
      const key = cx + ',' + cz; let a = tmp.get(key); if (!a) { a = { p: [], n: [], u: [], cx, cz }; tmp.set(key, a); }
      for (let q = 0; q < 9; q++) { a.p.push(P[i + q]); a.n.push(N[i + q]); }
      const j = t * 6; for (let q = 0; q < 6; q++) a.u.push(U[j + q]);
    }
    for (const a of tmp.values()) {
      const sp = { P: new Float32Array(a.p), N: new Float32Array(a.n), U: new Float32Array(a.u), hasN: part.hasN, tris: a.p.length / 9 };
      const b = add(sp, a.cx, a.cz); grab(b, sp.P);
    }
  }

  /** Ponto de rua válido: chão plano, sem teto em cima e sem parede perto. Devolve ponto no chão ou null. */
  _validRoad(p, tier = 0) {
    const down = new THREE.Vector3(0, -1, 0);
    const h = this.raycast(new THREE.Vector3(p.x, p.y + 1.5, p.z), down, 4);
    if (!h || h.normal.y < 0.96) return null;
    if (this.waterY != null && h.point.y < this.waterY + 0.15) return null;
    if (this.raycast(h.point.clone().setY(h.point.y + 0.3), new THREE.Vector3(0, 1, 0), 10)) return null;
    const o = h.point.clone(); o.y += 0.6; const d = new THREE.Vector3(); const R = tier >= 2 ? 1.5 : 2.5;
    for (let a = 0; a < 8; a++) { d.set(Math.cos(a * Math.PI / 4), 0, Math.sin(a * Math.PI / 4)); if (this.raycast(o, d, R)) return null; }
    const need = tier === 0 ? 44 : tier === 1 ? 20 : 0;   // corredor aberto (rua de verdade) nos níveis 0/1
    if (need && Math.max(this._clear(h.point, 1, 0), this._clear(h.point, 0, 1)) < need) return null;
    return h.point;
  }

  /** Ponto plano e livre perto do spawn (para colocar carros) — não depende de pontos de rua. */
  findNearbyFlat(minD, maxD, taken = []) {
    for (let i = 0; i < 80; i++) {
      const ang = Math.random() * Math.PI * 2, r = minD + Math.random() * (maxD - minD);
      const x = this.spawn.x + Math.cos(ang) * r, z = this.spawn.z + Math.sin(ang) * r;
      if (!taken.every((t) => Math.hypot(x - t.x, z - t.z) > 8)) continue;
      const h = this.raycast(new THREE.Vector3(x, this.spawn.y + 3, z), new THREE.Vector3(0, -1, 0), 8);
      if (!h || h.normal.y < 0.97 || Math.abs(h.point.y - this.spawn.y) > 0.8) continue;
      const g = this._validRoad(h.point, 2); if (g) return g;
    }
    return null;
  }

  /** Distância livre (até 22 m de cada lado) ao longo do eixo (dx,dz). */
  _clear(p, dx, dz) {
    let total = 0; const o = new THREE.Vector3(p.x, p.y + 1.0, p.z); const d = new THREE.Vector3();
    for (const s of [1, -1]) { d.set(dx * s, 0, dz * s); const h = this.raycast(o, d, 22); total += h ? h.distance : 22; }
    return total;
  }

  /** Orientação (yaw) ao longo da rua: eixo X ou Z com maior trecho plano contínuo. */
  roadYaw(p) {
    return this._clear(p, 1, 0) > this._clear(p, 0, 1) ? Math.PI / 2 : 0;
  }

  /** Procura um ponto de rua entre minD e maxD do spawn, longe de 'taken'. */
  findRoadSpot(minD, maxD, taken = []) {
    const c = this.roadPoints.filter((p) => { const d = Math.hypot(p.x - this.spawn.x, p.z - this.spawn.z); return d >= minD && d <= maxD && taken.every((t) => Math.hypot(p.x - t.x, p.z - t.z) > 14); });
    for (let i = c.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [c[i], c[j]] = [c[j], c[i]]; }
    for (const tier of [0, 1, 2]) for (const p of c.slice(0, 150)) { const g = this._validRoad(p, tier); if (g) return g; }
    return null;
  }

  _findSpawn() {
    const pts = this.roadPoints; this.spawnSource = 'nenhuma';
    if (pts.length) {
      const c = new THREE.Vector3(); pts.forEach((p) => c.add(p)); c.multiplyScalar(1 / pts.length);
      const sorted = pts.slice().sort((a, b) => ((a.x - c.x) ** 2 + (a.z - c.z) ** 2) - ((b.x - c.x) ** 2 + (b.z - c.z) ** 2));
      for (const tier of [0, 1, 2]) {
        for (const p of sorted.slice(0, 1500)) { const g = this._validRoad(p, tier); if (g) { this.spawn.copy(g); this.spawnYaw = this.roadYaw(g); this.spawnSource = 'rua (nível ' + tier + ')'; return; } }
      }
    }
    // fallback: sorteia pontos do mapa e aceita o primeiro plano/livre em terra firme e BAIXO (perto do nível do mar)
    const bb = new THREE.Box3(); this.chunks.forEach((m) => bb.union(m.geometry.boundingBox));
    for (const tier of [1, 2]) {
      for (let i = 0; i < 3000; i++) {
        const x = bb.min.x + Math.random() * (bb.max.x - bb.min.x), z = bb.min.z + Math.random() * (bb.max.z - bb.min.z);
        const h = this.raycast(new THREE.Vector3(x, bb.max.y + 5, z), new THREE.Vector3(0, -1, 0), 2000);
        if (!h) continue; const g = this._validRoad(h.point, tier);
        if (g && (this.waterY == null || g.y < this.waterY + 4)) { this.spawn.copy(g); this.spawnYaw = this.roadYaw(g); this.spawnSource = 'terreno (nível ' + tier + ')'; return; }
      }
    }
    // último recurso: qualquer chão no centro do mapa (nunca no ar)
    const ct = bb.getCenter(new THREE.Vector3());
    const h = this.raycast(new THREE.Vector3(ct.x, bb.max.y + 5, ct.z), new THREE.Vector3(0, -1, 0), 2000);
    this.spawn.set(ct.x, h ? h.point.y : 0, ct.z); this.spawnYaw = 0; this.spawnSource = 'último recurso';
  }

  /** Raio contra a geometria que colide. Devolve { distance, point, normal } ou null. */
  raycast(origin, dir, far = 100) {
    const ray = this._ray; ray.origin.copy(origin); ray.direction.copy(dir);
    let best = null;
    for (const c of this.colliders) {
      if (!ray.intersectsBox(c.userData.box)) continue;
      const h = c.geometry.boundsTree.raycastFirst(ray, THREE.DoubleSide, 0, far);
      if (h && (!best || h.distance < best.distance)) best = h;
    }
    if (!best) return null;
    const normal = best.face.normal.clone();
    if (normal.dot(dir) > 0) normal.negate();
    return { distance: best.distance, point: best.point.clone(), normal };
  }

  /** Altura do chão sob (x,z), partindo de fromY para baixo. */
  groundAt(x, z, fromY, far = 60) {
    this._o.set(x, fromY, z); this._d.set(0, -1, 0);
    const h = this.raycast(this._o, this._d, far);
    return h;
  }

  /** Empurra uma posição para fora de paredes (cápsula aproximada por raios horizontais). */
  pushOut(pos, radius, heights = [0.4, 1.0, 1.6]) {
    const o = new THREE.Vector3(), d = new THREE.Vector3();
    for (let pass = 0; pass < 2; pass++) {
      for (const hy of heights) {
        for (let a = 0; a < 8; a++) {
          const ang = a * Math.PI / 4; d.set(Math.cos(ang), 0, Math.sin(ang));
          o.set(pos.x, pos.y + hy, pos.z);
          const h = this.raycast(o, d, radius);
          if (h && h.distance < radius) {
            const push = radius - h.distance;
            pos.x -= d.x * push; pos.z -= d.z * push;
          }
        }
      }
    }
    return pos;
  }
}

/** Céu em degradê + sol, névoa e luzes. */
export function createSky(scene, renderer) {
  const sunDir = new THREE.Vector3(-0.45, 0.62, 0.35).normalize();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: sunDir }, dim: { value: 1 } },
    vertexShader: 'varying vec3 vP; void main(){ vP=normalize(position); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `varying vec3 vP; uniform vec3 sun; uniform float dim;
      void main(){ float h=clamp(vP.y,-0.1,1.0);
        vec3 top=vec3(0.16,0.43,0.82), mid=vec3(0.55,0.75,0.93), hor=vec3(0.97,0.86,0.72);
        vec3 c=mix(hor,mid,smoothstep(0.0,0.25,h)); c=mix(c,top,smoothstep(0.2,0.9,h));
        float s=max(dot(normalize(vP),normalize(sun)),0.0);
        c+=vec3(1.0,0.85,0.6)*pow(s,24.0)*0.55+vec3(1.0,0.95,0.85)*pow(s,900.0)*3.0;
        if(vP.y<0.0) c=mix(hor,vec3(0.3,0.33,0.36),clamp(-vP.y*6.0,0.0,1.0));
        gl_FragColor=vec4(c*dim,1.0); }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 24, 16), mat);
  sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);

  scene.fog = new THREE.Fog(0xe4d6c2, 160, 650);
  scene.background = new THREE.Color(0xe4d6c2);

  const hemi = new THREE.HemisphereLight(0xcfe4ff, 0x8a7960, 1.15); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.3);
  sun.castShadow = true; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.06;
  const sc = sun.shadow.camera; sc.left = -70; sc.right = 70; sc.top = 70; sc.bottom = -70; sc.near = 1; sc.far = 320;
  scene.add(sun); scene.add(sun.target);
  return {
    sky, sun, hemi, sunDir,
    follow(target) {
      sky.position.copy(target);
      sun.target.position.copy(target);
      sun.position.copy(target).addScaledVector(sunDir, 150);
    },
  };
}
