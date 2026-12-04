import * as THREE from 'three';
import { CityEnvironment } from './environment.ts';
import { PlayerController } from './player.ts';
import { SpatialCollisionSystem } from './collision.ts';
import { CityBuildingMeta } from './buildings/cityBuildings.ts';
import { ModelLoader } from './modelLoader.ts';
import { TOWER_ALPHA_POS } from './buildings/tower10.ts';
import { SCHOOL_POS } from './buildings/school.ts';
import type { ZombieManager } from './zombieManager.ts';
import type { InventorySystem } from './inventory.ts';

interface HangingFixture {
  kind: 'ceiling' | 'floor';
  pivot: THREE.Group;
  bulbMesh: THREE.Object3D;
  mats: THREE.MeshLambertMaterial[];
  shadeMats: THREE.MeshLambertMaterial[];
  worldPos: THREE.Vector3;
  phase: number;
  swingSpeed: number;
  baseIntensity: number;
  flickerMode: 'calm' | 'glitch' | 'continuous';
  modeEndTime: number;
  nextStepTime: number;
  stepFactor: number;
}

interface LookAwayPortrait {
  frameGroup: THREE.Group;
  artMesh: THREE.Mesh;
  mat: THREE.MeshLambertMaterial;
  footprintMesh: THREE.Mesh;
  worldPos: THREE.Vector3;
  seenByPlayer: boolean;
  swapped: boolean;
}

const LENS_DURATION_SEC = 300; // Cumulative 5 minutes (300s) active usage while torch is ON

/**
 * Clear Black Night Mode, Permanent Left-Hand Torch (`torch.glb`), Rare Chest Torch Lens (`torch_lens.glb`),
 * Flickering Corridor Lights, Look-Away Portraits & Irregular Blood Stains across Roads, Paths, and Vehicles.
 */
export class IndoorHorrorSystem {
  private scene: THREE.Scene;
  private player: PlayerController;
  private environment: CityEnvironment;
  private collision: SpatialCollisionSystem;
  private cityMetas: CityBuildingMeta[] = [];
  private interiorHouses: { id: string; cx: number; cz: number; bounds: THREE.Box3 }[] = [];
  private zombieManager: ZombieManager | null = null;

  isHorrorActive = false;
  isFpvIndoors = false;
  isInsideBuilding = false;
  private wasIndoorsDark = false;

  // Hanging CC0 Ceiling Lamps (`lamp_02.glb`) + Standing House Floor Lamps (`tall_lamp_2.glb`)
  private fixtures: HangingFixture[] = [];
  private interiorLampLights: THREE.PointLight[] = [];
  private lampProto: THREE.Object3D | null = null;
  private tallLampProto: THREE.Object3D | null = null;
  private lampsSpawned = false;
  private floorLampsSpawned = false;
  lampCount = 0;
  floorLampCount = 0;

  // Look-away haunted portraits & wet footprints
  private portraits: LookAwayPortrait[] = [];
  private normalPortraitTex: THREE.CanvasTexture;
  private scratchedPortraitTex: THREE.CanvasTexture;
  private footprintTex: THREE.CanvasTexture;

  // Irregular blood stain decals (batched into 4 InstancedMeshes total across 400+ decals)
  private bloodTextures: THREE.CanvasTexture[] = [];
  private bloodPlaneGeo = new THREE.PlaneGeometry(1, 1);
  private bloodMaterials: THREE.MeshLambertMaterial[] = [];
  private bloodBuckets: THREE.Matrix4[][] = [];
  bloodStainCount = 0;

  // Permanent Left-Hand Torch + Equipped Torch Lens (`torch_lens.glb`) & Rare Map Chest Pickup
  private tpvMountedLens: THREE.Object3D | null = null;
  private fpvMountedLens: THREE.Object3D | null = null;
  hasLensEquipped = false;
  lensRemainingSec = 0;
  private lensPickupMesh: THREE.Group | null = null;
  lensPickupActive = false;
  lensPickupPos: THREE.Vector3 | null = null;
  private lensRespawnCooldown = 0;
  private lastChestIndex = -1;
  private devTimerHud: HTMLElement | null = null;

  // HUD Clean Night Vignette Overlay (NO grain, NO chromatic splits)
  private fxRoot!: HTMLElement;
  private vignetteLayer!: HTMLElement;
  private lastFlashActiveState = false;

  private inventory: InventorySystem | null = null;

  constructor(
    scene: THREE.Scene,
    player: PlayerController,
    environment: CityEnvironment,
    collision: SpatialCollisionSystem,
    inventory?: InventorySystem
  ) {
    this.scene = scene;
    this.player = player;
    this.environment = environment;
    this.collision = collision;
    this.inventory = inventory ?? null;

    // Torch light: NO images, NO gobos, NO shadows; softly diffused edge cone
    this.player.flashlight.map = null;
    this.player.flashlight.castShadow = false;
    this.player.flashlight.angle = Math.PI / 5.0;
    this.player.flashlight.penumbra = 0.85;
    this.player.flashlight.distance = 52;
    this.player.flashlight.decay = 0.95;

    // 8 softly diffused flickering PointLights illuminating ONLY around active lamps
    for (let i = 0; i < 8; i++) {
      const pl = new THREE.PointLight(0xffcf88, 0, 7.4, 0.92);
      pl.castShadow = false;
      this.scene.add(pl);
      this.interiorLampLights.push(pl);
    }

    this.normalPortraitTex = this.createPortraitTexture(false);
    this.scratchedPortraitTex = this.createPortraitTexture(true);
    this.footprintTex = this.createWetFootprintsTexture();

    this.mountCleanNightOverlayDom();
    this.mountDevLensHud();
    this.buildPortraits();
    this.bloodTextures = this.createBloodStainTextures();
    this.bloodMaterials = this.bloodTextures.map(
      (tex) =>
        new THREE.MeshLambertMaterial({
          map: tex,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2
        })
    );
    this.placeBloodStainsEverywhere();
  }

  setCityMetas(metas: CityBuildingMeta[]) {
    this.cityMetas = metas;
    this.trySpawnInteriorCeilingLamps();
    this.trySpawnHouseFloorLamps();
  }

  setInteriorHouses(houses: { id: string; cx: number; cz: number; bounds: THREE.Box3 }[]) {
    this.interiorHouses = houses;
    this.trySpawnHouseFloorLamps();
  }

  setZombieManager(zm: ZombieManager) {
    this.zombieManager = zm;
  }

  /**
   * Loads `torch.glb` into the player's LEFT hand (TPV + FPV), `torch_lens.glb`, ceiling `lamp_02.glb`,
   * and standing house interior lamp `tall_lamp_2.glb`.
   */
  async initTorchAndLensAssets(loader: ModelLoader) {
    const [torchRes, lensRes, lampRes, tallLampRes] = await Promise.all([
      loader.loadById('prop_torch'),
      loader.loadById('prop_torch_lens'),
      loader.loadById('prop_lamp_02'),
      loader.loadById('prop_tall_lamp_2')
    ]);

    if (lampRes) {
      this.lampProto = lampRes.object;
      this.trySpawnInteriorCeilingLamps();
    }
    if (tallLampRes) {
      this.tallLampProto = tallLampRes.object;
      this.trySpawnHouseFloorLamps();
    }

    if (torchRes) {
      const box = new THREE.Box3().setFromObject(torchRes.object);
      const center = box.getCenter(new THREE.Vector3());

      const tpvTorch = new THREE.Group();
      const tMesh = torchRes.object.clone(true);
      tMesh.position.set(-center.x, -center.y, -center.z);
      // torch.glb already lies horizontal along Z; turn bezel forward (-Z) cleanly
      tMesh.rotation.set(0, Math.PI, 0);
      tpvTorch.add(tMesh);

      const fpvTorch = new THREE.Group();
      const fMesh = torchRes.object.clone(true);
      fMesh.position.set(-center.x, -center.y, -center.z);
      fMesh.rotation.set(0, Math.PI, 0);
      fpvTorch.add(fMesh);

      if (lensRes) {
        this.tpvMountedLens = lensRes.object.clone(true);
        this.tpvMountedLens.rotation.set(0, Math.PI / 2, 0);
        this.tpvMountedLens.position.set(0, 0, -0.11);
        this.tpvMountedLens.visible = false;
        tpvTorch.add(this.tpvMountedLens);

        this.fpvMountedLens = lensRes.object.clone(true);
        this.fpvMountedLens.rotation.set(0, Math.PI / 2, 0);
        this.fpvMountedLens.position.set(0, 0, -0.11);
        this.fpvMountedLens.visible = false;
        fpvTorch.add(this.fpvMountedLens);
      }

      this.player.attachLeftHandTorches(tpvTorch, fpvTorch);
    }

    if (lensRes) {
      this.createRareLensPickupObject(lensRes.object);
      // Place rare lens inside one randomly chosen supply chest on the map (removed immediately upon collection)
      this.spawnRareLensInRandomChest();
    }
    this.refreshDevTimerHud();
  }

