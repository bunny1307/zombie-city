import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { ModelLoader } from './modelLoader.ts';
import { extractNamedSubNodes } from './packExtractor.ts';
import { WeaponGripPose } from './soldierRig.ts';
import type { SavedCoinSpot, SavedGameState } from './saveSystem.ts';

export type ItemKind = 'weapon' | 'melee' | 'grenade' | 'food' | 'ammo' | 'utility';
export type CaliberId = '45_acp' | '9mm_para' | '12_gauge' | '556_nato' | '30_06';

export interface CaliberInfo {
  id: CaliberId;
  label: string;
  shortName: string;
  packAmount: number;
  icon: string;
}

export const CALIBERS: Record<CaliberId, CaliberInfo> = {
  '45_acp': { id: '45_acp', label: '.45 ACP Rounds', shortName: '.45 ACP', packAmount: 30, icon: '🔶' },
  '9mm_para': { id: '9mm_para', label: '9mm Parabellum', shortName: '9mm', packAmount: 36, icon: '🔹' },
  '12_gauge': { id: '12_gauge', label: '12-Gauge Shells', shortName: '12G', packAmount: 12, icon: '🟥' },
  '556_nato': { id: '556_nato', label: '5.56 / 7.92 Rifle', shortName: '5.56mm', packAmount: 30, icon: '🟨' },
  '30_06': { id: '30_06', label: '.30-06 Springfield', shortName: '.30-06', packAmount: 16, icon: '🟫' }
};

export interface ItemTemplate {
  id: string;
  name: string;
  shortName: string;
  icon: string;
  kind: ItemKind;
  grip: WeaponGripPose;
  caliber?: CaliberId;
  maxClip?: number;
  fireRate?: number; // rounds per sec (melee/throw uses cooldown)
  automatic?: boolean;
  pellets?: number;
  spread?: number;
  damage?: number;
  healHealth?: number;
  healEnergy?: number;
  maxStack: number;
  modelType: 'registry' | 'classic_pack' | 'food_pack';
  modelKey: string;
  magazineKey?: string;
  worldLength: number;
  handScale: number;
  fpvScale: number;
}

export interface InventoryItem {
  templateId: string;
  name: string;
  shortName: string;
  icon: string;
  kind: ItemKind;
  grip: WeaponGripPose;
  caliber?: CaliberId;
  clip: number;
  maxClip: number;
  infiniteAmmo?: boolean;
  count: number;
  maxStack: number;
}

export interface SparkleNode {
  mesh: THREE.Mesh;
  baseOffset: THREE.Vector3;
}

export interface WorldPickupEntry {
  id: string;
  templateId: string;
  amount: number;
  clipOverride?: number;
  position: THREE.Vector3;
  baseY: number;
  mesh: THREE.Object3D;
  collected: boolean;
  respawnDelay: number; // <= 0 means one-time dropped item (no respawn)
  respawnTimer: number;
  pickupCooldown: number;
  bobPhase: number;
  sparkles?: SparkleNode[];
  sparkleCountdown?: number;
  sparkleFlashTimer?: number;
}

