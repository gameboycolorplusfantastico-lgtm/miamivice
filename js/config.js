// Ajustes centrais. Se algo ficar torto visualmente (arma na mão, motorista no banco), mexa AQUI.
export const CONFIG = {
  paths: {
    anim1: 'assets/anim/UAL1_Standard.glb',
    anim2: 'assets/anim/UAL2_Standard.glb',
    tommyDir: 'assets/player/', tommyObj: 'tommy.obj', tommyMtl: 'tommy.mtl',
    car: 'assets/vehicles/mini_cooper.glb',
    map: 'assets/map/level2.fbx', mapTextures: 'assets/map/textures/',
  },
  map: { scale: 0.01 },                 // o FBX está em centímetros
  player: { walk: 1.7, jog: 4.2, sprint: 6.8, crouch: 1.6, aimMove: 2.3, jump: 5.4, gravity: 18, radius: 0.32, height: 1.8, health: 100 },
  // Dono da arma na mão direita: rotação mapeia eixos da arma (barril=+X, topo=+Y) para o osso hand_r
  weaponHold: { pos: [0.0, 0.035, 0.0], rot: [0, 0, 0] /* palma da mão; euler extra em graus p/ ajuste fino */ },
  // grip = ponto do cabo (coords da arma) que fica DENTRO do punho; fore = onde a mão esquerda segura; two = duas mãos
  weaponGrip: {
    colt45:  { grip: [0.035, -0.020], fore: null,           two: false },
    uzi:     { grip: [0.020, -0.045], fore: [0.105, 0.060],  two: true  },
    shotgun: { grip: [0.030, -0.040], fore: [0.460, 0.050],  two: true  },
    ak47:    { grip: [0.030, -0.050], fore: [0.420, 0.030],  two: true  },
    bat:     { grip: [0.068, -0.090], fore: null,           two: false },
  },
  // Posição do motorista dentro do carro (espaço do carro, metros)
  driverSeat: { x: 0.36, y: 0.28, z: -0.12, yaw: 0 },
  weapons: [
    { id: 'fists',   name: 'Punhos',      slot: 1, melee: true,  dmg: 12, range: 1.6, rate: 2.2, model: null },
    { id: 'bat',     name: 'Taco',        slot: 2, melee: true,  dmg: 40, range: 2.1, rate: 1.1, model: 'bat',     dir: 'assets/weapons/bat/',     obj: 'bat.obj',     mtl: 'bat.mtl' },
    { id: 'pistol',  name: 'Colt .45',    slot: 3, mag: 12, reserve: 120, dmg: 22, rate: 3.5,  spread: 0.008, pellets: 1, auto: false, reload: 1.5, snd: 'pistol',  model: 'colt45',  dir: 'assets/weapons/colt45/',  obj: 'colt45.obj',  mtl: 'colt45.mtl' },
    { id: 'uzi',     name: 'Uzi',         slot: 4, mag: 30, reserve: 240, dmg: 11, rate: 11,   spread: 0.030, pellets: 1, auto: true,  reload: 1.8, snd: 'uzi',     model: 'uzi',     dir: 'assets/weapons/uzi/',     obj: 'uzi.obj',     mtl: 'uzi.mtl' },
    { id: 'shotgun', name: 'Escopeta',    slot: 5, mag: 8,  reserve: 48,  dmg: 12, rate: 1.1,  spread: 0.060, pellets: 8, auto: false, reload: 2.4, snd: 'shotgun', model: 'shotgun', dir: 'assets/weapons/shotgun/', obj: 'shotgun.obj', mtl: 'shotgun.mtl' },
    { id: 'ak47',    name: 'AK-47',       slot: 6, mag: 30, reserve: 210, dmg: 24, rate: 9,    spread: 0.020, pellets: 1, auto: true,  reload: 2.2, snd: 'ak',      model: 'ak47',    dir: 'assets/weapons/ak47/',    obj: 'ak47.obj',    mtl: 'ak47.mtl' },
  ],
  quality: {
    low:  { pr: 1.0,  shadows: false, fogFar: 380, npcs: 8,  cars: 4 },
    med:  { pr: 1.5,  shadows: true,  shadowRes: 1024, fogFar: 520, npcs: 16, cars: 6 },
    high: { pr: 2.0,  shadows: true,  shadowRes: 2048, fogFar: 700, npcs: 26, cars: 8 },
  },
};