  private createRareLensPickupObject(proto: THREE.Object3D) {
    const grp = new THREE.Group();
    const mesh = proto.clone(true);
    mesh.scale.setScalar(0.62);
    mesh.position.y = 0.14;
    grp.add(mesh);

    grp.visible = false;
    this.scene.add(grp);
    this.lensPickupMesh = grp;
  }

  /**
   * Randomly places `torch_lens.glb` at one chest location on the map (rare chest pickup).
   */
  spawnRareLensInRandomChest() {
    if (!this.lensPickupMesh || this.lensPickupActive) return;

    const chestSpots: THREE.Vector3[] = [
      new THREE.Vector3(TOWER_ALPHA_POS.x + 3.4, 0.58, TOWER_ALPHA_POS.z + 14.5), // Ground Spawn South Plaza Chest
      new THREE.Vector3(TOWER_ALPHA_POS.x + 8.2, 0.57, TOWER_ALPHA_POS.z + 27.0), // Armored Checkpoint East Chest
      new THREE.Vector3(TOWER_ALPHA_POS.x - 8.5, 0.57, TOWER_ALPHA_POS.z + 26.5), // Armored Checkpoint West Chest
      new THREE.Vector3(79.0, 0.58, 30.0),      // Hospital Courtyard Chest 1
      new THREE.Vector3(78.5, 0.58, 40.5),      // Hospital Courtyard Chest 2
      new THREE.Vector3(114.5, 0.86, -29.5),    // Police Armory Chest
      new THREE.Vector3(81.2, 0.58, -24.5),     // Police Courtyard Chest
      new THREE.Vector3(SCHOOL_POS.x - 14.0, 0.58, SCHOOL_POS.z + 21.5), // School Campus Crate
      new THREE.Vector3(-52.5, 0.58, 22.0),     // Commercial Ave Crate
      new THREE.Vector3(-52.5, 0.58, 62.5),     // 2BHK Neighborhood Crate
      new THREE.Vector3(56.0, 0.58, -78.0),     // Northeast Street Crate
      new THREE.Vector3(34.0, 0.58, 9.5),       // East Road Crate
      new THREE.Vector3(13.0, 0.58, -50.0)      // North Avenue Crate
    ];

    let idx = Math.floor(Math.random() * chestSpots.length);
    if (idx === this.lastChestIndex) {
      idx = (idx + 3) % chestSpots.length;
    }
    this.lastChestIndex = idx;

    const spot = chestSpots[idx].clone();
    this.lensPickupPos = spot;
    this.lensPickupMesh.position.copy(spot);
    this.lensPickupMesh.visible = true;
    this.lensPickupActive = true;
  }

  private collectTorchLens() {
    if (!this.lensPickupActive || !this.lensPickupMesh) return;
    this.lensPickupActive = false;
    this.lensPickupMesh.visible = false;
    this.lensPickupPos = null;

    // Register Torch Lens in Inventory; upgraded beam is active whenever Torch Lens is in inventory
    this.inventory?.addItem('torch_lens', 1);
    this.hasLensEquipped = true;
    this.lensRemainingSec = LENS_DURATION_SEC;
    if (this.tpvMountedLens) this.tpvMountedLens.visible = true;
    if (this.fpvMountedLens) this.fpvMountedLens.visible = true;

    // Rare respawn cooldown starts only after current lens expires
    this.lensRespawnCooldown = 55 + Math.random() * 45;
    this.player.playProceduralTone('reload');
    this.refreshDevTimerHud();
  }

  checkInsideBuilding(pos: THREE.Vector3): boolean {
    const x = pos.x;
    const y = pos.y;
    const z = pos.z;

    if (Math.abs(x - TOWER_ALPHA_POS.x) < 12.2 && Math.abs(z - TOWER_ALPHA_POS.z) < 12.2 && y >= 0.0 && y < 34.6) return true;
    if (x >= 84.0 && x <= 126.2 && z >= 19.0 && z <= 51.0 && y < 8.4) return true;
    if (Math.abs(x - SCHOOL_POS.x) < 25.0 && Math.abs(z - SCHOOL_POS.z) < 18.0 && y < 8.3) return true;
    if (x >= 87.0 && x <= 123.0 && z >= -49.0 && z <= -21.0 && y < 8.1) return true;
    if (x >= -94.0 && x <= -76.0 && z >= 53.0 && z <= 67.0 && y < 3.6) return true;

    for (const h of this.interiorHouses) {
      if (h.id === 'abandoned_house') {
        if (x >= -127.0 && x <= -116.5 && z >= 20.2 && z <= 27.6 && y < 8.8) return true;
      } else if (
        x >= h.bounds.min.x + 0.35 &&
        x <= h.bounds.max.x - 0.35 &&
        z >= h.bounds.min.z + 0.35 &&
        z <= h.bounds.max.z - 0.35 &&
        y < h.bounds.max.y - 0.35
      ) {
        return true;
      }
    }

    for (const m of this.cityMetas) {
      if (x >= m.minX + 0.25 && x <= m.maxX - 0.25 && z >= m.minZ + 0.25 && z <= m.maxZ - 0.25) {
        if (y < m.floors * m.floorHeight - 0.25) return true;
      }
    }

    return false;
  }

  private createBloodStainTextures(): THREE.CanvasTexture[] {
    const textures: THREE.CanvasTexture[] = [];

    const makeCanvas = (drawFn: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, 256, 256);
      drawFn(ctx);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      return tex;
    };