export const ITEM_TEMPLATES: Record<string, ItemTemplate> = {
  // === 2 MAJOR STORY WEAPONS ===
  thompson_smg: {
    id: 'thompson_smg',
    name: 'Thompson M1 SMG',
    shortName: 'SMG',
    icon: '🔫',
    kind: 'weapon',
    grip: 'smg',
    caliber: '45_acp',
    maxClip: 30,
    fireRate: 10,
    automatic: true,
    pellets: 1,
    spread: 0.022,
    damage: 24,
    maxStack: 1,
    modelType: 'classic_pack',
    modelKey: 'Thompson M1_33',
    worldLength: 0.86,
    handScale: 0.86,
    fpvScale: 0.92
  },
  kabar_knife: {
    id: 'kabar_knife',
    name: 'KA-BAR Combat Knife',
    shortName: 'Knife',
    icon: '🔪',
    kind: 'melee',
    grip: 'knife',
    damage: 45,
    maxStack: 1,
    modelType: 'classic_pack',
    modelKey: 'KA BAR_5',
    worldLength: 0.38,
    handScale: 0.42,
    fpvScale: 0.45
  },
  fantasy_sword: {
    id: 'fantasy_sword',
    name: 'Gradient Fantasy Sword',
    shortName: 'Sword',
    icon: '⚔️',
    kind: 'melee',
    grip: 'sword',
    damage: 78,
    maxStack: 1,
    modelType: 'registry',
    modelKey: 'weapon_fantasy_sword',
    worldLength: 1.15,
    handScale: 1.49,
    fpvScale: 0.92
  },

  // === ADDITIONAL FIREARMS & KNIVES ===
  ppsh_smg: {
    id: 'ppsh_smg',
    name: 'PPSh-41 SMG',
    shortName: 'PPSh-41',
    icon: '🔫',
    kind: 'weapon',
    grip: 'smg',
    caliber: '9mm_para',
    maxClip: 45,
    fireRate: 12.5,
    automatic: true,
    pellets: 1,
    spread: 0.028,
    damage: 20,
    maxStack: 1,
    modelType: 'classic_pack',
    modelKey: 'PPSH 41_23',
    worldLength: 0.84,
    handScale: 0.84,
    fpvScale: 0.90
  },
  pump_shotgun: {
    id: 'pump_shotgun',
    name: '12G Pump Shotgun',
    shortName: 'Shotgun',
    icon: '💥',
    kind: 'weapon',
    grip: 'shotgun',
    caliber: '12_gauge',
    maxClip: 6,
    fireRate: 1.4,
    automatic: false,
    pellets: 8,
    spread: 0.068,
    damage: 18,
    maxStack: 1,
    modelType: 'registry',
    modelKey: 'weapon_shotgun',
    worldLength: 1.02,
    handScale: 0.96,
    fpvScale: 0.96
  },
  assault_rifle: {
    id: 'assault_rifle',
    name: 'Tactical M4 Rifle',
    shortName: 'M4 Rifle',
    icon: '🪖',
    kind: 'weapon',
    grip: 'rifle',
    caliber: '556_nato',
    maxClip: 30,
    fireRate: 8.5,
    automatic: true,
    pellets: 1,
    spread: 0.014,
    damage: 28,
    maxStack: 1,
    modelType: 'registry',
    modelKey: 'weapon_assault_rifle',
    worldLength: 0.92,
    handScale: 0.90,
    fpvScale: 0.95
  },
  stg44_rifle: {
    id: 'stg44_rifle',
    name: 'StG-44 Assault Rifle',
    shortName: 'StG-44',
    icon: '🪖',
    kind: 'weapon',
    grip: 'rifle',
    caliber: '556_nato',
    maxClip: 30,
    fireRate: 8.0,
    automatic: true,
    pellets: 1,
    spread: 0.017,
    damage: 27,
    maxStack: 1,
    modelType: 'classic_pack',
    modelKey: 'STG 44_28',
    worldLength: 0.92,
    handScale: 0.88,
    fpvScale: 0.94
  },
  m1_garand: {
    id: 'm1_garand',
    name: 'M1 Garand Rifle',
    shortName: 'Garand',
    icon: '🎯',
    kind: 'weapon',
    grip: 'rifle',
    caliber: '30_06',
    maxClip: 8,
    fireRate: 3.2,
    automatic: false,
    pellets: 1,
    spread: 0.008,
    damage: 48,
    maxStack: 1,
    modelType: 'classic_pack',
    modelKey: 'M1 Garand_8',
    worldLength: 1.06,
    handScale: 0.94,
    fpvScale: 0.95
  },
  pistol_9mm: {
    id: 'pistol_9mm',
    name: '9mm Tactical Pistol',
    shortName: '9mm Pistol',
    icon: '🔫',
    kind: 'weapon',
    grip: 'pistol',
    caliber: '9mm_para',
    maxClip: 15,
    fireRate: 4.5,
    automatic: false,
    pellets: 1,
    spread: 0.016,
    damage: 24,
    maxStack: 1,
    modelType: 'registry',
    modelKey: 'weapon_pistol_9mm',
    worldLength: 0.25,
    handScale: 0.27,
    fpvScale: 0.30
  },
  m1911_pistol: {
    id: 'm1911_pistol',
    name: 'Colt M1911 .45',
    shortName: 'M1911',
    icon: '🔫',
    kind: 'weapon',
    grip: 'pistol',
    caliber: '45_acp',
    maxClip: 8,
    fireRate: 4.0,
    automatic: false,
    pellets: 1,
    spread: 0.014,
    damage: 30,
    maxStack: 1,
    modelType: 'classic_pack',
    modelKey: 'M1911_13',
    worldLength: 0.25,
    handScale: 0.27,
    fpvScale: 0.30
  },
  nr40_knife: {
    id: 'nr40_knife',
    name: 'NR-40 Scout Knife',
    shortName: 'NR-40',
    icon: '🗡️',
    kind: 'melee',
    grip: 'knife',
    damage: 42,
    maxStack: 1,
    modelType: 'classic_pack',
    modelKey: 'NR 40_6',
    worldLength: 0.36,
    handScale: 0.40,
    fpvScale: 0.43
  },

  // === GRENADES (From user-provided classic_weapons_pack.glb) ===
  mk2_grenade: {
    id: 'mk2_grenade',
    name: 'MK2 Frag Grenade',
    shortName: 'MK2 Frag',
    icon: '💣',
    kind: 'grenade',
    grip: 'grenade',
    damage: 95,
    maxStack: 5,
    modelType: 'classic_pack',
    modelKey: 'MK2 Grenade_2',
    worldLength: 0.16,
    handScale: 0.17,
    fpvScale: 0.19
  },
  f1_grenade: {
    id: 'f1_grenade',
    name: 'F1 Frag Grenade',
    shortName: 'F1 Frag',
    icon: '💣',
    kind: 'grenade',
    grip: 'grenade',
    damage: 95,
    maxStack: 5,
    modelType: 'classic_pack',
    modelKey: 'F1 Grenade_4',
    worldLength: 0.16,
    handScale: 0.17,
    fpvScale: 0.19
  },
  stick_grenade: {
    id: 'stick_grenade',
    name: 'M24 Stick Grenade',
    shortName: 'Stick Bom',
    icon: '🧨',
    kind: 'grenade',
    grip: 'grenade',
    damage: 95,
    maxStack: 5,
    modelType: 'classic_pack',
    modelKey: 'German Stick Grenade_3',
    worldLength: 0.34,
    handScale: 0.34,
    fpvScale: 0.36
  },

  // === DISTINCT AMMO TYPES (Using compressed custom Ammo Box GLBs!) ===
  ammo_45_acp: {
    id: 'ammo_45_acp',
    name: '.45 ACP Rounds',
    shortName: '.45 ACP',
    icon: '🔶',
    kind: 'ammo',
    grip: 'none',
    caliber: '45_acp',
    maxStack: 180,
    modelType: 'registry',
    modelKey: 'ammo_box_45_acp',
    worldLength: 0.28,
    handScale: 0.20,
    fpvScale: 0.20
  },
  ammo_9mm_para: {
    id: 'ammo_9mm_para',
    name: '9mm Parabellum',
    shortName: '9mm',
    icon: '🔹',
    kind: 'ammo',
    grip: 'none',
    caliber: '9mm_para',
    maxStack: 210,
    modelType: 'registry',
    modelKey: 'ammo_box_general',
    worldLength: 0.30,
    handScale: 0.20,
    fpvScale: 0.20
  },
  ammo_12_gauge: {
    id: 'ammo_12_gauge',
    name: '12-Gauge Shells',
    shortName: '12G',
    icon: '🟥',
    kind: 'ammo',
    grip: 'none',
    caliber: '12_gauge',
    maxStack: 60,
    modelType: 'registry',
    modelKey: 'ammo_box_general',
    worldLength: 0.32,
    handScale: 0.22,
    fpvScale: 0.22
  },
  ammo_556_nato: {
    id: 'ammo_556_nato',
    name: '5.56 / 7.92 Rifle Ammo',
    shortName: '5.56mm',
    icon: '🟨',
    kind: 'ammo',
    grip: 'none',
    caliber: '556_nato',
    maxStack: 180,
    modelType: 'registry',
    modelKey: 'ammo_box_556',
    worldLength: 0.28,
    handScale: 0.20,
    fpvScale: 0.20
  },
  ammo_30_06: {
    id: 'ammo_30_06',
    name: '.30-06 Springfield Clips',
    shortName: '.30-06',
    icon: '🟫',
    kind: 'ammo',
    grip: 'none',
    caliber: '30_06',
    maxStack: 80,
    modelType: 'registry',
    modelKey: 'ammo_box_general',
    worldLength: 0.32,
    handScale: 0.20,
    fpvScale: 0.20
  },

  // === FOOD RATIONS ===
  food_fried_meat: {
    id: 'food_fried_meat',
    name: 'Roasted Meat',
    shortName: 'Meat',
    icon: '🥩',
    kind: 'food',
    grip: 'food',
    healHealth: 24,
    healEnergy: 32,
    maxStack: 8,
    modelType: 'food_pack',
    modelKey: 'fried_meat',
    worldLength: 0.34,
    handScale: 0.24,
    fpvScale: 0.24
  },
  food_meat: {
    id: 'food_meat',
    name: 'Cured Steak',
    shortName: 'Steak',
    icon: '🍖',
    kind: 'food',
    grip: 'food',
    healHealth: 18,
    healEnergy: 26,
    maxStack: 8,
    modelType: 'food_pack',
    modelKey: 'meat',
    worldLength: 0.34,
    handScale: 0.24,
    fpvScale: 0.24
  },
  food_ham: {
    id: 'food_ham',
    name: 'Smoked Ham',
    shortName: 'Ham',
    icon: '🍗',
    kind: 'food',
    grip: 'food',
    healHealth: 22,
    healEnergy: 30,
    maxStack: 8,
    modelType: 'food_pack',
    modelKey: 'ham',
    worldLength: 0.34,
    handScale: 0.24,
    fpvScale: 0.24
  },
  food_fried_ham: {
    id: 'food_fried_ham',
    name: 'Seared Ham Ration',
    shortName: 'Seared Ham',
    icon: '🥓',
    kind: 'food',
    grip: 'food',
    healHealth: 26,
    healEnergy: 35,
    maxStack: 8,
    modelType: 'food_pack',
    modelKey: 'fried_ham',
    worldLength: 0.34,
    handScale: 0.24,
    fpvScale: 0.24
  },
  food_fish: {
    id: 'food_fish',
    name: 'Grilled Fish Fillet',
    shortName: 'Fish',
    icon: '🐟',
    kind: 'food',
    grip: 'food',
    healHealth: 20,
    healEnergy: 28,
    maxStack: 8,
    modelType: 'food_pack',
    modelKey: 'fried_fish',
    worldLength: 0.34,
    handScale: 0.24,
    fpvScale: 0.24
  },
  torch_lens: {
    id: 'torch_lens',
    name: 'Torch Lens',
    shortName: 'Lens',
    icon: '🔦',
    kind: 'utility',
    grip: 'food',
    maxStack: 1,
    modelType: 'registry',
    modelKey: 'prop_torch_lens',
    worldLength: 0.3,
    handScale: 0.45,
    fpvScale: 0.36
  },
  coin_stack: {
    id: 'coin_stack',
    name: 'Coin Bundle',
    shortName: 'Coins',
    icon: '🪙',
    kind: 'utility',
    grip: 'knife',
    maxStack: 999,
    modelType: 'registry',
    modelKey: 'coins',
    worldLength: 0.75,
    handScale: 0.45,
    fpvScale: 0.45
  }
};

export const CALIBER_TO_AMMO_TEMPLATE: Record<CaliberId, string> = {
  '45_acp': 'ammo_45_acp',
  '9mm_para': 'ammo_9mm_para',
  '12_gauge': 'ammo_12_gauge',
  '556_nato': 'ammo_556_nato',
  '30_06': 'ammo_30_06'
};

/**
 * Manages the strictly 10-slot hotbar (Keys 1..9 & 0), distinct weapon calibers,
 * proximity pickups with timed crate respawning, KeyQ weapon dropping,
 * Health/Stamina/Energy vitals, and cached normalized 3D item meshes.
 */
export class InventorySystem {
  readonly maxSlots = 10;
  slots: (InventoryItem | null)[] = new Array(10).fill(null);
  activeSlot = 0;

  // Player Vitals (0..maxHealth / 0..maxEnergy, rendered without numeric clutter on HUD)
  health = 100;
  maxHealth = 100;
  stamina = 68;
  energy = 90;
  maxEnergy = 100;
  zeroEnergyTimer = 0;

  // Coins & Upgrades state
  coins = 0;
  ammoCapacityMultiplier = 1.0;
  upgradeLevels: { health: number; energy: number; ammo: number } = { health: 0, energy: 0, ammo: 0 };

  // World Pickups (respawning army crates, police ammo, office/house food, dropped weapons)
  pickups: WorldPickupEntry[] = [];

  private scene: THREE.Scene;
  private loader: ModelLoader;
  private templateMeshCache = new Map<string, THREE.Group>();
  private templateInFlight = new Map<string, Promise<THREE.Group | null>>();
  private thumbnailUrls = new Map<string, string>();
  private classicPackRaw: THREE.Object3D | null = null;
  private foodPackRaw: THREE.Object3D | null = null;
  private thumbRenderer: THREE.WebGLRenderer | null = null;

  private slotChangeCallbacks: Array<() => void> = [];
  private onDeathCallback: (() => void) | null = null;
  onStateMutated?: () => void;

  constructor(scene: THREE.Scene, loader: ModelLoader) {
    this.scene = scene;
    this.loader = loader;

    // Initial hotbar: strictly empty except 2 food items
    this.slots = new Array(this.maxSlots).fill(null);
    this.slots[0] = this.createItemFromTemplate('food_fried_meat', 1);
    this.slots[1] = this.createItemFromTemplate('food_ham', 1);

    this.buildHotbarDom();
    this.refreshHud();
  }

  onSelectionChanged(cb: () => void) {
    this.slotChangeCallbacks.push(cb);
  }

  onPlayerDeath(cb: () => void) {
    this.onDeathCallback = cb;
  }

  async preloadCriticalAssets() {
    const food = await this.loader.loadRaw('food_pack');
    const foodAlt = food ?? (await this.loader.loadRaw('prop_food_pack'));
    this.foodPackRaw = foodAlt?.object ?? null;
    await Promise.all([
      this.prepareTemplateMesh('food_fried_meat'),
      this.prepareTemplateMesh('food_ham')
    ]);
    this.generateThumbnailsForIds(['food_fried_meat', 'food_ham']);
    this.refreshHud();
    this.notifySelectionChanged();
  }

  async preloadAssets() {
    const [classic, food] = await Promise.all([
      this.loader.loadRaw('classic_weapons_pack'),
      this.loader.loadRaw('food_pack')
    ]);
    const foodAlt = food ?? (await this.loader.loadRaw('prop_food_pack'));
    this.classicPackRaw = classic?.object ?? null;
    this.foodPackRaw = foodAlt?.object ?? null;

    await Promise.all(
      Object.keys(ITEM_TEMPLATES).map((id) => this.prepareTemplateMesh(id))
    );
    this.generateAllModelThumbnails();
    this.refreshHud();
    this.notifySelectionChanged();
  }

  private async ensureItemThumbnail(templateId: string) {
    if (this.thumbnailUrls.has(templateId)) return;
    await this.prepareTemplateMesh(templateId);
    this.generateThumbnailsForIds([templateId]);
    this.refreshHud();
  }

  private generateAllModelThumbnails() {
    this.generateThumbnailsForIds(Object.keys(ITEM_TEMPLATES));
  }

  private generateThumbnailsForIds(ids: string[]) {
    try {
      const missing = ids.filter((id) => !this.thumbnailUrls.has(id) && this.templateMeshCache.has(id));
      if (missing.length === 0) return;

      if (!this.thumbRenderer) {
        this.thumbRenderer = new THREE.WebGLRenderer({
          alpha: true,
          antialias: true,
          preserveDrawingBuffer: true
        });
        this.thumbRenderer.setSize(72, 72);
        this.thumbRenderer.outputColorSpace = THREE.SRGBColorSpace;
        this.thumbRenderer.setClearColor(0x000000, 0);
      }

      const thumbScene = new THREE.Scene();
      thumbScene.add(new THREE.AmbientLight(0xffffff, 2.3));
      const keyLight = new THREE.DirectionalLight(0xfff6e8, 2.2);
      keyLight.position.set(2.5, 3.0, 2.6);
      thumbScene.add(keyLight);
      const fillLight = new THREE.DirectionalLight(0xcbe0ff, 1.4);
      fillLight.position.set(-2.5, -1.5, 2.0);
      thumbScene.add(fillLight);

      const thumbCam = new THREE.PerspectiveCamera(34, 1, 0.01, 20);

      for (const id of missing) {
        const tplMesh = this.templateMeshCache.get(id);
        if (!tplMesh) continue;

        const preview = cloneSkinned(tplMesh);
        preview.rotation.set(0.20, Math.PI * 0.45, 0);
        preview.updateMatrixWorld(true);

        const box = new THREE.Box3().setFromObject(preview);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        preview.position.sub(center);

        const maxDim = Math.max(size.x, size.y, size.z, 0.05);
        const dist = (maxDim * 0.68) / Math.tan(THREE.MathUtils.degToRad(17));
        thumbCam.position.set(0, 0, Math.max(0.15, dist));
        thumbCam.lookAt(0, 0, 0);

        thumbScene.add(preview);
        this.thumbRenderer.render(thumbScene, thumbCam);
        this.thumbnailUrls.set(id, this.thumbRenderer.domElement.toDataURL('image/png'));
        thumbScene.remove(preview);
      }
    } catch (err) {
      console.warn('Thumbnail generation skipped:', err);
    }
  }

  private createItemFromTemplate(templateId: string, count = 1, clipOverride?: number): InventoryItem {
    const tpl = ITEM_TEMPLATES[templateId];
    const scaledMaxClip = tpl.maxClip ? Math.max(1, Math.round(tpl.maxClip * this.ammoCapacityMultiplier)) : 0;
    return {
      templateId,
      name: tpl.name,
      shortName: tpl.shortName,
      icon: tpl.icon,
      kind: tpl.kind,
      grip: tpl.grip,
      caliber: tpl.caliber,
      clip: clipOverride !== undefined ? clipOverride : scaledMaxClip,
      maxClip: scaledMaxClip,
      count: Math.min(tpl.maxStack, count),
      maxStack: tpl.maxStack
    };
  }

  get activeItem(): InventoryItem | null {
    return this.slots[this.activeSlot] ?? null;
  }

  get activeTemplate(): ItemTemplate | null {
    const item = this.activeItem;
    return item ? ITEM_TEMPLATES[item.templateId] ?? null : null;
  }

  getFilledCount(): number {
    return this.slots.filter((s) => s !== null).length;
  }

  selectSlot(idx: number) {
    if (idx < 0 || idx >= this.maxSlots) return;
    if (this.activeSlot !== idx) {
      this.activeSlot = idx;
      this.refreshHud();
      this.notifySelectionChanged();
    }
  }

  private notifySelectionChanged() {
    for (const cb of this.slotChangeCallbacks) cb();
  }

  /**
   * Returns total reserve bullets for a SPECIFIC caliber only (no shared universal ammo!).
   */
  getCaliberReserve(caliber: CaliberId): number {
    const targetTpl = CALIBER_TO_AMMO_TEMPLATE[caliber];
    let total = 0;
    for (const s of this.slots) {
      if (s && s.templateId === targetTpl) {
        total += s.count;
      }
    }
    return total;
  }

  consumeCaliberAmmo(caliber: CaliberId, needed: number): number {
    const targetTpl = CALIBER_TO_AMMO_TEMPLATE[caliber];
    let taken = 0;
    for (let i = this.slots.length - 1; i >= 0 && taken < needed; i--) {
      const s = this.slots[i];
      if (!s || s.templateId !== targetTpl) continue;
      const takeHere = Math.min(s.count, needed - taken);
      s.count -= takeHere;
      taken += takeHere;
      if (s.count <= 0) {
        this.slots[i] = null;
      }
    }
    this.sortSlotsPreservingSelection();
    this.refreshHud();
    return taken;
  }