    textures.push(
      makeCanvas((ctx) => {
        ctx.fillStyle = 'rgba(54, 4, 6, 0.92)';
        ctx.beginPath();
        const pts = 18;
        for (let i = 0; i < pts; i++) {
          const a = (i / pts) * Math.PI * 2;
          const r = 42 + ((i * 37) % 48) + Math.sin(a * 3) * 16;
          const px = 128 + Math.cos(a) * r;
          const py = 128 + Math.sin(a) * r * 0.85;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fill();

        for (let d = 0; d < 16; d++) {
          const a = d * 0.42;
          const dist = 78 + (d % 5) * 11;
          ctx.fillStyle = 'rgba(48, 3, 5, 0.82)';
          ctx.beginPath();
          ctx.ellipse(128 + Math.cos(a) * dist, 128 + Math.sin(a) * dist, 3 + (d % 5), 2 + (d % 3), a, 0, Math.PI * 2);
          ctx.fill();
        }
      })
    );

    textures.push(
      makeCanvas((ctx) => {
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(58, 5, 7, 0.88)';
        ctx.lineWidth = 26;
        ctx.beginPath();
        ctx.moveTo(34, 188);
        ctx.bezierCurveTo(68, 92, 165, 160, 218, 52);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(82, 8, 11, 0.82)';
        ctx.lineWidth = 11;
        ctx.beginPath();
        ctx.moveTo(46, 202);
        ctx.quadraticCurveTo(120, 128, 224, 74);
        ctx.stroke();
      })
    );

    textures.push(
      makeCanvas((ctx) => {
        const lobes = [
          { x: 128, y: 128, rx: 56, ry: 44, rot: 0.4, col: 'rgba(52, 4, 6, 0.92)' },
          { x: 98, y: 112, rx: 32, ry: 22, rot: -0.6, col: 'rgba(68, 6, 9, 0.86)' },
          { x: 162, y: 146, rx: 34, ry: 20, rot: 0.8, col: 'rgba(42, 3, 5, 0.88)' },
          { x: 124, y: 162, rx: 24, ry: 18, rot: 0.2, col: 'rgba(78, 8, 11, 0.82)' }
        ];
        for (const l of lobes) {
          ctx.fillStyle = l.col;
          ctx.beginPath();
          ctx.ellipse(l.x, l.y, l.rx, l.ry, l.rot, 0, Math.PI * 2);
          ctx.fill();
        }
      })
    );

    textures.push(
      makeCanvas((ctx) => {
        for (let i = 0; i < 24; i++) {
          const a = i * 1.37;
          const dist = (i % 6) * 14 + 8;
          const x = 128 + Math.cos(a) * dist;
          const y = 128 + Math.sin(a) * dist;
          ctx.fillStyle = i % 2 === 0 ? 'rgba(48, 3, 5, 0.88)' : 'rgba(76, 6, 9, 0.80)';
          ctx.beginPath();
          ctx.ellipse(x, y, 8 + (i % 12), 5 + (i % 8), a, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.strokeStyle = 'rgba(40, 2, 4, 0.88)';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.arc(128, 128, 66, 0.2, 1.9);
        ctx.stroke();
      })
    );

    return textures;
  }

  private addBloodDecal(x: number, y: number, z: number, sizeX: number, sizeZ: number, rotY: number, tiltX = 0, texIdx?: number) {
    const idx = texIdx ?? (this.bloodStainCount % this.bloodMaterials.length);
    while (this.bloodBuckets.length <= idx) this.bloodBuckets.push([]);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2 + tiltX, 0, rotY, 'XYZ'));
    const mat4 = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sizeX, sizeZ, 1));
    this.bloodBuckets[idx].push(mat4);
    this.bloodStainCount++;
  }

  private placeBloodStainsEverywhere() {
    // 1. Key intersections, crosswalks, plazas, campuses & residential yards (64 decals)
    const groundStains: [number, number, number, number][] = [
      // Tower Alpha Courtyard & Approach
      [TOWER_ALPHA_POS.x - 1.8, 0.23, TOWER_ALPHA_POS.z + 18.2, 2.2],
      [TOWER_ALPHA_POS.x + 2.6, 0.23, TOWER_ALPHA_POS.z + 20.5, 1.7],
      [TOWER_ALPHA_POS.x - 5.2, 0.23, TOWER_ALPHA_POS.z + 22.0, 2.5],
      [TOWER_ALPHA_POS.x + 0.4, 0.23, TOWER_ALPHA_POS.z + 24.5, 1.9],
      [TOWER_ALPHA_POS.x + 7.8, 0.23, TOWER_ALPHA_POS.z + 14.5, 1.5],
      [TOWER_ALPHA_POS.x - 8.5, 0.23, TOWER_ALPHA_POS.z + 13.8, 1.8],
      [TOWER_ALPHA_POS.x - 2.4, 0.23, TOWER_ALPHA_POS.z + 27.5, 2.6],
      [TOWER_ALPHA_POS.x + 6.4, 0.23, TOWER_ALPHA_POS.z + 27.0, 2.1],
      // Grand Central & Central Metro Core Intersection
      [-15.0, 0.214, 2.2, 2.4],
      [15.0, 0.214, -2.8, 2.1],
      [-5.5, 0.214, 5.2, 2.7],
      [6.2, 0.214, -4.6, 2.3],
      [-1.8, 0.214, -9.8, 1.9],
      [4.5, 0.214, 11.2, 2.2],
      [-2.5, 0.214, -18.5, 2.3],
      [4.0, 0.214, -27.5, 1.8],
      [1.2, 0.214, 42.0, 2.6],
      [-4.2, 0.214, 58.0, 2.0],
      [3.5, 0.214, -48.0, 2.4],
      [-3.8, 0.214, -74.0, 1.9],
      [-2.1, 0.214, 88.0, 2.5],
      [3.9, 0.214, 112.0, 2.2],
      [-4.4, 0.214, -96.0, 2.1],
      [2.8, 0.214, -126.0, 2.4],
      // Central Metro East/West Corridors & Crossings
      [26.0, 0.214, -1.5, 2.2],
      [48.0, 0.214, 3.2, 2.5],
      [68.5, 0.214, -2.4, 2.3],
      [88.0, 0.214, 2.8, 2.0],
      [-28.0, 0.214, 1.8, 2.0],
      [-46.0, 0.214, -3.5, 2.4],
      [-60.8, 0.214, -2.1, 2.5],
      [-84.0, 0.214, 3.1, 2.2],
      [-108.0, 0.214, -2.6, 2.6],
      // Hospital & Police Civic Parkway
      [76.0, 0.228, 29.0, 2.0],
      [80.2, 0.23, 35.0, 1.7],
      [84.5, 0.23, 31.8, 2.4],
      [71.8, 0.214, 38.5, 2.1],
      [75.5, 0.228, -34.0, 2.3],
      [83.0, 0.23, -36.5, 1.8],
      [79.2, 0.228, -26.5, 2.1],
      [69.0, 0.214, 14.0, 2.2],
      [71.0, 0.214, -18.0, 1.9],
      [68.4, 0.214, 58.0, 2.3],
      [71.6, 0.214, -66.0, 2.0],
      // Commercial Ave & Residential Entrances
      [-60.5, 0.214, 18.0, 2.1],
      [-62.0, 0.214, 56.0, 2.3],
      [-76.0, 0.23, 64.0, 1.8],
      [-61.4, 0.214, -28.0, 2.4],
      [-58.8, 0.214, -52.0, 2.0],
      [-82.0, 0.22, -32.0, 2.2],
      [-104.0, 0.22, 56.0, 2.0],
      [-106.0, 0.22, 96.0, 1.9],
      [-72.0, 0.22, 26.0, 2.1],
      [-14.0, 0.22, 134.0, 2.3],
      // School Campus Drive & School Approach
      [0.0, 0.214, -112.0, 2.7],
      [-14.0, 0.214, -108.0, 1.8],
      [18.0, 0.214, -111.0, 2.1],
      [-48.0, 0.214, -109.2, 2.3],
      [-78.0, 0.214, -111.4, 2.5],
      [TOWER_ALPHA_POS.x - 4.0, 0.214, -110.2, 2.4],
      [SCHOOL_POS.x + 2.5, 0.228, SCHOOL_POS.z + 18.5, 2.6],
      [SCHOOL_POS.x - 5.8, 0.228, SCHOOL_POS.z + 20.5, 2.2],
      // South Highway Blvd
      [-24.0, 0.214, 138.0, 2.8],
      [32.0, 0.214, 141.0, 2.4]
    ];

    for (let i = 0; i < groundStains.length; i++) {
      const [x, y, z, sz] = groundStains[i];
      this.addBloodDecal(x, y, z, sz, sz * (0.75 + (i % 3) * 0.22), i * 1.15);
    }

    // 2. Dense procedural blood trail network across all 6 paved avenues & sidewalks (240 decals)
    const avenues: { ax: number; az: number; ns: boolean; roadHalf: number; sidewalkEdge: number; minAlong: number; maxAlong: number }[] = [
      { ax: 0, az: 0, ns: true, roadHalf: 6.5, sidewalkEdge: 9.2, minAlong: -185, maxAlong: 185 },
      { ax: 0, az: 0, ns: false, roadHalf: 6.5, sidewalkEdge: 9.2, minAlong: -185, maxAlong: 185 },
      { ax: 70, az: 0, ns: true, roadHalf: 4.8, sidewalkEdge: 6.8, minAlong: -130, maxAlong: 130 },
      { ax: -60, az: 0, ns: true, roadHalf: 4.8, sidewalkEdge: 6.8, minAlong: -130, maxAlong: 130 },
      { ax: -15, az: -110, ns: false, roadHalf: 4.8, sidewalkEdge: 6.8, minAlong: -134, maxAlong: 134 },
      { ax: 0, az: 140, ns: false, roadHalf: 8.2, sidewalkEdge: 10.6, minAlong: -185, maxAlong: 185 }
    ];
    for (let i = 0; i < 240; i++) {
      const av = avenues[i % avenues.length];
      const u = ((i * 0.61803398875) % 1);
      const v = ((i * 0.38196601125 + 0.17) % 1);
      const offsetAlong = av.minAlong + u * (av.maxAlong - av.minAlong);
      const sideOffset = (v * 2 - 1) * av.sidewalkEdge;
      const sx = av.ns ? av.ax + sideOffset : av.ax + offsetAlong;
      const sz = av.ns ? av.az + offsetAlong : av.az + sideOffset;
      const isSidewalk = Math.abs(sideOffset) > av.roadHalf;
      const w = 1.05 + (i % 5) * 0.36;
      const h = 0.88 + (i % 4) * 0.42;
      this.addBloodDecal(sx, isSidewalk ? 0.228 : 0.214, sz, w, h, i * 0.77);
    }

    // 3. Police Cruisers: hood, roof, driver-side road pool & rear trail across all 8 cruisers (32 decals)
    const policeCars: [number, number, number, number][] = [
      [79, 0.22, -29, -Math.PI / 2 + 0.18],
      [79, 0.22, -41, -Math.PI / 2 - 0.12],
      [TOWER_ALPHA_POS.x + 4.2, 0.225, TOWER_ALPHA_POS.z + 18.5, 0.55],
      [-5.2, 0.212, -24.0, 0.28],
      [71.0, 0.212, 19.0, -0.32],
      [-61.5, 0.212, 62.0, 0.15],
      [32.0, 0.212, 2.8, -Math.PI / 2 + 0.12],
      [-32.0, 0.212, -2.8, Math.PI / 2 - 0.14]
    ];
    for (let i = 0; i < policeCars.length; i++) {
      const [px, py, pz, rot] = policeCars[i];
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      this.addBloodDecal(px + cosR * 1.45, py + 0.90, pz - sinR * 1.45, 1.25, 1.05, rot + 0.4, -0.06);
      this.addBloodDecal(px - cosR * 0.25, py + 1.41, pz + sinR * 0.25, 1.15, 0.92, rot - 0.3);
      this.addBloodDecal(px - sinR * 1.38, py + 0.008, pz - cosR * 1.38, 2.1, 1.7, rot + 1.1);
      this.addBloodDecal(px - cosR * 2.55 + sinR * 0.65, py + 0.008, pz + sinR * 2.55 + cosR * 0.65, 1.8, 1.35, rot + 0.7);
    }

    // 4. Abandoned Civilian Cars across the map: hood + driver road splatter + rear smear across all 10 cars (30 decals)
    const civilianCars: [number, number, number][] = [
      [-3.5, -26, 0.22],
      [3.8, -55, Math.PI - 0.15],
      [-24, 3.2, Math.PI / 2 + 0.3],
      [26, -3.5, -Math.PI / 2 - 0.1],
      [73, 26, 0.4],
      [74, 44, Math.PI - 0.25],
      [-62, 42, 0.12],
      [-57, -15, Math.PI + 0.3],
      [-12, -112, Math.PI / 2 - 0.2],
      [18, 138, -Math.PI / 2 + 0.2]
    ];
    for (let i = 0; i < civilianCars.length; i++) {
      const [cx, cz, rot] = civilianCars[i];
      const cosR = Math.cos(rot);
      const sinR = Math.sin(rot);
      this.addBloodDecal(cx + cosR * 1.3, 0.212 + 0.86, cz - sinR * 1.3, 1.15, 0.95, rot + 0.5, -0.05);
      this.addBloodDecal(cx - sinR * 1.45, 0.218, cz - cosR * 1.45, 2.0, 1.55, rot + 0.9);
      this.addBloodDecal(cx - cosR * 2.4, 0.218, cz + sinR * 2.4, 1.75, 1.3, rot - 0.4);
    }

    // 5. Armored Tank & Humvees (9 decals)
    this.addBloodDecal(TOWER_ALPHA_POS.x + 5.2, 0.225 + 1.82, TOWER_ALPHA_POS.z + 25.0, 1.45, 1.2, 0.4);
    this.addBloodDecal(TOWER_ALPHA_POS.x + 3.4, 0.23, TOWER_ALPHA_POS.z + 24.2, 2.1, 1.65, 0.8);
    this.addBloodDecal(TOWER_ALPHA_POS.x + 6.9, 0.23, TOWER_ALPHA_POS.z + 26.8, 1.85, 1.45, -0.5);
    this.addBloodDecal(69.0, 0.212 + 1.82, 6.0, 1.35, 1.15, 1.2);
    this.addBloodDecal(70.8, 0.218, 4.4, 2.0, 1.6, 0.35);
    this.addBloodDecal(67.1, 0.218, 7.6, 1.8, 1.4, -0.9);
    this.addBloodDecal(TOWER_ALPHA_POS.x - 4.8, 0.225 + 1.68, TOWER_ALPHA_POS.z + 26.0, 1.9, 1.55, 0.25);
    this.addBloodDecal(TOWER_ALPHA_POS.x - 7.1, 0.23, TOWER_ALPHA_POS.z + 24.2, 2.2, 1.75, 1.15);
    this.addBloodDecal(TOWER_ALPHA_POS.x - 2.6, 0.23, TOWER_ALPHA_POS.z + 28.4, 1.95, 1.5, -0.7);

    // 6. Building & House Interior Horror Blood Pools & Drag Smears (36 decals)
    const interiorStains: [number, number, number, number][] = [
      // City Buildings
      [98.0, 0.52, 34.0, 2.2], [105.0, 0.52, 29.0, 1.8], [110.5, 0.52, 41.0, 2.0], [102.0, 0.52, 45.0, 1.7], // Hospital F1
      [100.0, 0.52, -32.0, 2.1], [107.0, 0.52, -37.0, 1.9], [112.0, 0.52, -29.5, 1.7], [97.5, 0.52, -40.0, 2.0], // Police Station F1
      [SCHOOL_POS.x - 3.5, 0.52, SCHOOL_POS.z + 1.5, 2.3], [SCHOOL_POS.x + 4.0, 0.52, SCHOOL_POS.z - 2.0, 2.0], [SCHOOL_POS.x - 9.0, 0.52, SCHOOL_POS.z - 3.0, 1.8], [SCHOOL_POS.x + 8.5, 0.52, SCHOOL_POS.z + 3.0, 1.9], // School Hall
      [TOWER_ALPHA_POS.x - 2.5, 0.52, TOWER_ALPHA_POS.z + 2.0, 2.4], [TOWER_ALPHA_POS.x + 3.2, 0.52, TOWER_ALPHA_POS.z - 3.0, 2.0], [TOWER_ALPHA_POS.x - 6.0, 0.52, TOWER_ALPHA_POS.z - 4.5, 1.8], [TOWER_ALPHA_POS.x + 6.5, 0.52, TOWER_ALPHA_POS.z + 4.0, 2.1], // Tower Alpha Lobby
      // All 5 Houses
      [-93.2, 0.52, -35.8, 1.7], [-96.4, 0.52, -38.5, 1.5], [-91.5, 0.52, -32.8, 1.4], [-97.8, 0.52, -34.2, 1.6], // 2BHK House
      [-117.5, 1.24, 55.8, 1.6], [-115.2, 1.24, 60.4, 1.8], [-119.5, 1.24, 59.0, 1.5], [-113.4, 1.24, 54.6, 1.4], // West Residence A
      [-85.0, 2.62, 23.8, 1.6], [-83.2, 2.62, 27.6, 1.7], [-86.8, 2.62, 27.2, 1.4], [-82.5, 2.62, 22.8, 1.5], // West Residence B
      [-15.2, 0.47, 152.5, 1.7], [-12.4, 0.47, 155.8, 1.8], [-16.5, 4.04, 154.0, 1.5], [-13.0, 4.04, 151.5, 1.6], // Abandoned House F1 & F2
      [-120.2, 0.71, 95.5, 1.6], [-118.4, 0.71, 93.2, 1.8], [-121.0, 0.71, 98.4, 1.5], [-117.2, 0.71, 97.6, 1.7]  // Living Room Suite
    ];
    for (let i = 0; i < interiorStains.length; i++) {
      const [ix, iy, iz, isz] = interiorStains[i];
      this.addBloodDecal(ix, iy, iz, isz, isz * (0.72 + (i % 3) * 0.2), i * 1.33);
    }

    // Batch all 411 blood decals into 4 single-draw-call InstancedMeshes
    for (let idx = 0; idx < this.bloodBuckets.length; idx++) {
      const list = this.bloodBuckets[idx];
      if (list.length === 0) continue;
      const im = new THREE.InstancedMesh(this.bloodPlaneGeo, this.bloodMaterials[idx], list.length);
      im.frustumCulled = false;
      for (let k = 0; k < list.length; k++) im.setMatrixAt(k, list[k]);
      im.instanceMatrix.needsUpdate = true;
      this.scene.add(im);
    }
    this.bloodBuckets = [];
  }

  private mountCleanNightOverlayDom() {
    if (document.getElementById('horror-post-fx')) return;

    const root = document.createElement('div');
    root.id = 'horror-post-fx';
    root.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:40;display:none;overflow:hidden;';

    // Clean peripheral dark vignette ONLY (no film grain, no blurred haze, clear black night!)
    const vig = document.createElement('div');
    vig.id = 'horror-vignette-layer';
    vig.style.cssText =
      'position:absolute;inset:0;background:radial-gradient(circle at center, rgba(0,0,0,0) 54%, rgba(0,0,0,0.45) 92%, rgba(0,0,0,0.72) 100%);';
    root.appendChild(vig);

    document.body.appendChild(root);
    this.fxRoot = root;
    this.vignetteLayer = vig;
  }

  private mountDevLensHud() {
    if (document.getElementById('torch-lens-hud')) return;
    const div = document.createElement('div');
    div.id = 'torch-lens-hud';
    div.style.cssText =
      'position:fixed;bottom:118px;left:50%;transform:translateX(-50%);padding:4px 10px;border-radius:0;' +
      'background:rgba(11,16,8,0.90);border:2px solid #536434;color:#b5d477;' +
      'font-family:"Silkscreen",monospace;font-size:10px;z-index:998;pointer-events:none;white-space:nowrap;';
    document.body.appendChild(div);
    this.devTimerHud = div;
  }

  private refreshDevTimerHud() {
    if (!this.devTimerHud) return;
    if (this.hasLensEquipped && this.lensRemainingSec > 0) {
      const m = Math.floor(this.lensRemainingSec / 60);
      const s = Math.floor(this.lensRemainingSec % 60);
      const timeStr = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      const stateTag = this.player.flashlightOn ? 'ACTIVE (LASER)' : 'EQUIPPED (TORCH OFF)';
      this.devTimerHud.style.color = this.lensRemainingSec < 45 ? '#d98a4a' : '#8ab4f8';
      this.devTimerHud.innerText = `Torch Lens: ${stateTag} — ${timeStr}`;
    } else if (this.lensPickupActive && this.lensPickupPos) {
      const cx = Math.round(this.lensPickupPos.x);
      const cz = Math.round(this.lensPickupPos.z);
      this.devTimerHud.style.color = '#7c8796';
      this.devTimerHud.innerText = `Torch Lens: Rare Chest Spawn @ (${cx}, ${cz})`;
    } else {
      this.devTimerHud.style.color = '#6c7685';
      this.devTimerHud.innerText = 'Torch Lens: Expired / Waiting Rare Spawn';
    }
  }

  /**
   * Probes straight UP from floorY+1.2m via SpatialCollisionSystem so lamps ONLY spawn
   * where a solid ceiling exists, anchored flush at ceilingHit.point.y.
   */
  private addHangingCeilingLamp(x: number, approxFloorY: number, z: number, heightScale = 1.0) {
    if (!this.lampProto) return;
    const hit = this.collision.raycastWorld(
      new THREE.Vector3(x, approxFloorY + 1.25, z),
      new THREE.Vector3(0, 1, 0),
      4.5
    );
    // Reject if open sky, open stairwell cutout, or ceiling too low (<2.15m above floor)
    if (!hit || hit.point.y - approxFloorY < 2.15) return;

    const ceilingY = hit.point.y;
    // Verify horizontal clearance around lamp at hanging height so it never clips into dividing walls
    const checkY = ceilingY - 0.55;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const wHit = this.collision.raycastWorld(
        new THREE.Vector3(x, checkY, z),
        new THREE.Vector3(dx, 0, dz),
        0.75
      );
      if (wHit) return;
    }

    const pivot = new THREE.Group();
    pivot.position.set(x, ceilingY, z);

    const lampWrapper = new THREE.Group();
    const clone = this.lampProto.clone(true);
    lampWrapper.add(clone);
    lampWrapper.scale.setScalar(heightScale);
    lampWrapper.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(lampWrapper);
    // Anchor top mounting plate (box.max.y) flush at pivot origin (y = 0 -> ceiling underside)
    lampWrapper.position.y -= box.max.y;

    const mats: THREE.MeshLambertMaterial[] = [];
    clone.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        const cloneMat = (m: THREE.Material) => {
          const lm = m.clone() as THREE.MeshLambertMaterial;
          lm.emissive = new THREE.Color(0xffd28a);
          lm.emissiveIntensity = 0.85;
          mats.push(lm);
          return lm;
        };
        if (Array.isArray(child.material)) child.material = child.material.map(cloneMat);
        else child.material = cloneMat(child.material);
      }
    });

    pivot.add(lampWrapper);
    this.scene.add(pivot);

    const idx = this.fixtures.length;
    this.fixtures.push({
      kind: 'ceiling',
      pivot,
      bulbMesh: lampWrapper,
      mats,
      shadeMats: [],
      worldPos: new THREE.Vector3(x, ceilingY - 0.65 * heightScale, z),
      phase: idx * 1.93,
      swingSpeed: 1.65 + (idx % 4) * 0.22,
      baseIntensity: 1.75,
      flickerMode: 'calm',
      modeEndTime: 0.5 + Math.random() * 4.5,
      nextStepTime: 0,
      stepFactor: 1.0
    });
    this.lampCount = this.fixtures.filter((f) => f.kind === 'ceiling').length;
  }

  private addHouseFloorLamp(candidateX: number, approxFloorY: number, candidateZ: number, maxHeight = 1.68) {
    if (!this.tallLampProto) return;

    const offsets: [number, number][] = [
      [0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3],
      [0.45, 0.45], [-0.45, 0.45], [0.45, -0.45], [-0.45, -0.45]
    ];

    let chosenX = candidateX;
    let chosenZ = candidateZ;
    let floorY = approxFloorY;
    let ceilingY = approxFloorY + 2.6;
    let validSpot = false;

    for (const [ox, oz] of offsets) {
      const tx = candidateX + ox;
      const tz = candidateZ + oz;
      const flHit = this.collision.raycastWorld(
        new THREE.Vector3(tx, approxFloorY + 0.7, tz),
        new THREE.Vector3(0, -1, 0),
        1.3
      );
      if (!flHit || Math.abs(flHit.point.y - approxFloorY) > 0.45) continue;

      const fy = flHit.point.y;
      const ceilHit = this.collision.raycastWorld(
        new THREE.Vector3(tx, fy + 1.0, tz),
        new THREE.Vector3(0, 1, 0),
        5.5
      );
      if (!ceilHit || ceilHit.point.y - fy < 1.9) continue;

      let blocked = false;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const w1 = this.collision.raycastWorld(new THREE.Vector3(tx, fy + 0.55, tz), new THREE.Vector3(dx, 0, dz), 0.44);
        const w2 = this.collision.raycastWorld(new THREE.Vector3(tx, fy + 1.3, tz), new THREE.Vector3(dx, 0, dz), 0.44);
        if (w1 || w2) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        chosenX = tx;
        chosenZ = tz;
        floorY = fy;
        ceilingY = ceilHit.point.y;
        validSpot = true;
        break;
      }
    }

    if (!validSpot) return;

    const roomH = ceilingY - floorY;
    const desiredH = Math.min(maxHeight, Math.max(1.28, roomH * 0.68));
    const clone = this.tallLampProto.clone(true);
    clone.updateMatrixWorld(true);
    const protoBox = new THREE.Box3().setFromObject(clone);
    const protoH = Math.max(0.2, protoBox.max.y - protoBox.min.y);
    const scaleFactor = desiredH / protoH;
    clone.scale.multiplyScalar(scaleFactor);
    clone.position.set(chosenX, 0, chosenZ);
    clone.updateMatrixWorld(true);
    const placedBox = new THREE.Box3().setFromObject(clone);
    clone.position.y += floorY - placedBox.min.y;

    const bulbMats: THREE.MeshLambertMaterial[] = [];
    const shadeMats: THREE.MeshLambertMaterial[] = [];
    clone.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        child.castShadow = false;
        child.receiveShadow = false;
        const mapMat = (m: THREE.Material) => {
          const lm = m.clone() as THREE.MeshLambertMaterial;
          if (/lamp_light/i.test(m.name)) {
            lm.color.setHex(0xffe1ad);
            lm.emissive.setHex(0xffc978);
            lm.emissiveIntensity = 1.25;
            bulbMats.push(lm);
          } else if (/lamp_head/i.test(m.name)) {
            lm.emissive.setHex(0xb87836);
            lm.emissiveIntensity = 0.25;
            shadeMats.push(lm);
          }
          return lm;
        };
        if (Array.isArray(child.material)) child.material = child.material.map(mapMat);
        else child.material = mapMat(child.material);
      }
    });

    const holder = new THREE.Group();
    holder.add(clone);
    this.scene.add(holder);

    // Compact base collider so players cannot clip straight through standing house lamps
    this.collision.addAABB(
      new THREE.Box3(
        new THREE.Vector3(chosenX - 0.2, floorY, chosenZ - 0.2),
        new THREE.Vector3(chosenX + 0.2, floorY + desiredH, chosenZ + 0.2)
      ),
      'house_tall_lamp'
    );

    const bulbCenter = new THREE.Object3D();
    bulbCenter.position.set(chosenX, floorY + desiredH * 0.84, chosenZ);
    this.scene.add(bulbCenter);

    const idx = this.fixtures.length;
    this.fixtures.push({
      kind: 'floor',
      pivot: holder,
      bulbMesh: bulbCenter,
      mats: bulbMats,
      shadeMats,
      worldPos: bulbCenter.position.clone(),
      phase: idx * 2.17,
      swingSpeed: 0,
      baseIntensity: 1.95,
      flickerMode: idx % 2 === 0 ? 'glitch' : 'calm',
      modeEndTime: 0.4 + Math.random() * 3.8,
      nextStepTime: 0,
      stepFactor: 1.0
    });
    this.floorLampCount = this.fixtures.filter((f) => f.kind === 'floor').length;
  }

  private trySpawnHouseFloorLamps() {
    if (this.floorLampsSpawned || !this.tallLampProto || this.interiorHouses.length === 0) return;
    this.floorLampsSpawned = true;

    // Verified open floor corners/rooms across all 5 houses (`tall_lamp_2.glb`)
    const houseLampSpots: [number, number, number, number][] = [
      // 1. Suburban 2BHK House (-85, 60)
      [-92.6, 0.45, 61.2, 1.68],   // Living Room NW corner beside sofa
      [-86.9, 0.45, 58.5, 1.68],   // Master Bedroom corner
      // 2. West Residence A (`realistic_house_with_interior`, -116, 58, ceilH ~2.35m)
      [-119.2, 1.22, 61.6, 1.54],  // SW interior room corner (clear of doorways)
      [-113.8, 1.22, 59.8, 1.54],  // East room
      // 3. West Residence B (`house_with_interior`, -85, 26, ceilH ~3.4m)
      [-86.4, 2.60, 22.2, 1.68],   // South lounge
      [-83.4, 2.60, 29.4, 1.68],   // NE main interior
      // 4. Abandoned House (`abandoned_house`, -124, 24, F1 + F2)
      [-117.4, 0.92, 23.1, 1.65],  // F1 East room
      [-118.0, 4.05, 22.5, 1.68],  // F2 Upstairs bedroom
      // 5. Living Room Suite (`living_room_suite`, -115, 95, ceilH ~2.22m)
      [-120.3, 0.69, 91.2, 1.46],  // Back NW lounge corner (keeps kitchen aisle clear)
      [-110.1, 0.58, 95.4, 1.46]   // East suite corner
    ];

    for (const [x, fy, z, maxH] of houseLampSpots) {
      this.addHouseFloorLamp(x, fy, z, maxH);
    }
  }

  private trySpawnInteriorCeilingLamps() {
    if (this.lampsSpawned || !this.lampProto || this.cityMetas.length === 0) return;
    this.lampsSpawned = true;

    // 1. Tower Alpha — Lobby + Floors 1..4 (floor bases: 0.2, 3.8, 7.4, 11.0, 14.6)
    for (const fy of [0.25, 3.85, 7.45, 11.05]) {
      this.addHangingCeilingLamp(TOWER_ALPHA_POS.x - 3.0, fy, TOWER_ALPHA_POS.z - 3.5, 0.9);
      if (fy < 4.0) this.addHangingCeilingLamp(TOWER_ALPHA_POS.x - 3.0, fy, TOWER_ALPHA_POS.z + 4.0, 0.9);
    }

    // 2. Metro General Hospital (105, 35) — Ground Floor (0.25) & Floor 2 (4.45)
    for (const [x, fy, z] of [
      [96, 0.25, 35], [106, 0.25, 35], [116, 0.25, 35],
      [96, 4.45, 35], [108, 4.45, 35]
    ]) this.addHangingCeilingLamp(x, fy, z, 0.95);

    // 3. Metro District Police Precinct (105, -35) — Ground (0.25) & Floor 2 (4.25)
    for (const [x, fy, z] of [
      [96, 0.25, -35], [106, 0.25, -35], [114, 0.25, -35],
      [100, 4.25, -35], [112, 4.25, -35]
    ]) this.addHangingCeilingLamp(x, fy, z, 0.9);

    // 4. Civic Central Academy / School — Central Hallway & Classrooms
    const sx = SCHOOL_POS.x;
    const sz = SCHOOL_POS.z;
    for (const [lx, fy, lz] of [
      [0, 0.25, 11], [0, 0.25, 2], [-14, 0.25, 8], [14, 0.25, 8],
      [0, 4.25, 2], [-12, 4.25, -5], [12, 4.25, -5]
    ]) this.addHangingCeilingLamp(sx + lx, fy, sz + lz, 0.9);

    // 5. Suburban 2BHK House (-85, 60, floorY=0.45) — clear of ceiling fans (-90, 63.5 & -90, 56)
    this.addHangingCeilingLamp(-87.2, 0.45, 63.5, 0.68); // Living Room
    this.addHangingCeilingLamp(-80.5, 0.45, 63.5, 0.68); // Kitchen
    this.addHangingCeilingLamp(-87.5, 0.45, 56.5, 0.68); // Master Bedroom
    this.addHangingCeilingLamp(-80.5, 0.45, 56.5, 0.68); // Second Bedroom

    // 6. Abandoned 2-Story House (-121.1, 24.0) — Ground (0.92) & Floor 2 (4.05)
    this.addHangingCeilingLamp(-123.5, 0.92, 24.0, 0.68);
    this.addHangingCeilingLamp(-118.9, 0.92, 23.0, 0.68);
    this.addHangingCeilingLamp(-123.1, 4.05, 24.0, 0.68);

    // 7. Walkable GLB Houses — verified exact open-room floor/ceiling coordinates
    this.addHangingCeilingLamp(-118.3, 1.22, 57.5, 0.55); // West Residence A
    this.addHangingCeilingLamp(-88.0, 2.36, 28.4, 0.75);  // West Residence B Main Interior
    this.addHangingCeilingLamp(-114.2, 0.58, 97.3, 0.50); // Living Suite

    // 8. Walkable City Buildings (`cityMetas`) — North/South room bays clear of z=cz dividing wall
    for (const m of this.cityMetas) {
      const cx = (m.minX + m.maxX) * 0.5 - 1.6;
      const cz = (m.minZ + m.maxZ) * 0.5;
      this.addHangingCeilingLamp(cx, 0.25, cz - 3.2, 0.85);
      this.addHangingCeilingLamp(cx, 0.25, cz + 3.2, 0.85);
      if (m.floors >= 2) {
        this.addHangingCeilingLamp(cx, 0.25 + m.floorHeight, cz - 3.2, 0.85);
      }
    }
  }

  private buildPortraits() {

    const portraitPlacements: { x: number; y: number; z: number; rotY: number }[] = [
      { x: TOWER_ALPHA_POS.x, y: 1.9, z: TOWER_ALPHA_POS.z - 10.8, rotY: 0 },
      { x: -87.5, y: 1.8, z: 58.5, rotY: Math.PI / 2 },
      { x: 105.0, y: 1.9, z: 22.0, rotY: 0 },
      { x: SCHOOL_POS.x, y: 1.9, z: SCHOOL_POS.z - 12.0, rotY: 0 },
      { x: 105.0, y: 1.9, z: -45.5, rotY: 0 }
    ];

    const frameMat = new THREE.MeshLambertMaterial({ color: 0x1e1510 });
    for (const pp of portraitPlacements) {
      const group = new THREE.Group();
      group.position.set(pp.x, pp.y, pp.z);
      group.rotation.y = pp.rotY;

      const border = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.05, 0.05), frameMat);
      group.add(border);

      const artMat = new THREE.MeshLambertMaterial({ map: this.normalPortraitTex });
      const artMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.9), artMat);
      artMesh.position.z = 0.03;
      group.add(artMesh);

      this.scene.add(group);

      const fpMat = new THREE.MeshBasicMaterial({
        map: this.footprintTex,
        transparent: true,
        opacity: 0.85,
        depthWrite: false
      });
      const fpMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 2.2), fpMat);
      fpMesh.rotation.x = -Math.PI / 2;
      fpMesh.rotation.z = pp.rotY;
      const forwardX = Math.sin(pp.rotY);
      const forwardZ = Math.cos(pp.rotY);
      fpMesh.position.set(pp.x + forwardX * 1.4, Math.max(0.24, pp.y - 1.62), pp.z + forwardZ * 1.4);
      fpMesh.visible = false;
      this.scene.add(fpMesh);

      this.portraits.push({
        frameGroup: group,
        artMesh,
        mat: artMat,
        footprintMesh: fpMesh,
        worldPos: new THREE.Vector3(pp.x, pp.y, pp.z),
        seenByPlayer: false,
        swapped: false
      });
    }
  }

  private createPortraitTexture(corrupted: boolean): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = corrupted ? '#161113' : '#241c16';
    ctx.fillRect(0, 0, 256, 256);

    const vignette = ctx.createRadialGradient(128, 116, 25, 128, 128, 140);
    vignette.addColorStop(0, corrupted ? '#302525' : '#4a3b2c');
    vignette.addColorStop(1, '#0e0b09');
    ctx.fillStyle = vignette;
    ctx.fillRect(14, 14, 228, 228);

    const drawFigure = (fx: number, fy: number, rHead: number, wShoulder: number, isCorrupted: boolean) => {
      ctx.fillStyle = '#14110f';
      ctx.beginPath();
      ctx.ellipse(fx, fy + rHead * 2.1, wShoulder, rHead * 2.0, 0, Math.PI, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isCorrupted ? '#6d5e58' : '#9c8067';
      ctx.beginPath();
      ctx.ellipse(fx, fy, rHead * 0.82, rHead, 0, 0, Math.PI * 2);
      ctx.fill();

      if (!isCorrupted) {
        ctx.fillStyle = '#1f140f';
        ctx.beginPath();
        ctx.arc(fx - rHead * 0.3, fy - rHead * 0.1, 2.8, 0, Math.PI * 2);
        ctx.arc(fx + rHead * 0.3, fy - rHead * 0.1, 2.8, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#050203';
        ctx.beginPath();
        ctx.ellipse(fx - rHead * 0.32, fy - rHead * 0.08, 6.5, 8.5, -0.15, 0, Math.PI * 2);
        ctx.ellipse(fx + rHead * 0.32, fy - rHead * 0.08, 6.5, 8.5, 0.15, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = '#520609';
        ctx.lineWidth = 3.2;
        for (const ox of [-rHead * 0.32, rHead * 0.32]) {
          ctx.beginPath();
          ctx.moveTo(fx + ox - 8, fy - rHead * 0.45);
          ctx.lineTo(fx + ox + 7, fy + rHead * 0.45);
          ctx.stroke();
        }
      }
    };

    drawFigure(78, 92, 24, 34, corrupted);
    drawFigure(176, 98, 22, 30, corrupted);
    drawFigure(128, 136, 17, 23, corrupted);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private createWetFootprintsTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 256;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, 128, 256);

    const drawPrint = (px: number, py: number, flip: number) => {
      ctx.save();
      ctx.translate(px, py);
      ctx.scale(flip, 1);
      ctx.fillStyle = 'rgba(38, 6, 8, 0.82)';
      ctx.beginPath();
      ctx.ellipse(0, -8, 10, 16, 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(-1, 14, 7.5, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };

    drawPrint(42, 215, 1);
    drawPrint(82, 160, -1);
    drawPrint(44, 102, 1);
    drawPrint(84, 46, -1);

    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  private getNearestThreatDistance(): number {
    if (!this.zombieManager) return Infinity;
    let best = Infinity;
    for (const z of this.zombieManager.zombies) {
      if (z.isDead) continue;
      const d = z.position.distanceTo(this.player.position);
      if (d < best) best = d;
    }
    return best;
  }

  update(delta: number) {
    const t = performance.now() * 0.001;
    this.isInsideBuilding = this.checkInsideBuilding(this.player.position);
    this.isFpvIndoors = this.player.isFirstPerson && this.isInsideBuilding;
    const isNight = this.environment.isNight;
    this.isHorrorActive = isNight;

    // 0. Update Rare Chest Torch Lens Pickup & 5-Minute Cumulative Drain
    if (this.lensPickupActive && this.lensPickupMesh && this.lensPickupPos) {
      this.lensPickupMesh.rotation.y += delta * 1.4;
      if (this.player.position.distanceTo(this.lensPickupPos) < 2.2) {
        this.collectTorchLens();
      }
    } else if (!this.hasLensEquipped && !this.lensPickupActive && this.lensRespawnCooldown > 0) {
      this.lensRespawnCooldown -= delta;
      if (this.lensRespawnCooldown <= 0) {
        this.spawnRareLensInRandomChest();
      }
    }

    const lensInInventory = this.inventory ? this.inventory.hasItemTemplate('torch_lens') : this.hasLensEquipped;
    if (!lensInInventory && this.hasLensEquipped) {
      this.hasLensEquipped = false;
      if (this.tpvMountedLens) this.tpvMountedLens.visible = false;
      if (this.fpvMountedLens) this.fpvMountedLens.visible = false;
    } else if (lensInInventory && this.lensRemainingSec > 0 && !this.hasLensEquipped) {
      this.hasLensEquipped = true;
      if (this.tpvMountedLens) this.tpvMountedLens.visible = true;
      if (this.fpvMountedLens) this.fpvMountedLens.visible = true;
    }

    if (this.hasLensEquipped && this.lensRemainingSec > 0 && this.player.flashlightOn) {
      this.lensRemainingSec = Math.max(0, this.lensRemainingSec - delta);
      if (this.lensRemainingSec <= 0) {
        this.hasLensEquipped = false;
        this.inventory?.consumeOneItemTemplate('torch_lens');
        if (this.tpvMountedLens) this.tpvMountedLens.visible = false;
        if (this.fpvMountedLens) this.fpvMountedLens.visible = false;
      }
    }
    this.refreshDevTimerHud();

    // 1. Flashlight Beam (softly diffused edges for natural flashlight cone):
    //    - Normal Torch: diffused beam (penumbra = 0.85, decay = 0.95, angle = Math.PI / 5.0, distance = 52m)
    //    - Equipped Torch Lens: wide natural high-beam flashlight cone with diffused edges (penumbra = 0.68, decay = 0.55, angle = Math.PI / 6.8, distance = 220m),
    //      gradually fading back to normal over the last 45s of its 5-minute cumulative timer!
    if (this.player.flashlightOn) {
      const cyc = t % 3.6;
      let flickerMult = 0.94 + 0.06 * Math.sin(t * 28.0);
      if (cyc > 1.75 && cyc < 1.88) flickerMult = 0.25;
      else if (cyc > 1.94 && cyc < 2.02) flickerMult = 0.85;
      else if (cyc > 2.04 && cyc < 2.16) flickerMult = 0.18;
      else if (Math.sin(t * 51.0) > 0.93) flickerMult = 0.45;

      if (this.hasLensEquipped && this.lensRemainingSec > 0) {
        const fadeRatio = this.lensRemainingSec < 45 ? this.lensRemainingSec / 45 : 1.0;
        this.player.flashlight.decay = THREE.MathUtils.lerp(0.95, 0.55, fadeRatio);
        this.player.flashlight.distance = THREE.MathUtils.lerp(62.4, 264, fadeRatio);
        this.player.flashlight.penumbra = THREE.MathUtils.lerp(0.935, 0.86, fadeRatio);
        this.player.flashlight.angle = THREE.MathUtils.lerp(Math.PI / 5.0, Math.PI / 6.2, fadeRatio);
        this.player.flashlight.intensity = THREE.MathUtils.lerp(16.0, 26.0, fadeRatio) * (0.97 + 0.03 * flickerMult);
      } else {
        this.player.flashlight.decay = 0.95;
        this.player.flashlight.distance = 62.4;
        this.player.flashlight.penumbra = 0.935;
        this.player.flashlight.angle = Math.PI / 5.0;
        this.player.flashlight.intensity = 16.0 * flickerMult;
      }
      if (this.player.flashlight.map !== null) {
        this.player.flashlight.map = null;
      }
      this.lastFlashActiveState = true;
    } else if (this.lastFlashActiveState) {
      this.player.flashlight.intensity = 0;
      this.lastFlashActiveState = false;
    }

    // 2. Hanging Ceiling Lamps (`lamp_02.glb`) & House Standing Lamps (`tall_lamp_2.glb`) — random non-continuous flicker, tight local glow
    const nearFixtures: { f: HangingFixture; dSq: number; flicker: number }[] = [];
    for (const f of this.fixtures) {
      if (f.kind === 'ceiling') {
        f.pivot.rotation.z = Math.sin(t * f.swingSpeed + f.phase) * 0.075;
        f.pivot.rotation.x = Math.cos(t * f.swingSpeed * 0.7 + f.phase) * 0.035;
      }

      if (t >= f.modeEndTime) {
        if (f.flickerMode === 'calm') {
          const cont = Math.random() < 0.35;
          f.flickerMode = cont ? 'continuous' : 'glitch';
          f.modeEndTime = t + (cont ? 2.4 + Math.random() * 2.8 : 0.45 + Math.random() * 1.2);
          f.nextStepTime = t;
        } else {
          f.flickerMode = 'calm';
          f.modeEndTime = t + 2.8 + Math.random() * 5.2;
          f.stepFactor = 0.85;
        }
      }

      let flickerOn = 0.88 + 0.08 * Math.sin(t * 9.0 + f.phase);
      if (f.flickerMode !== 'calm') {
        if (t >= f.nextStepTime) {
          f.nextStepTime = t + (f.flickerMode === 'continuous' ? 0.035 + Math.random() * 0.085 : 0.05 + Math.random() * 0.14);
          f.stepFactor = Math.random() < 0.52 ? 0.03 + Math.random() * 0.14 : 0.75 + Math.random() * 0.25;
        }
        flickerOn = f.stepFactor;
      }

      for (const m of f.mats) {
        m.emissiveIntensity = flickerOn * (f.kind === 'floor' ? 1.45 : 0.9);
      }
      if (f.shadeMats.length > 0) {
        for (const sm of f.shadeMats) {
          sm.emissiveIntensity = 0.05 + flickerOn * 0.35;
        }
      }

      const dSq = f.worldPos.distanceToSquared(this.player.position);
      if (dSq < 28 * 28) {
        nearFixtures.push({ f, dSq, flicker: flickerOn });
      }
    }

    nearFixtures.sort((a, b) => a.dSq - b.dSq);
    for (let i = 0; i < this.interiorLampLights.length; i++) {
      const pl = this.interiorLampLights[i];
      if (i < nearFixtures.length) {
        const entry = nearFixtures[i];
        const worldBulbPos = new THREE.Vector3();
        entry.f.bulbMesh.getWorldPosition(worldBulbPos);
        pl.position.copy(worldBulbPos);
        if (entry.f.kind === 'ceiling') pl.position.y += 0.12;
        pl.intensity = (isNight ? entry.f.baseIntensity : entry.f.baseIntensity * 0.45) * entry.flicker;
      } else {
        pl.intensity = 0;
      }
    }

    // 3. Clear Black Night & No-Power Blackout Interior Darkness ("most of the interior stays dark black")
    if (isNight) {
      this.fxRoot.style.display = 'block';

      if (this.isInsideBuilding) {
        this.wasIndoorsDark = true;
        this.environment.fog.color.lerp(new THREE.Color(0x020205), Math.min(1, delta * 10));
        this.environment.fog.density = THREE.MathUtils.lerp(this.environment.fog.density, 0.041, Math.min(1, delta * 10));
        this.environment.hemiLight.intensity = THREE.MathUtils.lerp(this.environment.hemiLight.intensity, 0.045, Math.min(1, delta * 10));
        this.environment.dirLight.intensity = THREE.MathUtils.lerp(this.environment.dirLight.intensity, 0.03, Math.min(1, delta * 10));
      } else if (this.wasIndoorsDark) {
        this.environment.applyCurrentLighting();
        this.wasIndoorsDark = false;
      }

      const threatDist = this.getNearestThreatDistance();
      const threatFactor = threatDist < 16 ? Math.max(0, 1 - threatDist / 16) : 0;
      const darkFactor = this.player.flashlightOn ? 0.06 : 0.21;
      const tension = Math.min(1, darkFactor + threatFactor * 0.35);
      const clearRadius = Math.round(62 - tension * 14);
      const darkAlpha = (0.30 + tension * 0.24).toFixed(2);
      this.vignetteLayer.style.background = `radial-gradient(circle at center, rgba(0,0,0,0) ${clearRadius}%, rgba(0,0,0,${darkAlpha}) 92%, rgba(0,0,0,0.62) 100%)`;

      if (this.isInsideBuilding) {
        const camForward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.player.camera.quaternion).normalize();
        for (const p of this.portraits) {
          if (p.swapped) continue;
          const toPortrait = p.worldPos.clone().sub(this.player.camera.position);
          if (toPortrait.length() < 18) {
            toPortrait.normalize();
            const dot = camForward.dot(toPortrait);
            if (dot > 0.55) {
              p.seenByPlayer = true;
            } else if (p.seenByPlayer && dot < -0.15) {
              p.swapped = true;
              p.mat.map = this.scratchedPortraitTex;
              p.mat.needsUpdate = true;
              p.footprintMesh.visible = true;
            }
          }
        }
      }
    } else {
      if (this.wasIndoorsDark) {
        this.environment.applyCurrentLighting();
        this.wasIndoorsDark = false;
      }
      this.fxRoot.style.display = 'none';
    }
  }
}