  private getCategoryOrder(kind: ItemKind): number {
    if (kind === 'weapon' || kind === 'melee' || kind === 'grenade') return 0;
    if (kind === 'food') return 1;
    return 2; // 'ammo' last
  }

  /**
   * Orders non-empty inventory slots strictly: Weapons -> Food -> Ammo,
   * preserving active item selection.
   */
  private sortSlotsPreservingSelection() {
    const activeObj = this.slots[this.activeSlot];
    const items = this.slots.filter((s): s is InventoryItem => s !== null);
    items.sort((a, b) => this.getCategoryOrder(a.kind) - this.getCategoryOrder(b.kind));

    this.slots.fill(null);
    for (let i = 0; i < items.length && i < this.maxSlots; i++) {
      this.slots[i] = items[i];
    }

    if (activeObj) {
      const movedIdx = this.slots.indexOf(activeObj);
      if (movedIdx !== -1) {
        this.activeSlot = movedIdx;
      }
    }
  }

  addItem(templateId: string, amount = 1, clipOverride?: number): boolean {
    const tpl = ITEM_TEMPLATES[templateId];
    if (!tpl) return false;

    let remaining = amount;

    // 1. Try stacking into an existing matching slot first (for food, grenades, distinct ammo)
    if (tpl.maxStack > 1) {
      for (let i = 0; i < this.maxSlots && remaining > 0; i++) {
        const slot = this.slots[i];
        if (slot && slot.templateId === templateId && slot.count < slot.maxStack) {
          const addHere = Math.min(remaining, slot.maxStack - slot.count);
          slot.count += addHere;
          remaining -= addHere;
        }
      }
    }

    // 2. Put remaining into free slots up to strict MAX 10 items
    while (remaining > 0) {
      const emptyIdx = this.slots.findIndex((s) => s === null);
      if (emptyIdx === -1) {
        if (remaining === amount) {
          return false;
        }
        this.sortSlotsPreservingSelection();
        this.refreshHud();
        return true;
      }
      const addHere = Math.min(remaining, tpl.maxStack);
      this.slots[emptyIdx] = this.createItemFromTemplate(templateId, addHere, clipOverride);
      remaining -= addHere;
    }

    this.sortSlotsPreservingSelection();
    this.refreshHud();
    this.notifySelectionChanged();
    void this.ensureItemThumbnail(templateId);
    this.onStateMutated?.();
    return true;
  }

  hasItemTemplate(templateId: string): boolean {
    return this.slots.some((s) => s !== null && s.templateId === templateId && s.count > 0);
  }

  consumeOneItemTemplate(templateId: string): boolean {
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (s && s.templateId === templateId && s.count > 0) {
        s.count -= 1;
        if (s.count <= 0) this.slots[i] = null;
        this.refreshHud();
        this.notifySelectionChanged();
        return true;
      }
    }
    return false;
  }

  /**
   * Key Q: Drops the currently held item right onto the ground ~1.2m ahead with pickup immunity.
   */
  async dropActiveItem(playerPos: THREE.Vector3, yaw: number): Promise<boolean> {
    const item = this.slots[this.activeSlot];
    if (!item) {
      return false;
    }

    const fwdX = -Math.sin(yaw);
    const fwdZ = -Math.cos(yaw);
    const dropPos = new THREE.Vector3(
      playerPos.x + fwdX * 1.25,
      playerPos.y + 0.08,
      playerPos.z + fwdZ * 1.25
    );

    const dropCount = item.kind === 'ammo' ? item.count : 1;
    const savedClip = item.kind === 'weapon' ? item.clip : undefined;

    if (item.count > 1 && item.kind !== 'ammo') {
      item.count -= 1;
    } else {
      this.slots[this.activeSlot] = null;
    }

    await this.registerPickup(
      item.templateId,
      dropPos,
      dropCount,
      0, // Dropped items do not auto-respawn infinitely
      1.8,
      savedClip
    );

    this.sortSlotsPreservingSelection();
    this.refreshHud();
    this.notifySelectionChanged();
    this.onStateMutated?.();
    return true;
  }

  consumeFoodInActiveSlot(): boolean {
    const item = this.activeItem;
    const tpl = this.activeTemplate;
    if (!item || !tpl || item.kind !== 'food') return false;

    this.health = Math.min(this.maxHealth, this.health + (tpl.healHealth ?? 20));
    this.energy = Math.min(this.maxEnergy, this.energy + (tpl.healEnergy ?? 25));

    item.count -= 1;
    if (item.count <= 0) {
      this.slots[this.activeSlot] = null;
      this.sortSlotsPreservingSelection();
    }
    this.refreshHud();
    this.notifySelectionChanged();
    this.onStateMutated?.();
    return true;
  }

  consumeOneGrenade(): ItemTemplate | null {
    const item = this.activeItem;
    const tpl = this.activeTemplate;
    if (!item || !tpl || item.kind !== 'grenade') return null;

    item.count -= 1;
    if (item.count <= 0) {
      this.slots[this.activeSlot] = null;
      this.sortSlotsPreservingSelection();
    }
    this.refreshHud();
    this.notifySelectionChanged();
    this.onStateMutated?.();
    return tpl;
  }

  canReloadActiveWeapon(): {
    canReload: boolean;
    reason?: 'no_weapon' | 'full' | 'no_ammo';
    needed: number;
    reserve: number;
  } {
    const item = this.activeItem;
    if (!item || item.kind !== 'weapon' || !item.caliber) {
      return { canReload: false, reason: 'no_weapon', needed: 0, reserve: 0 };
    }
    if (item.infiniteAmmo || item.clip >= item.maxClip) {
      return { canReload: false, reason: 'full', needed: 0, reserve: this.getCaliberReserve(item.caliber) };
    }
    const needed = item.maxClip - item.clip;
    const reserve = this.getCaliberReserve(item.caliber);
    if (reserve <= 0) {
      return { canReload: false, reason: 'no_ammo', needed, reserve: 0 };
    }
    return { canReload: true, needed, reserve };
  }

  completeReloadActiveWeapon(): { loaded: number; needed: number } {
    const item = this.activeItem;
    if (!item || item.kind !== 'weapon' || !item.caliber) {
      return { loaded: 0, needed: 0 };
    }
    const needed = Math.max(0, item.maxClip - item.clip);
    if (needed === 0) return { loaded: 0, needed: 0 };
    const taken = this.consumeCaliberAmmo(item.caliber, needed);
    item.clip += taken;
    this.refreshHud();
    this.onStateMutated?.();
    return { loaded: taken, needed };
  }

  reloadActiveWeapon(): { started: boolean; needed: number; loaded: number } {
    const check = this.canReloadActiveWeapon();
    if (!check.canReload) {
      return { started: false, needed: check.needed, loaded: 0 };
    }
    const res = this.completeReloadActiveWeapon();
    return { started: res.loaded > 0, needed: res.needed, loaded: res.loaded };
  }

  applyDamage(amount: number, _reason = 'Injury') {
    if (amount <= 0) return;
    this.health = Math.max(0, this.health - amount);
    const vig = document.getElementById('damage-vignette');
    if (vig) {
      vig.style.boxShadow = 'inset 0 0 110px rgba(255, 35, 55, 0.72)';
      setTimeout(() => {
        vig.style.boxShadow = 'inset 0 0 90px rgba(255, 45, 65, 0)';
      }, 260);
    }

    if (this.health <= 0) {
      this.health = 0;
      if (this.onDeathCallback) this.onDeathCallback();
    }
    this.updateVitalBarsDom();
  }

  /** Restores health/stamina/energy when replaying a level after death or level complete. */
  restoreVitalsForReplay() {
    this.health = this.maxHealth;
    this.stamina = 100;
    this.energy = this.maxEnergy;
    this.updateVitalBarsDom();
    this.onStateMutated?.();
  }

  /** Adds coins and refreshes HUD/Upgrades coin readouts. */
  addCoins(amount: number) {
    if (amount <= 0) return;
    this.coins += Math.floor(amount);
    this.syncCoinsDom();
    this.onStateMutated?.();
  }

  /** Applies a sequential Level 1..3 upgrade for health, energy, or ammo if eligible and affordable. */
  purchaseUpgrade(track: 'health' | 'energy' | 'ammo', level: 1 | 2 | 3, cost: number, targetWeaponSlot?: number): boolean {
    if (this.upgradeLevels[track] !== level - 1) return false;
    if (this.coins < cost) return false;

    if (track === 'ammo' && level === 3) {
      if (targetWeaponSlot === undefined) return false;
      const targetItem = this.slots[targetWeaponSlot];
      if (!targetItem || targetItem.kind !== 'weapon') return false;
      this.coins -= cost;
      this.upgradeLevels[track] = level;
      targetItem.infiniteAmmo = true;
      targetItem.clip = targetItem.maxClip;
      this.refreshHud();
      this.syncCoinsDom();
      this.onStateMutated?.();
      return true;
    }

    this.coins -= cost;
    this.upgradeLevels[track] = level;

    if (track === 'health') {
      const bonus = level === 1 ? 25 : level === 2 ? 50 : 75;
      this.maxHealth += bonus;
      this.health = Math.min(this.maxHealth, this.health + bonus);
      this.updateVitalBarsDom();
    } else if (track === 'energy') {
      // +50%, +80%, +120% extra max energy + 20s / 30s / 35s of zero energy consumption
      this.maxEnergy = level === 1 ? 150 : level === 2 ? 180 : 220;
      this.energy = this.maxEnergy;
      this.zeroEnergyTimer = level === 1 ? 20 : level === 2 ? 30 : 35;
      this.updateVitalBarsDom();
    } else if (track === 'ammo') {
      // Level 1: +50% ammo increase, Level 2: +100% ammo increase, directly added to weapons (no inventory ammo boxes).
      this.ammoCapacityMultiplier = level === 1 ? 1.50 : 2.00;
      for (const slot of this.slots) {
        if (!slot || slot.kind !== 'weapon') continue;
        const baseMax = ITEM_TEMPLATES[slot.templateId]?.maxClip ?? slot.maxClip;
        const newMax = Math.max(1, Math.round(baseMax * this.ammoCapacityMultiplier));
        slot.maxClip = newMax;
        slot.clip = newMax;
      }
      this.refreshHud();
    }

    this.syncCoinsDom();
    this.onStateMutated?.();
    return true;
  }

  syncCoinsDom() {
    const hudCoins = document.getElementById('coins-status');
    const upgCoins = document.getElementById('upgrades-coins-val');
    if (hudCoins) hudCoins.innerText = String(this.coins);
    if (upgCoins) upgCoins.innerText = String(this.coins);
  }

  /** Resets vitals and starting 10-slot inventory cleanly for a fresh New Game from Level 1. */
  resetForNewGame() {
    this.maxHealth = 100;
    this.maxEnergy = 100;
    this.zeroEnergyTimer = 0;
    this.ammoCapacityMultiplier = 1.0;
    this.coins = 0;
    this.upgradeLevels = { health: 0, energy: 0, ammo: 0 };
    this.restoreVitalsForReplay();
    this.syncCoinsDom();
    this.slots = new Array(10).fill(null);
    this.slots[0] = this.createItemFromTemplate('food_fried_meat', 1);
    this.slots[1] = this.createItemFromTemplate('food_ham', 1);
    this.selectSlot(0);
    this.refreshHud();
    this.onStateMutated?.();
  }

  exportSaveSnapshot(): SavedGameState['inventory'] {
    return {
      activeSlot: this.activeSlot,
      slots: this.slots.map((s) =>
        s
          ? {
              templateId: s.templateId,
              count: s.count,
              clip: s.clip,
              maxClip: s.maxClip,
              infiniteAmmo: s.infiniteAmmo
            }
          : null
      ),
      health: this.health,
      maxHealth: this.maxHealth,
      stamina: this.stamina,
      energy: this.energy,
      maxEnergy: this.maxEnergy,
      zeroEnergyTimer: this.zeroEnergyTimer,
      coins: this.coins,
      ammoCapacityMultiplier: this.ammoCapacityMultiplier,
      upgradeLevels: { ...this.upgradeLevels }
    };
  }

  async restoreSaveSnapshot(data: SavedGameState['inventory']) {
    this.maxHealth = Math.max(100, data.maxHealth || 100);
    this.health = Math.max(0, Math.min(this.maxHealth, data.health ?? this.maxHealth));
    this.stamina = Math.max(0, Math.min(100, data.stamina ?? 68));
    this.maxEnergy = Math.max(100, data.maxEnergy || 100);
    this.energy = Math.max(0, Math.min(this.maxEnergy, data.energy ?? this.maxEnergy));
    this.zeroEnergyTimer = Math.max(0, data.zeroEnergyTimer ?? 0);
    this.coins = Math.max(0, Math.floor(data.coins ?? 0));
    this.ammoCapacityMultiplier = Math.max(1.0, data.ammoCapacityMultiplier ?? 1.0);
    this.upgradeLevels = {
      health: data.upgradeLevels?.health ?? 0,
      energy: data.upgradeLevels?.energy ?? 0,
      ammo: data.upgradeLevels?.ammo ?? 0
    };

    const restoredSlots: (InventoryItem | null)[] = new Array(this.maxSlots).fill(null);
    const idsToPrepare: string[] = [];
    const srcSlots = Array.isArray(data.slots) ? data.slots : [];
    for (let i = 0; i < this.maxSlots && i < srcSlots.length; i++) {
      const entry = srcSlots[i];
      if (!entry || !ITEM_TEMPLATES[entry.templateId]) continue;
      const item = this.createItemFromTemplate(entry.templateId, entry.count, entry.clip);
      if (entry.maxClip > 0) item.maxClip = entry.maxClip;
      if (entry.infiniteAmmo) item.infiniteAmmo = true;
      restoredSlots[i] = item;
      idsToPrepare.push(entry.templateId);
    }
    this.slots = restoredSlots;
    this.activeSlot = Math.max(0, Math.min(this.maxSlots - 1, data.activeSlot ?? 0));

    if (idsToPrepare.length > 0) {
      await Promise.all([...new Set(idsToPrepare)].map((id) => this.prepareTemplateMesh(id)));
      this.generateThumbnailsForIds([...new Set(idsToPrepare)]);
    }

    this.syncCoinsDom();
    this.updateVitalBarsDom();
    this.refreshHud();
    this.notifySelectionChanged();
  }

  exportRemainingCoins(): SavedCoinSpot[] {
    const out: SavedCoinSpot[] = [];
    for (const p of this.pickups) {
      if (!p.collected && p.templateId === 'coin_stack') {
        out.push({ x: p.position.x, y: p.position.y, z: p.position.z, amount: p.amount });
      }
    }
    return out;
  }

  async spawnExactCoinPickups(spots: SavedCoinSpot[]) {
    this.clearCoinPickups();
    for (const s of spots) {
      await this.registerPickup('coin_stack', new THREE.Vector3(s.x, s.y, s.z), s.amount || 50, 0);
    }
  }

  /**
   * Vitals progression model:
   * - Eating food increases Health & Energy.
   * - Running improves Stamina slowly while slowly expending Energy (unless Energy Boost zero-drain timer is active).
   * - Standing still regenerates Energy slowly; crouching regenerates Energy at 2x speed.
   * - Health ONLY decreases on explicit damage (zombies / grenade blast radius).
   */
  updateVitals(delta: number, isMoving: boolean, isSprinting: boolean, isCrouching = false) {
    if (this.zeroEnergyTimer > 0) {
      this.zeroEnergyTimer = Math.max(0, this.zeroEnergyTimer - delta);
    }
    const drainScale = this.zeroEnergyTimer > 0 ? 0 : 1;
    if (isMoving && isSprinting && this.energy > 1) {
      this.stamina = Math.min(100, this.stamina + 4.2 * delta);
      this.energy = Math.max(0, this.energy - 0.90 * delta * drainScale);
    } else if (isMoving) {
      this.energy = Math.max(0, this.energy - (isCrouching ? 0.06 : 0.14) * delta * drainScale);
      this.stamina = Math.min(100, this.stamina + 1.0 * delta);
    } else {
      // Resting still recovers energy slowly; crouching recovers at double speed!
      const regenRate = isCrouching ? 3.2 : 1.6;
      this.energy = Math.min(this.maxEnergy, this.energy + regenRate * delta);
    }

    this.updateVitalBarsDom();
  }

  /**
   * Registers a collectible 3D pickup in the world (inside army boxes, near police vehicles/stations, or offices).
   */
  async registerPickup(
    templateId: string,
    pos: THREE.Vector3,
    amount = 1,
    respawnDelay = 25,
    pickupCooldown = 0,
    clipOverride?: number
  ): Promise<WorldPickupEntry | null> {
    const mesh = await this.createWeaponOrItemMesh(templateId, 'world');
    if (!mesh) return null;

    const holder = new THREE.Group();
    holder.add(mesh);

    const tpl = ITEM_TEMPLATES[templateId];

    // Lay long guns nearly flat horizontally for display in crates/tables; upright for knives/food/ammo/grenades
    if (tpl.grip === 'smg' || tpl.grip === 'shotgun' || tpl.grip === 'rifle') {
      mesh.position.y = 0.16;
      mesh.rotation.z = 0.14;
      mesh.rotation.x = 0.08;
    } else if (templateId === 'coin_stack') {
      mesh.position.y = 0.34;
    } else {
      mesh.position.y = 0.14;
    }

    holder.position.copy(pos);
    this.scene.add(holder);

    let sparkles: SparkleNode[] | undefined;
    if (templateId === 'coin_stack') {
      // Boost gold visibility + attach additive twinkle stars visible from afar
      mesh.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mat = (child as THREE.Mesh).material;
          if (mat && 'emissive' in mat) {
            const std = mat as THREE.MeshStandardMaterial;
            std.emissive = new THREE.Color(0xffb703);
            std.emissiveIntensity = 0.55;
          }
        }
      });

      sparkles = [];
      const starGeo = new THREE.OctahedronGeometry(0.18, 0);
      for (let s = 0; s < 5; s++) {
        const starMat = new THREE.MeshBasicMaterial({
          color: s % 2 === 0 ? 0xfff8c9 : 0xffd166,
          transparent: true,
          opacity: 0,
          blending: THREE.AdditiveBlending,
          depthWrite: false
        });
        const star = new THREE.Mesh(starGeo, starMat);
        const angle = (s / 5) * Math.PI * 2;
        const offset = new THREE.Vector3(Math.cos(angle) * 0.42, 0.42 + (s % 2) * 0.24, Math.sin(angle) * 0.42);
        star.position.copy(offset);
        holder.add(star);
        sparkles.push({ mesh: star, baseOffset: offset });
      }
    }

    const entry: WorldPickupEntry = {
      id: `pk_${this.pickups.length}_${templateId}`,
      templateId,
      amount,
      clipOverride,
      position: pos.clone(),
      baseY: pos.y,
      mesh: holder,
      collected: false,
      respawnDelay,
      respawnTimer: 0,
      pickupCooldown,
      bobPhase: Math.random() * Math.PI * 2,
      sparkles,
      sparkleCountdown: templateId === 'coin_stack' ? 0.1 + Math.random() * 0.8 : undefined,
      sparkleFlashTimer: 0
    };
    this.pickups.push(entry);
    return entry;
  }

  /** Removes all remaining coin pickups before spawning a new level's coins. */
  clearCoinPickups() {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      if (this.pickups[i].templateId === 'coin_stack') {
        this.scene.remove(this.pickups[i].mesh);
        this.pickups.splice(i, 1);
      }
    }
  }

  /**
   * Proximity collection loop + timed respawn handler for loot boxes.
   */
  updatePickups(playerPos: THREE.Vector3, delta: number) {
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const p = this.pickups[i];

      if (p.collected) {
        if (p.respawnDelay > 0) {
          p.respawnTimer -= delta;
          if (p.respawnTimer <= 0) {
            p.collected = false;
            p.mesh.visible = true;
          }
        }
        continue;
      }

      if (p.pickupCooldown > 0) {
        p.pickupCooldown -= delta;
      }

      const dx = playerPos.x - p.position.x;
      const dz = playerPos.z - p.position.z;
      const distSq = dx * dx + dz * dz;
      if (distSq > 70 * 70) {
        if (p.mesh.visible) p.mesh.visible = false;
        continue;
      }
      if (!p.mesh.visible) p.mesh.visible = true;

      p.bobPhase += delta * 2.2;
      p.mesh.rotation.y += delta * 1.1;
      p.mesh.position.y = p.baseY + Math.sin(p.bobPhase) * 0.04;

      if (p.sparkles && p.sparkles.length > 0) {
        // 10-15 sparkles per 10s => 0.65s - 1.00s random interval between twinkles
        p.sparkleCountdown = (p.sparkleCountdown ?? 0) - delta;
        if (p.sparkleCountdown <= 0) {
          p.sparkleCountdown = 0.65 + Math.random() * 0.35;
          p.sparkleFlashTimer = 0.32;
          for (const sp of p.sparkles) {
            sp.mesh.position.set(
              sp.baseOffset.x + (Math.random() - 0.5) * 0.22,
              sp.baseOffset.y + (Math.random() - 0.5) * 0.18,
              sp.baseOffset.z + (Math.random() - 0.5) * 0.22
            );
          }
        }
        if ((p.sparkleFlashTimer ?? 0) > 0) {
          p.sparkleFlashTimer = Math.max(0, (p.sparkleFlashTimer ?? 0) - delta);
          const t = 1 - (p.sparkleFlashTimer ?? 0) / 0.32;
          const pulse = Math.sin(t * Math.PI);
          for (let s = 0; s < p.sparkles.length; s++) {
            const sp = p.sparkles[s];
            const mat = sp.mesh.material as THREE.MeshBasicMaterial;
            mat.opacity = 0.95 * pulse;
            const sc = 0.4 + 2.3 * pulse;
            sp.mesh.scale.setScalar(sc);
            sp.mesh.rotation.y += delta * 6.0;
          }
        } else {
          for (const sp of p.sparkles) {
            (sp.mesh.material as THREE.MeshBasicMaterial).opacity = 0;
          }
        }
      }

      if (p.pickupCooldown > 0) continue;

      const dy = Math.abs(playerPos.y + 0.6 - p.position.y);
      if (distSq < 2.15 * 2.15 && dy < 2.2) {
        if (p.templateId === 'coin_stack') {
          this.addCoins(p.amount);
          this.showToast(`Collected: +${p.amount} Coins!`, '#ffd166');
          p.collected = true;
          p.mesh.visible = false;
          this.scene.remove(p.mesh);
          this.pickups.splice(i, 1);
          continue;
        }
        const added = this.addItem(p.templateId, p.amount, p.clipOverride);
        if (added) {
          const tpl = ITEM_TEMPLATES[p.templateId];
          this.showToast(`Collected: ${tpl.name}${p.amount > 1 ? ` (x${p.amount})` : ''}`, '#7bed9f');
          p.collected = true;
          p.mesh.visible = false;
          if (p.respawnDelay > 0) {
            p.respawnTimer = p.respawnDelay;
          } else {
            this.scene.remove(p.mesh);
            this.pickups.splice(i, 1);
          }
        } else {
          // Wait 2.5s before repeating "Inventory Full" warning
          p.pickupCooldown = 2.5;
        }
      }
    }
  }

  /**
   * Clones a cached, canonical-oriented weapon/food/ammo model (`-Z` forward muzzle/blade, `+Y` up).
   */
  async createWeaponOrItemMesh(
    templateId: string,
    mode: 'world' | 'hand' | 'fpv'
  ): Promise<THREE.Group | null> {
    const tpl = ITEM_TEMPLATES[templateId];
    if (!tpl) return null;

    const template = await this.prepareTemplateMesh(templateId);
    if (!template) return null;

    const clone = cloneSkinned(template);
    const scaleTarget =
      mode === 'world' ? tpl.worldLength : mode === 'fpv' ? tpl.fpvScale : tpl.handScale;

    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const sz = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(sz.x, sz.y, sz.z, 0.01);
    clone.scale.multiplyScalar(scaleTarget / maxDim);

    const wrap = new THREE.Group();
    wrap.add(clone);
    return wrap;
  }

  private async prepareTemplateMesh(templateId: string): Promise<THREE.Group | null> {
    const existing = this.templateMeshCache.get(templateId);
    if (existing) return existing;
    const pending = this.templateInFlight.get(templateId);
    if (pending) return pending;

    const task = this.buildTemplateMesh(templateId);
    this.templateInFlight.set(templateId, task);
    const res = await task;
    this.templateInFlight.delete(templateId);
    return res;
  }

  private normNodeName(name: string): string {
    return name.toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  private async buildTemplateMesh(templateId: string): Promise<THREE.Group | null> {
    const tpl = ITEM_TEMPLATES[templateId];
    if (!tpl) return null;

    const root = new THREE.Group();

    if (tpl.modelType === 'classic_pack') {
      if (!this.classicPackRaw) {
        const res = await this.loader.loadRaw('classic_weapons_pack');
        this.classicPackRaw = res?.object ?? null;
      }
      if (!this.classicPackRaw) return null;

      // Match sanitized Three.js GLTFLoader node names (spaces/dots become underscores) via alphanumeric normalization
      const targetNames = new Set([this.normNodeName(tpl.modelKey)]);
      if (tpl.magazineKey) targetNames.add(this.normNodeName(tpl.magazineKey));

      const combined = new THREE.Group();
      this.classicPackRaw.updateMatrixWorld(true);
      this.classicPackRaw.traverse((child) => {
        if (child.name && targetNames.has(this.normNodeName(child.name))) {
          const part = child.clone(true);
          if (child.parent) {
            part.applyMatrix4(child.parent.matrixWorld);
          }
          combined.add(part);
        }
      });

      if (combined.children.length === 0) {
        const keyNorm = this.normNodeName(tpl.modelKey);
        const nodes = extractNamedSubNodes(this.classicPackRaw, (n) => this.normNodeName(n) === keyNorm);
        if (nodes.length > 0) combined.add(nodes[0].group);
      }

      if (combined.children.length === 0) {
        console.warn('[Inventory] Missing classic_pack node for:', templateId, tpl.modelKey);
        return null;
      }
      this.stripShadowsAndConvert(combined);

      // Classic pack weapons/knives extend along +X; rotate +PI/2 around Y so muzzle/blade points -Z!
      // Grenades & standing bullets are tall on Y -> leave upright
      combined.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(combined);
      const center = b.getCenter(new THREE.Vector3());
      combined.position.sub(center);

      const orientGroup = new THREE.Group();
      orientGroup.add(combined);
      if (tpl.kind === 'weapon' || tpl.kind === 'melee') {
        orientGroup.rotation.y = Math.PI / 2;
      }

      orientGroup.updateMatrixWorld(true);
      const ob = new THREE.Box3().setFromObject(orientGroup);
      const oCenter = ob.getCenter(new THREE.Vector3());
      orientGroup.position.sub(oCenter);

      // For firearms & knives in hand, shift pivot back toward grip/handle (around +Z back third)
      if (tpl.kind === 'weapon') {
        const lenZ = ob.max.z - ob.min.z;
        orientGroup.position.z -= lenZ * 0.22;
      } else if (tpl.kind === 'melee') {
        const lenZ = ob.max.z - ob.min.z;
        orientGroup.position.z -= lenZ * 0.30;
      }
      root.add(orientGroup);
    } else if (tpl.modelType === 'food_pack') {
      if (!this.foodPackRaw) {
        const res = await this.loader.loadRaw('prop_food_pack');
        this.foodPackRaw = res?.object ?? null;
      }
      if (!this.foodPackRaw) return null;
      const keyNorm = this.normNodeName(tpl.modelKey);
      const items = extractNamedSubNodes(this.foodPackRaw, (n) => this.normNodeName(n) === keyNorm);
      if (items.length === 0) return null;
      const g = items[0].group.clone(true);
      this.stripShadowsAndConvert(g);
      const b = new THREE.Box3().setFromObject(g);
      g.position.sub(b.getCenter(new THREE.Vector3()));
      root.add(g);
    } else {
      const res = await this.loader.loadById(tpl.modelKey);
      if (!res) return null;
      const obj = res.object;
      this.stripShadowsAndConvert(obj);
      obj.updateMatrixWorld(true);

      if (tpl.id === 'fantasy_sword') {
        // Apply natural self-illumination via base gradient texture so sword glows in night with NO outer border/outline
        this.applySwordNightGlow(obj);
        // Extract the axis-aligned Sword mesh (ignoring Sketchfab artist pedestal display tilt)
        let swordMesh: THREE.Mesh | null = null;
        obj.traverse((c) => {
          if (!swordMesh && c instanceof THREE.Mesh) swordMesh = c;
        });
        const cleanSword = new THREE.Group();
        if (swordMesh) {
          const clonedMesh = (swordMesh as THREE.Mesh).clone();
          clonedMesh.position.set(0, 0, 0);
          clonedMesh.rotation.set(0, 0, 0);
          clonedMesh.scale.set(1, 1, 1);
          cleanSword.add(clonedMesh);
        } else {
          cleanSword.add(obj);
        }
        cleanSword.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(cleanSword);
        cleanSword.position.sub(box.getCenter(new THREE.Vector3()));

        // Raw local geometry has blade pointing along -Y and leather grip/pommel at +Y;
        // rotate +PI/2 around X so blade projects cleanly forward toward -Z and hilt at +Z.
        const alignWrap = new THREE.Group();
        alignWrap.add(cleanSword);
        alignWrap.rotation.x = Math.PI / 2;
        alignWrap.updateMatrixWorld(true);

        const fb = new THREE.Box3().setFromObject(alignWrap);
        alignWrap.position.sub(fb.getCenter(new THREE.Vector3()));
        // Shift so the middle of the leather wrap behind the crossguard sits inside palm origin (0, 0, 0)
        alignWrap.position.z -= (fb.max.z - fb.min.z) * 0.33;
        root.add(alignWrap);
      } else if (tpl.kind === 'ammo' || tpl.id === 'coin_stack') {
        // Center ammo box and coin bundle pickups cleanly without applying firearm barrel rotation/stock offsets
        const box = new THREE.Box3().setFromObject(obj);
        obj.position.sub(box.getCenter(new THREE.Vector3()));
        root.add(obj);
      } else if (tpl.id === 'pistol_9mm') {
        // Strip Sketchfab pedestal plane & detached spare clip, and level +28.6deg pitch so barrel aligns -Z horizontally
        const toRemove: THREE.Object3D[] = [];
        obj.traverse((c) => {
          const n = c.name.toLowerCase();
          if (n.includes('plane') || n.includes('clip')) {
            toRemove.push(c);
          }
        });
        for (const r of toRemove) r.parent?.remove(r);

        const levelGroup = new THREE.Group();
        levelGroup.add(obj);
        levelGroup.rotation.x = 0.4984;
        levelGroup.updateMatrixWorld(true);

        const box = new THREE.Box3().setFromObject(levelGroup);
        const size = box.getSize(new THREE.Vector3());
        levelGroup.position.sub(box.getCenter(new THREE.Vector3()));

        const alignWrap = new THREE.Group();
        alignWrap.add(levelGroup);
        if (size.x > size.z) {
          alignWrap.rotation.y = Math.PI / 2;
        }
        alignWrap.updateMatrixWorld(true);
        const ab = new THREE.Box3().setFromObject(alignWrap);
        const zSpan = Math.max(0.01, ab.max.z - ab.min.z);
        const frontY = this.measureSliceHeight(alignWrap, ab.min.z, ab.min.z + zSpan * 0.22);
        const backY = this.measureSliceHeight(alignWrap, ab.max.z - zSpan * 0.22, ab.max.z);
        if (frontY > backY * 1.15) {
          alignWrap.rotation.y += Math.PI;
        }
        alignWrap.updateMatrixWorld(true);
        const fb = new THREE.Box3().setFromObject(alignWrap);
        alignWrap.position.sub(fb.getCenter(new THREE.Vector3()));
        alignWrap.position.z -= (fb.max.z - fb.min.z) * 0.22;
        root.add(alignWrap);
      } else {
        // Center and orient standalone GLB guns so thin muzzle points toward -Z
        const box = new THREE.Box3().setFromObject(obj);
        const size = box.getSize(new THREE.Vector3());
        obj.position.sub(box.getCenter(new THREE.Vector3()));

        const alignWrap = new THREE.Group();
        alignWrap.add(obj);
        if (size.x > size.z) {
          alignWrap.rotation.y = Math.PI / 2;
        }
        alignWrap.updateMatrixWorld(true);

        // Determine which end (-Z vs +Z) is narrower (barrel) vs taller/wider (stock/hammer)
        const ab = new THREE.Box3().setFromObject(alignWrap);
        const zMin = ab.min.z;
        const zMax = ab.max.z;
        const zSpan = Math.max(0.01, zMax - zMin);
        const frontY = this.measureSliceHeight(alignWrap, zMin, zMin + zSpan * 0.22);
        const backY = this.measureSliceHeight(alignWrap, zMax - zSpan * 0.22, zMax);
        // Barrel end is vertically thinner than stock/grip/hammer end!
        if (frontY > backY * 1.15) {
          alignWrap.rotation.y += Math.PI;
        }

        alignWrap.updateMatrixWorld(true);
        const fb = new THREE.Box3().setFromObject(alignWrap);
        alignWrap.position.sub(fb.getCenter(new THREE.Vector3()));
        alignWrap.position.z -= (fb.max.z - fb.min.z) * 0.22;
        root.add(alignWrap);
      }
    }

    this.templateMeshCache.set(templateId, root);
    return root;
  }

  private applySwordNightGlow(obj: THREE.Object3D) {
    obj.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !child.material) return;
      const makeGlowMat = (m: THREE.Material) => {
        const cloned = m.clone();
        if (cloned instanceof THREE.MeshLambertMaterial || cloned instanceof THREE.MeshStandardMaterial) {
          cloned.emissive = new THREE.Color(0xdcf4ff);
          cloned.emissiveMap = cloned.map ?? null;
          cloned.emissiveIntensity = cloned.map ? 0.92 : 0.45;
          cloned.needsUpdate = true;
        }
        return cloned;
      };
      child.material = Array.isArray(child.material)
        ? child.material.map(makeGlowMat)
        : makeGlowMat(child.material);
    });
  }

  private measureSliceHeight(obj: THREE.Object3D, z0: number, z1: number): number {
    let minY = Infinity;
    let maxY = -Infinity;
    const v = new THREE.Vector3();
    obj.traverse((c) => {
      if (!(c instanceof THREE.Mesh) || !c.geometry) return;
      const pos = c.geometry.attributes.position;
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(c.matrixWorld);
        if (v.z >= z0 && v.z <= z1) {
          if (v.y < minY) minY = v.y;
          if (v.y > maxY) maxY = v.y;
        }
      }
    });
    return maxY > minY ? maxY - minY : 0;
  }

  private stripShadowsAndConvert(obj: THREE.Object3D) {
    obj.traverse((c) => {
      if (c instanceof THREE.Mesh) {
        c.castShadow = false;
        c.receiveShadow = false;
      }
    });
  }

  showToast(_text: string, _color = '#7bed9f') {
    // Prompt toast messages disabled cleanly per user request.
  }

  private buildHotbarDom() {
    const container = document.getElementById('hud-hotbar');
    if (!container) return;
    container.innerHTML = '';
    for (let i = 0; i < this.maxSlots; i++) {
      const slot = document.createElement('div');
      slot.className = 'hotbar-slot';
      slot.id = `hotbar-slot-${i}`;
      const labelKey = i === 9 ? '0' : String(i + 1);
      slot.innerHTML = `<span class="slot-key">${labelKey}</span><div class="slot-icon"></div><div class="slot-name"></div><span class="slot-count"></span>`;
      container.appendChild(slot);
    }
  }

  refreshHud() {
    for (let i = 0; i < this.maxSlots; i++) {
      const el = document.getElementById(`hotbar-slot-${i}`);
      if (!el) continue;
      el.classList.toggle('active', i === this.activeSlot);

      const item = this.slots[i];
      const iconEl = el.querySelector('.slot-icon') as HTMLElement | null;
      const nameEl = el.querySelector('.slot-name') as HTMLElement | null;
      const countEl = el.querySelector('.slot-count') as HTMLElement | null;

      if (!item) {
        if (iconEl) iconEl.innerHTML = '';
        if (nameEl) nameEl.innerText = 'Empty';
        if (countEl) countEl.innerText = '';
        el.style.opacity = i === this.activeSlot ? '1' : '0.62';
      } else {
        el.style.opacity = '1';
        if (iconEl) {
          const thumbUrl = this.thumbnailUrls.get(item.templateId);
          if (thumbUrl) {
            iconEl.innerHTML = `<img class="slot-thumb" src="${thumbUrl}" alt="${item.shortName}" />`;
          } else {
            iconEl.innerText = item.shortName.slice(0, 3).toUpperCase();
          }
        }
        if (nameEl) nameEl.innerText = item.shortName;
        if (countEl) {
          if (item.kind === 'weapon') {
            const reserve = item.caliber ? this.getCaliberReserve(item.caliber) : 0;
            countEl.innerText = item.infiniteAmmo ? '∞/∞' : `${item.clip}/${reserve}`;
            countEl.style.color = item.infiniteAmmo ? '#7bed9f' : item.clip === 0 && reserve === 0 ? '#ff4757' : item.clip === 0 ? '#ff6b6b' : '#feca57';
          } else if (item.kind === 'melee') {
            countEl.innerText = '∞';
            countEl.style.color = '#70a1ff';
          } else {
            countEl.innerText = `x${item.count}`;
            countEl.style.color = '#7bed9f';
          }
        }
      }
    }

    const pill = document.getElementById('active-weapon-pill');
    if (pill) {
      const active = this.activeItem;
      if (!active) {
        pill.innerText = `Slot ${this.activeSlot === 9 ? '0' : this.activeSlot + 1} • Empty Hands`;
      } else if (active.kind === 'weapon' && active.caliber) {
        const cal = CALIBERS[active.caliber];
        const reserve = this.getCaliberReserve(active.caliber);
        pill.innerText = active.infiniteAmmo
          ? `${active.name} (${cal.shortName}) • ∞/∞ (UNLIMITED)`
          : `${active.name} (${cal.shortName}) • ${active.clip}/${reserve} (Mag ${active.maxClip})`;
      } else if (active.kind === 'ammo' && active.caliber) {
        pill.innerText = `${active.name} (x${active.count}) • Fits ${CALIBERS[active.caliber].shortName} Guns`;
      } else if (active.kind === 'melee') {
        pill.innerText = `${active.name} • Melee Slash [LMB]`;
      } else if (active.kind === 'grenade') {
        pill.innerText = `${active.name} (x${active.count}) • Throw [LMB]`;
      } else if (active.kind === 'food') {
        pill.innerText = `${active.name} (x${active.count}) • Eat [LMB]`;
      } else if (active.kind === 'utility') {
        pill.innerText = `${active.name} • Upgraded Torch Beam Active`;
      }
    }

    this.updateVitalBarsDom();
  }

  private updateVitalBarsDom() {
    const hBar = document.getElementById('health-bar-fill');
    const sBar = document.getElementById('stamina-bar-fill');
    const eBar = document.getElementById('energy-bar-fill');
    if (hBar) {
      const healthPct = (this.health / Math.max(1, this.maxHealth)) * 100;
      hBar.style.width = `${Math.max(0, Math.min(100, healthPct)).toFixed(1)}%`;
    }
    if (sBar) sBar.style.width = `${Math.max(0, Math.min(100, this.stamina)).toFixed(1)}%`;
    if (eBar) {
      const energyPct = (this.energy / Math.max(1, this.maxEnergy)) * 100;
      eBar.style.width = `${Math.max(0, Math.min(100, energyPct)).toFixed(1)}%`;
    }
  }
}
