import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { SpatialCollisionSystem } from './collision.ts';
import { PlayerController } from './player.ts';
import { InventorySystem } from './inventory.ts';
import { ModelLoader } from './modelLoader.ts';
import { rigCitizenPrototype, loadZombieMixamoClips } from './citizenRig.ts';
import { TOWER_ALPHA_POS } from './buildings/tower10.ts';
import { SCHOOL_POS } from './buildings/school.ts';
import { CityBuildingMeta } from './buildings/cityBuildings.ts';
import { showLoadingScreen, updateLoadingProgress, hideLoadingScreen, nextAnimationFrame } from './loadingUi.ts';
import type { SavedCoinSpot, SavedGameState, SavedLevelCompleteBreakdown } from './saveSystem.ts';

export type ZombieRole = 'citizen' | 'protector' | 'demon';
export type EnemyWeaponType = 'none' | 'pistol_rifle' | 'smg_pistol' | 'grenade' | 'demon_spell';

export interface ZombieRaycastHit {
  zombie: ZombieEntity;
  point: THREE.Vector3;
  normal: THREE.Vector3;
  distance: number;
  isHeadshot: boolean;
}

interface DemonLevelConfig {
  level: number;
  demonHp: number;
  demonSpeed: number;
  demonMeleeDmg: number; // 0 for Level 1 (zero attacking)
  demonWeapon: EnemyWeaponType;
  protectorCount: number;
  armedProtectorCount: number;
  protectorHp: number;
  protectorSpeed: number;
  protectorMeleeDmg: number;
}

const TOTAL_CITIZEN_ZOMBIES = 90;
const INITIAL_SPAWN_RADIUS_M = 50;
const RUIN_CITIZEN_EXCLUSION_M = 30;
const RUIN_PLAYER_TRIGGER_M = 20;
interface ProtectorLimitConfig {
  maxActive: number;
  maxTotal: number;
}

const PROTECTOR_LIMITS_BY_LEVEL: Record<number, ProtectorLimitConfig> = {
  1: { maxActive: 15, maxTotal: Infinity },
  2: { maxActive: 15, maxTotal: Infinity },
  3: { maxActive: 5, maxTotal: 20 },
  4: { maxActive: 10, maxTotal: 40 },
  5: { maxActive: 20, maxTotal: 40 }
};

function getProtectorLimits(level: number): ProtectorLimitConfig {
  return PROTECTOR_LIMITS_BY_LEVEL[level] ?? { maxActive: 15, maxTotal: Infinity };
}

const DEMON_LEVELS: DemonLevelConfig[] = [
  { level: 1, demonHp: 250, demonSpeed: 2.2, demonMeleeDmg: 0, demonWeapon: 'none', protectorCount: 3, armedProtectorCount: 0, protectorHp: 120, protectorSpeed: 3.1, protectorMeleeDmg: 6 },
  { level: 2, demonHp: 400, demonSpeed: 2.8, demonMeleeDmg: 10, demonWeapon: 'none', protectorCount: 3, armedProtectorCount: 0, protectorHp: 150, protectorSpeed: 3.4, protectorMeleeDmg: 9 },
  { level: 3, demonHp: 600, demonSpeed: 3.2, demonMeleeDmg: 15, demonWeapon: 'none', protectorCount: 4, armedProtectorCount: 0, protectorHp: 190, protectorSpeed: 3.7, protectorMeleeDmg: 12 },
  { level: 4, demonHp: 850, demonSpeed: 3.5, demonMeleeDmg: 20, demonWeapon: 'pistol_rifle', protectorCount: 6, armedProtectorCount: 0, protectorHp: 230, protectorSpeed: 4.0, protectorMeleeDmg: 15 },
  { level: 5, demonHp: 1300, demonSpeed: 4.1, demonMeleeDmg: 30, demonWeapon: 'grenade', protectorCount: 7, armedProtectorCount: 4, protectorHp: 280, protectorSpeed: 4.3, protectorMeleeDmg: 18 }
];

function getProtectorSpawnIntervalSec(level: number): number {
  if (level <= 1) return 4.0;
  if (level === 2) return 3.0;
  if (level === 3 || level === 4) return 2.0;
  return 1.0;
}

interface EnemyGrenade {
  mesh: THREE.Object3D;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  fuse: number;
  isSpell?: boolean;
  spellDmg?: number;
}

export class ZombieEntity {
  role: ZombieRole;
  level: number;
  weaponType: EnemyWeaponType;
  mesh: THREE.Group;
  modelRoot: THREE.Object3D;
  position: THREE.Vector3;
  yaw = Math.random() * Math.PI * 2;
  health: number;
  maxHealth: number;
  speed: number;
  meleeDamage: number;
  collisionRadius: number;
  collisionHeight: number;
  isDead = false;
  corpseTimer = 0;
  totalCorpseDuration = 0;
  private deathFallElapsed = 0;
  isFloatingInRuin = false;
  baseFloatY = 0;

  // Citizen sight & random wander state
  isChasing = false;
  private visionMemoryTimer = 0;
  private damageAlertTimer = 0;
  private visionCheckCooldown = Math.random() * 0.15;
  private wanderTurnTimer = 1.5 + Math.random() * 4.0;
  private wanderSpeedFactor = 0.45 + Math.random() * 0.2;

  private attackCooldown = 0;
  private rangedCooldown = 1.0 + Math.random() * 1.4;
  private walkCycle = Math.random() * 10;
  private flinchTimer = 0;
  private lungeTimer = 0;
  private hpBarTimer = 0;
  private distantDeltaAccum = 0;
  private distantFrameTick = Math.floor(Math.random() * 4);
  private groundCheckTimer = Math.random() * 0.16;

  healthBarMesh: THREE.Sprite | null = null;
  private hpCanvas: HTMLCanvasElement | null = null;
  private hpCtx: CanvasRenderingContext2D | null = null;
  private hpTexture: THREE.CanvasTexture | null = null;
  private clonedMaterials: THREE.MeshLambertMaterial[] = [];
  private mixer: THREE.AnimationMixer | null = null;
  private animActions: Record<string, THREE.AnimationAction> = {};
  activeAnimName = '';
  hasBrokenFree = false;
  private demonCombatState: 'hover' | 'chase' | 'attack' = 'hover';
  private demonAttackTimer = 0;
  private demonAttackDuration = 1.05;
  private demonAttackHitTime = 0.42;
  private demonAttackDealt = false;
  private demonAttackKind: 'attack1' | 'attack2' = 'attack1';
  private demonAttackParity = 0;
  private demonSpellCooldown = 3.0;
  private deathAnimStopped = false;
  chosenDeathAnim = '';
  private protectorAttackLock = 0;

  constructor(
    role: ZombieRole,
    level: number,
    proto: THREE.Object3D,
    pos: THREE.Vector3,
    hp: number,
    speed: number,
    meleeDamage: number,
    weaponType: EnemyWeaponType,
    anims: THREE.AnimationClip[] = []
  ) {
    this.role = role;
    this.level = level;
    this.weaponType = weaponType;
    this.position = pos.clone();
    this.maxHealth = hp;
    this.health = hp;
    this.speed = speed;
    this.meleeDamage = meleeDamage;

    // Demon Zombie increases +25% scale per level (L1: 1.0x @ 2.28m, L2: 1.25x, L3: 1.56x, etc.)
    const levelScale = role === 'demon' ? Math.pow(1.25, Math.max(0, level - 1)) : 1.0;
    const baseHeight = role === 'demon' ? 2.28 : role === 'protector' ? 1.92 : 1.75;
    this.collisionRadius = (role === 'demon' ? 0.52 : 0.42) * levelScale;
    this.collisionHeight = baseHeight * levelScale;

    this.mesh = new THREE.Group();
    this.mesh.position.copy(this.position);

    // Clone with SkeletonUtils so rigged SkinnedMeshes (demon.glb & slasher necromorph) bind bones cleanly
    const innerModel = cloneSkinned(proto);
    this.modelRoot = new THREE.Group();
    this.modelRoot.add(innerModel);
    this.modelRoot.scale.setScalar(levelScale);

    if (anims.length > 0) {
      this.mixer = new THREE.AnimationMixer(innerModel);
      if (role === 'demon') {
        for (const clip of anims) {
          const act = this.mixer.clipAction(clip);
          if (clip.name === 'attack1' || clip.name === 'attack2') {
            act.setLoop(THREE.LoopOnce, 1);
            act.clampWhenFinished = true;
            if (clip.name === 'attack2') act.timeScale = 1.75;
          } else {
            act.setLoop(THREE.LoopRepeat, Infinity);
            if (clip.name === 'run') act.timeScale = 1.15;
          }
          this.animActions[clip.name] = act;
        }
        this.playAnim('hover', 0);
      } else {
        for (const clip of anims) {
          const act = this.mixer.clipAction(clip);
          if (clip.name === 'death1' || clip.name === 'death2' || clip.name === 'attack') {
            act.setLoop(THREE.LoopOnce, 1);
            act.clampWhenFinished = true;
            if (clip.name === 'attack') act.timeScale = 1.65;
          } else {
            act.setLoop(THREE.LoopRepeat, Infinity);
            if (clip.name === 'walk') act.timeScale = 0.9 + Math.random() * 0.25;
            else if (clip.name === 'run') act.timeScale = 1.05 + Math.random() * 0.15;
          }
          this.animActions[clip.name] = act;
        }
        if (this.animActions['walk']) {
          this.playAnim('walk', 0);
          this.animActions['walk'].time = Math.random() * (this.animActions['walk'].getClip().duration || 1);
        } else {
          const action = this.mixer.clipAction(anims[0]);
          action.timeScale = 0.85 + Math.random() * 0.35;
          action.play();
        }
      }
    }

    // Share prototype materials across all zombies so GPU batches/state stay tiny (cloned lazily only if setBodyColor is called)
    this.mesh.add(this.modelRoot);

    // Attach visible weapon prop if armed (Demons use Mixamo spell casting/claws rather than firearm box props)
    if (weaponType !== 'none' && role !== 'demon') {
      const gunColor = weaponType === 'grenade' ? 0x2f6b2f : 0x1e272e;
      const gunMesh = new THREE.Mesh(
        weaponType === 'grenade' ? new THREE.SphereGeometry(0.13, 8, 8) : new THREE.BoxGeometry(0.09, 0.12, 0.55),
        new THREE.MeshLambertMaterial({ color: gunColor })
      );
      gunMesh.position.set(0.28 * levelScale, 1.45 * levelScale, 0.65 * levelScale);
      this.mesh.add(gunMesh);
    }
  }

  private playAnim(name: string, fadeSec = 0.18, forceRestart = false) {
    const next = this.animActions[name];
    if (!next) return;
    if (this.activeAnimName === name && !forceRestart) return;
    const prev = this.activeAnimName ? this.animActions[this.activeAnimName] : undefined;
    next.reset();
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next && fadeSec > 0) {
      prev.crossFadeTo(next, fadeSec, false);
    }
    this.activeAnimName = name;
  }

  private startDemonAttack(kind: 'attack1' | 'attack2') {
    this.demonCombatState = 'attack';
    this.demonAttackKind = kind;
    this.demonAttackTimer = 0;
    this.demonAttackDealt = false;
    if (kind === 'attack1') {
      this.demonAttackDuration = 1.05;
      this.demonAttackHitTime = 0.42;
    } else {
      this.demonAttackDuration = 1.85;
      this.demonAttackHitTime = 0.86;
    }
    this.playAnim(kind, 0.15, true);
  }

  private updateDemonGroundCombat(
    delta: number,
    playerPos: THREE.Vector3,
    toPlayer: THREE.Vector3,
    dist: number,
    collision: SpatialCollisionSystem,
    onMeleeHit: (dmg: number, isDemon: boolean) => void,
    onRangedFire: (origin: THREE.Vector3, target: THREE.Vector3, weapon: EnemyWeaponType, level: number) => void
  ) {
    const levelScale = Math.pow(1.25, Math.max(0, this.level - 1));
    const meleeRange = Math.max(2.6, 2.35 * levelScale);
    this.yaw = Math.atan2(toPlayer.x, toPlayer.z);
    if (this.attackCooldown > 0) this.attackCooldown -= delta;
    if (this.demonSpellCooldown > 0) this.demonSpellCooldown -= delta;

    if (this.demonCombatState === 'attack') {
      this.demonAttackTimer += delta;
      if (!this.demonAttackDealt && this.demonAttackTimer >= this.demonAttackHitTime) {
        this.demonAttackDealt = true;
        if (this.demonAttackKind === 'attack1') {
          if (dist <= meleeRange + 1.15) {
            onMeleeHit(this.meleeDamage, true);
          }
        } else {
          const spellOrigin = this.position.clone().add(new THREE.Vector3(0, 1.45 * levelScale, 0));
          const spellTarget = playerPos.clone().add(new THREE.Vector3(0, 1.1, 0));
          onRangedFire(spellOrigin, spellTarget, 'demon_spell', this.level);
          if (dist <= 18.0) {
            onMeleeHit(Math.max(10, Math.round(this.meleeDamage * 0.8)), true);
          }
          // Level 4: minimum 6s between cast spells; Level 5: minimum 9s between cast spells
          this.demonSpellCooldown = (this.level >= 5 ? 9.0 : 6.0) + Math.random() * 2.0;
        }
      }
      if (this.demonAttackTimer >= this.demonAttackDuration) {
        this.demonCombatState = 'chase';
        this.attackCooldown = 0.75;
        this.playAnim('run', 0.22);
      }
    } else {
      this.playAnim('run', 0.2);
      if (dist <= meleeRange && this.attackCooldown <= 0) {
        if (this.level === 2) {
          this.demonCombatState = 'attack';
          this.demonAttackKind = 'attack1';
          this.demonAttackTimer = 0;
          this.demonAttackDealt = false;
          this.demonAttackDuration = 0.85;
          this.demonAttackHitTime = 0.36;
          this.playAnim('attack', 0.14, true);
        } else if (this.level === 3) {
          this.startDemonAttack('attack1');
        } else {
          const useSpell = this.demonAttackParity % 2 === 1 && this.demonSpellCooldown <= 0;
          this.demonAttackParity++;
          this.startDemonAttack(useSpell ? 'attack2' : 'attack1');
        }
      } else if (this.level >= 4 && dist > meleeRange + 1.8 && dist <= 28 && this.demonSpellCooldown <= 0) {
        this.startDemonAttack('attack2');
      } else if (dist > meleeRange * 0.78) {
        const chaseSpeed = this.speed * (this.level >= 4 ? 1.18 : 1.06);
        const moveStep = chaseSpeed * delta;
        const blocked = this.moveWithCollision(toPlayer.x * moveStep, toPlayer.z * moveStep, collision);
        if (blocked) {
          this.moveWithCollision(-toPlayer.z * moveStep, toPlayer.x * moveStep, collision);
        }
      }
    }

    const floorH = collision.findGroundHeightBelow(this.position, this.collisionRadius, 1.8);
    const groundY = floorH !== null ? floorH : collision.getGroundFloorY(this.position.x, this.position.z);
    if (this.position.y > groundY + 0.05) {
      this.position.y = Math.max(groundY, this.position.y - delta * 6.5);
    } else {
      this.position.y = groundY;
    }
    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.yaw;
    this.modelRoot.position.y = 0;
    this.modelRoot.rotation.set(0, 0, 0);
    if (this.mixer) {
      this.mixer.update(delta);
    }
  }

  private ensureHealthBar() {
    if (this.healthBarMesh) return;
    this.hpCanvas = document.createElement('canvas');
    this.hpCanvas.width = 256;
    this.hpCanvas.height = 64;
    this.hpCtx = this.hpCanvas.getContext('2d')!;
    this.hpCtx.imageSmoothingEnabled = false;
    this.hpTexture = new THREE.CanvasTexture(this.hpCanvas);
    this.hpTexture.magFilter = THREE.NearestFilter;
    this.hpTexture.minFilter = THREE.NearestFilter;
    const barMat = new THREE.SpriteMaterial({
      map: this.hpTexture,
      transparent: true,
      depthTest: false
    });
    this.healthBarMesh = new THREE.Sprite(barMat);
    this.healthBarMesh.scale.set(1.5, 0.38, 1);
    this.healthBarMesh.position.y = this.collisionHeight + 0.45;
    this.healthBarMesh.visible = false;
    this.mesh.add(this.healthBarMesh);
  }

  /**
   * Changes the zombie's body color cleanly across meshes (lazily clones materials only if invoked).
   */
  setBodyColor(colorHex: number, emissiveHex?: number, emissiveIntensity = 0.3) {
    if (this.clonedMaterials.length === 0) {
      this.modelRoot.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material) {
          if (Array.isArray(child.material)) {
            child.material = child.material.map((m) => {
              const c = m.clone() as THREE.MeshLambertMaterial;
              this.clonedMaterials.push(c);
              return c;
            });
          } else {
            const c = child.material.clone() as THREE.MeshLambertMaterial;
            this.clonedMaterials.push(c);
            child.material = c;
          }
        }
      });
    }
    const col = new THREE.Color(colorHex);
    const em = emissiveHex !== undefined ? new THREE.Color(emissiveHex) : col;
    for (const mat of this.clonedMaterials) {
      mat.color.copy(col);
      if ('emissive' in mat && mat.emissive) {
        mat.emissive.copy(em);
        mat.emissiveIntensity = emissiveIntensity;
      }
      mat.needsUpdate = true;
    }
  }

  renderHealthBar() {
    this.ensureHealthBar();
    const ctx = this.hpCtx!;
    ctx.clearRect(0, 0, 256, 64);
    const ratio = Math.max(0, Math.min(1, this.health / this.maxHealth));

    // 1. Pixel-art Red Heart on the left (matching user reference)
    const px = 4;
    const ox = 8;
    const oy = 12;
    const heart = [
      '..BB.BB..',
      '.BRRBRRB.',
      'BRWRRRRRB',
      'BRRRRRRRB',
      'BRRRRRRRB',
      '.BRRRRRB.',
      '..BRRRB..',
      '...BRB...',
      '....B....'
    ];
    for (let y = 0; y < heart.length; y++) {
      for (let x = 0; x < heart[y].length; x++) {
        const ch = heart[y][x];
        if (ch === '.') continue;
        ctx.fillStyle = ch === 'B' ? '#111111' : ch === 'W' ? '#ff9aa2' : '#d11226';
        ctx.fillRect(ox + x * px, oy + y * px, px, px);
      }
    }

    // 2. Pixel-art Horizontal Health Bar with black pixel border & highlight
    const bx = 56;
    const by = 14;
    const bw = 190;
    const bh = 32;

    // Outer black pixel border (chamfered corners)
    ctx.fillStyle = '#111111';
    ctx.fillRect(bx + 4, by, bw - 8, bh);
    ctx.fillRect(bx, by + 4, bw, bh - 8);

    // Dark inner track
    ctx.fillStyle = '#1b2216';
    ctx.fillRect(bx + 4, by + 4, bw - 8, bh - 8);

    // Fill bar (green >50%, amber >25%, red <=25%)
    const fillW = Math.max(0, Math.round((bw - 8) * ratio));
    if (fillW > 0) {
      ctx.fillStyle = ratio > 0.5 ? '#2f8a1e' : ratio > 0.25 ? '#d98a1a' : '#c92a2a';
      ctx.fillRect(bx + 4, by + 4, fillW, bh - 8);
      // Pixel highlight
      ctx.fillStyle = ratio > 0.5 ? '#7bed9f' : ratio > 0.25 ? '#ffd28a' : '#ff8787';
      ctx.fillRect(bx + 6, by + 6, Math.min(8, fillW), 4);
    }

    this.hpTexture!.needsUpdate = true;
  }

  takeDamage(amount: number, source: 'sword' | 'knife' | 'gun' | 'explosion' = 'gun'): boolean {
    if (this.isDead) return false;
    // Demons across Levels 1–5 are immune to firearms, knives, and explosions — only the Fantasy Sword can slay them!
    if (this.role === 'demon' && source !== 'sword') {
      this.hpBarTimer = 5.0;
      this.renderHealthBar();
      if (this.healthBarMesh) this.healthBarMesh.visible = true;
      return false;
    }
    this.health = Math.max(0, this.health - amount);
    this.flinchTimer = 0.16;
    this.hpBarTimer = 5.0;
    // Briefly alert zombie when damaged (still drops back to wander if escaped >10m out of sight)
    this.isChasing = true;
    this.visionMemoryTimer = 1.8;
    this.damageAlertTimer = 1.4;
    this.renderHealthBar();
    if (this.healthBarMesh) this.healthBarMesh.visible = true;

    if (this.health <= 0) {
      this.isDead = true;
      this.totalCorpseDuration = 30 + Math.random() * 15;
      this.corpseTimer = this.totalCorpseDuration;
      this.deathFallElapsed = 0;
      if (this.healthBarMesh) this.healthBarMesh.visible = false;
      this.isChasing = false;
      const deathChoices = ['death1', 'death2'].filter((n) => Boolean(this.animActions[n]));
      if (deathChoices.length > 0) {
        this.chosenDeathAnim = deathChoices[Math.floor(Math.random() * deathChoices.length)];
        this.modelRoot.position.y = 0;
        this.modelRoot.rotation.set(0, 0, 0);
        this.playAnim(this.chosenDeathAnim, 0.12, true);
      }
      return true;
    }
    return false;
  }

  private checkPlayerInVision(delta: number, playerPos: THREE.Vector3, collision: SpatialCollisionSystem): boolean {
    this.visionCheckCooldown -= delta;
    if (this.visionCheckCooldown > 0) {
      return this.isChasing;
    }
    this.visionCheckCooldown = 0.15;

    const toPlayer = new THREE.Vector3(playerPos.x - this.position.x, 0, playerPos.z - this.position.z);
    const horizDist = toPlayer.length();

    const maxSightDist = this.isChasing ? 28.0 : 24.0;
    let hasClearLOS = false;

    if (horizDist <= maxSightDist) {
      if (horizDist > 0.001) toPlayer.divideScalar(horizDist);
      const facing = new THREE.Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      // Before detecting player, strictly require front vision cone; while chasing allow wider peripheral arc
      const minDot = this.isChasing ? -0.15 : 0.2;
      const inCone = facing.dot(toPlayer) > minDot;

      if (inCone) {
        // Raycast from zombie eye height to player eye height so buildings/walls/cars block sight
        const eyeOrigin = this.position.clone().add(new THREE.Vector3(0, 1.45, 0));
        const targetEye = playerPos.clone().add(new THREE.Vector3(0, 1.35, 0));
        const rayVec = targetEye.sub(eyeOrigin);
        const rayLen = rayVec.length();
        if (rayLen <= 0.05) {
          hasClearLOS = true;
        } else {
          rayVec.divideScalar(rayLen);
          const wallHit = collision.raycastWorld(eyeOrigin, rayVec, rayLen - 0.35);
          hasClearLOS = !wallHit;
        }
      }
    }

    if (hasClearLOS) {
      this.isChasing = true;
      this.visionMemoryTimer = 1.6;
      return true;
    }

    // Once player escapes out of sight beyond 10m radius, stop following and wander randomly
    if (horizDist > 10.0 && this.damageAlertTimer <= 0) {
      if (this.isChasing) {
        this.isChasing = false;
        this.visionMemoryTimer = 0;
        this.yaw += (Math.random() > 0.5 ? 1 : -1) * (0.9 + Math.random() * 1.4);
        this.wanderTurnTimer = 1.5 + Math.random() * 2.5;
      }
      return false;
    }

    // Within 10m (or immediately after gunshot hit), keep brief close-quarters awareness until memory expires
    if (this.isChasing && this.visionMemoryTimer > 0) {
      return true;
    }

    if (this.isChasing) {
      this.isChasing = false;
      this.yaw += (Math.random() > 0.5 ? 1 : -1) * (0.9 + Math.random() * 1.4);
      this.wanderTurnTimer = 1.5 + Math.random() * 2.5;
    }
    return false;
  }

  /**
   * Moves horizontally with wall-sliding via SpatialCollisionSystem so zombies never pass into objects.
   * Returns true if both X and Z were blocked.
   */
  private moveWithCollision(dx: number, dz: number, collision: SpatialCollisionSystem): boolean {
    const stepUp = 0.45;
    let moved = false;

    const nextX = this.position.x + dx;
    const stepX = collision.tryHorizontalMove(
      this.position.x,
      this.position.y,
      this.position.z,
      nextX,
      this.position.z,
      this.collisionRadius,
      this.collisionHeight,
      stepUp,
      true
    );
    if (stepX !== null) {
      this.position.x = nextX;
      this.position.y = Math.max(this.position.y, stepX);
      moved = true;
    }

    const nextZ = this.position.z + dz;
    const stepZ = collision.tryHorizontalMove(
      this.position.x,
      this.position.y,
      this.position.z,
      this.position.x,
      nextZ,
      this.collisionRadius,
      this.collisionHeight,
      stepUp,
      true
    );
    if (stepZ !== null) {
      this.position.z = nextZ;
      this.position.y = Math.max(this.position.y, stepZ);
      moved = true;
    }

    return !moved;
  }

  update(
    delta: number,
    playerPos: THREE.Vector3,
    _camQuat: THREE.Quaternion,
    collision: SpatialCollisionSystem,
    onMeleeHit: (dmg: number, isDemon: boolean) => void,
    onRangedFire: (origin: THREE.Vector3, target: THREE.Vector3, weapon: EnemyWeaponType, level: number) => void,
    ruinCenter?: THREE.Vector3 | null,
    ruinDiscovered = false
  ) {
    if (this.hpBarTimer > 0 && this.healthBarMesh) {
      this.hpBarTimer -= delta;
      if (this.hpBarTimer <= 0) this.healthBarMesh.visible = false;
    }

    if (this.isDead) {
      this.corpseTimer = Math.max(0, this.corpseTimer - delta);
      if (this.healthBarMesh) this.healthBarMesh.visible = false;
      if (this.chosenDeathAnim && this.mixer) {
        // Play Mixamo dying animation smoothly to its clamped resting floor frame
        if (this.deathFallElapsed < 3.6) {
          this.deathFallElapsed += delta;
          this.mixer.update(delta);
        }
        this.mesh.position.y = this.position.y;
        return;
      }
      if (this.mixer && !this.deathAnimStopped) {
        this.mixer.stopAllAction();
        this.deathAnimStopped = true;
      }
      this.deathFallElapsed = Math.min(1.5, this.deathFallElapsed + delta);
      this.mesh.rotation.x = THREE.MathUtils.lerp(this.mesh.rotation.x, -Math.PI / 2, delta * 6);
      this.mesh.position.y = this.position.y + Math.min(0.08, this.deathFallElapsed * 0.06);
      return;
    }

    if (this.visionMemoryTimer > 0) {
      this.visionMemoryTimer = Math.max(0, this.visionMemoryTimer - delta);
    }
    if (this.damageAlertTimer > 0) {
      this.damageAlertTimer = Math.max(0, this.damageAlertTimer - delta);
    }

    const toPlayer = new THREE.Vector3(playerPos.x - this.position.x, 0, playerPos.z - this.position.z);
    const dist = toPlayer.length();
    if (dist > 0.001) toPlayer.divideScalar(dist);

    // Throttle far-away non-chasing background citizens to update 1 in 4 frames (accumulating dt cleanly)
    if (dist > 70 && !this.isChasing && !this.isFloatingInRuin && this.role === 'citizen') {
      this.distantDeltaAccum += delta;
      this.distantFrameTick = (this.distantFrameTick + 1) & 3;
      if (this.distantFrameTick !== 0) return;
      delta = this.distantDeltaAccum;
      this.distantDeltaAccum = 0;
    } else if (this.distantDeltaAccum > 0) {
      delta += this.distantDeltaAccum;
      this.distantDeltaAccum = 0;
    }

    if (this.isFloatingInRuin) {
      // Levels 3–5 Demon hovers in ruins until player enters aggro radius (or attacks it), then breaks free to charge!
      const levelScale = Math.pow(1.25, Math.max(0, this.level - 1));
      const aggroRadius = 22.0 * Math.sqrt(levelScale);
      if (this.role === 'demon' && this.level >= 2 && (dist <= aggroRadius || this.damageAlertTimer > 0)) {
        this.isFloatingInRuin = false;
        this.hasBrokenFree = true;
        this.demonCombatState = 'chase';
        this.playAnim('run', 0.22);
        this.updateDemonGroundCombat(delta, playerPos, toPlayer, dist, collision, onMeleeHit, onRangedFire);
        return;
      }

      this.playAnim('hover', 0.2);
      const t = performance.now() * 0.0014;
      const floatAmp = 0.36 * levelScale;
      this.position.y = this.baseFloatY + Math.sin(t) * floatAmp;
      this.mesh.position.copy(this.position);
      this.yaw = Math.atan2(toPlayer.x, toPlayer.z);
      this.mesh.rotation.y = this.yaw;
      this.modelRoot.rotation.z = Math.sin(t * 0.7) * 0.04;
      this.modelRoot.rotation.x = Math.cos(t * 0.85) * 0.04;
      if (this.mixer) {
        this.mixer.update(delta);
      }
      if (ruinDiscovered && this.weaponType !== 'none' && dist < 42 && dist > 3.5) {
        this.rangedCooldown -= delta;
        if (this.rangedCooldown <= 0) {
          const origin = this.position.clone().add(new THREE.Vector3(0, 1.65, 0));
          onRangedFire(origin, playerPos.clone().add(new THREE.Vector3(0, 1.1, 0)), this.weaponType, this.level);
          this.rangedCooldown = this.weaponType === 'grenade' ? 3.2 : 1.1;
        }
      }
      return;
    }

    if (this.role === 'demon') {
      this.updateDemonGroundCombat(delta, playerPos, toPlayer, dist, collision, onMeleeHit, onRangedFire);
      return;
    }

    // Citizens chase on sight (>10m escape -> wander) but NEVER enter 30m ruin exclusion zone;
    // Protectors stay within 20m of ruin until ruin is sighted <=50m, then chase until out of direct sight
    const playerInRuinZone = ruinCenter ? playerPos.distanceTo(ruinCenter) <= RUIN_PLAYER_TRIGGER_M : false;
    const distFromRuin = ruinCenter ? Math.hypot(this.position.x - ruinCenter.x, this.position.z - ruinCenter.z) : Infinity;

    if (this.role === 'citizen' && ruinCenter && distFromRuin < RUIN_CITIZEN_EXCLUSION_M) {
      const outX = this.position.x - ruinCenter.x;
      const outZ = this.position.z - ruinCenter.z;
      const outLen = Math.max(0.01, Math.hypot(outX, outZ));
      const nx = outX / outLen;
      const nz = outZ / outLen;
      this.yaw = Math.atan2(nx, nz);
      this.isChasing = false;
      const step = this.speed * (playerInRuinZone ? 1.55 : 1.0) * delta;
      this.moveWithCollision(nx * step, nz * step, collision);
      this.walkCycle += delta * step * 2.6;
      const floorH = collision.findGroundHeightBelow(this.position, this.collisionRadius, 1.2);
      this.position.y = floorH !== null ? floorH : 0.25;
      this.mesh.position.copy(this.position);
      this.mesh.rotation.y = this.yaw;
      return;
    }

    let shouldChase = false;
    if (this.role === 'citizen') {
      shouldChase = this.checkPlayerInVision(delta, playerPos, collision);
    } else if (this.role === 'protector') {
      if (ruinDiscovered) {
        const eyeOrigin = this.position.clone().add(new THREE.Vector3(0, 1.45, 0));
        const targetEye = playerPos.clone().add(new THREE.Vector3(0, 1.35, 0));
        const rayVec = targetEye.sub(eyeOrigin);
        const rayLen = rayVec.length();
        const blocked = rayLen > 0.1 && Boolean(collision.raycastWorld(eyeOrigin, rayVec.divideScalar(rayLen), rayLen - 0.35));
        shouldChase = !blocked;
      }
    } else {
      shouldChase = ruinDiscovered;
    }

    const prevX = this.position.x;
    const prevZ = this.position.z;
    let moving = false;

    if (shouldChase) {
      const targetYaw = Math.atan2(toPlayer.x, toPlayer.z);
      this.yaw = targetYaw;

      // Ranged combat (Armed Protectors SMG/Pistol)
      if (this.weaponType !== 'none' && dist < 38 && dist > 3.5) {
        this.rangedCooldown -= delta;
        if (this.rangedCooldown <= 0) {
          const origin = this.position.clone().add(new THREE.Vector3(0, 1.65, 0));
          onRangedFire(origin, playerPos.clone().add(new THREE.Vector3(0, 1.1, 0)), this.weaponType, this.level);
          this.rangedCooldown = this.weaponType === 'grenade' ? 3.2 : this.weaponType === 'pistol_rifle' ? 1.1 : 0.85;
        }
      }

      const stopDist = this.weaponType !== 'none' ? 10.0 : 1.75;
      if (dist > stopDist) {
        const moveStep = this.speed * delta;
        const blocked = this.moveWithCollision(toPlayer.x * moveStep, toPlayer.z * moveStep, collision);
        if (blocked) {
          // Steer tangentially around obstacle if directly blocked
          const sideX = -toPlayer.z * moveStep;
          const sideZ = toPlayer.x * moveStep;
          this.moveWithCollision(sideX, sideZ, collision);
        }
        moving = true;
        this.walkCycle += delta * this.speed * 2.6;
      } else if (dist <= 2.1) {
        this.attackCooldown -= delta;
        if (this.attackCooldown <= 0) {
          onMeleeHit(this.meleeDamage, false);
          this.attackCooldown = 1.25;
          this.lungeTimer = 0.22;
          if (this.role === 'protector' && this.animActions['attack']) {
            this.playAnim('attack', 0.10, true);
            this.protectorAttackLock = 1.05;
          }
        }
      }
    } else {
      // Wandering behavior for zombie citizens out of vision
      this.wanderTurnTimer -= delta;
      if (this.wanderTurnTimer <= 0) {
        this.yaw += (Math.random() - 0.5) * 2.4;
        this.wanderTurnTimer = 2.0 + Math.random() * 4.0;
      }

      const moveStep = this.speed * this.wanderSpeedFactor * delta;
      const dx = Math.sin(this.yaw) * moveStep;
      const dz = Math.cos(this.yaw) * moveStep;

      // Keep dead zombie corpses on road/ground surface (never sink under asphalt) -> wait, look! Above we fixed line 381 too.
      // Stay inside full map bounds (|x|, |z| <= 208) and avoid entering 30m ruin zone for citizens
      if (this.role === 'citizen' && ruinCenter) {
        const ndx = this.position.x + dx - ruinCenter.x;
        const ndz = this.position.z + dz - ruinCenter.z;
        if (Math.hypot(ndx, ndz) < RUIN_CITIZEN_EXCLUSION_M) {
          this.yaw = Math.atan2(this.position.x - ruinCenter.x, this.position.z - ruinCenter.z);
        }
      }
      if (this.role === 'protector' && !ruinDiscovered && ruinCenter) {
        const dxR = this.position.x + dx - ruinCenter.x;
        const dzR = this.position.z + dz - ruinCenter.z;
        if (Math.hypot(dxR, dzR) > 20.0) {
          this.yaw = Math.atan2(ruinCenter.x - this.position.x, ruinCenter.z - this.position.z);
        } else {
          const blocked = this.moveWithCollision(dx, dz, collision);
          if (blocked) this.yaw += (Math.random() > 0.5 ? 1 : -1) * (Math.PI * 0.55 + Math.random() * 0.6);
        }
      } else if (Math.abs(this.position.x + dx) > 176 || Math.abs(this.position.z + dz) > 176) {
        this.yaw += Math.PI * 0.75;
      } else {
        const blocked = this.moveWithCollision(dx, dz, collision);
        if (blocked) {
          this.yaw += (Math.random() > 0.5 ? 1 : -1) * (Math.PI * 0.55 + Math.random() * 0.6);
        }
      }
      moving = true;
      this.walkCycle += delta * this.speed * this.wanderSpeedFactor * 2.6;
    }

    this.groundCheckTimer -= delta;
    if (this.groundCheckTimer <= 0 || this.position.y > 0.28) {
      this.groundCheckTimer = 0.16;
      const floorH = collision.findGroundHeightBelow(this.position, this.collisionRadius, 1.2);
      this.position.y = floorH !== null ? floorH : collision.getGroundFloorY(this.position.x, this.position.z);
    } else {
      this.position.y = collision.getGroundFloorY(this.position.x, this.position.z);
    }
    this.mesh.position.copy(this.position);
    this.mesh.rotation.y = this.yaw;

    // Drive Mixamo skeletal walk/run/punch clips scaled accurately to true ground movement speed (no skating)
    const movedHoriz = Math.hypot(this.position.x - prevX, this.position.z - prevZ);
    const actualHorizSpeed = delta > 0.001 ? movedHoriz / delta : 0;
    if (this.role === 'protector' || this.role === 'citizen') {
      if (this.protectorAttackLock > 0) {
        this.protectorAttackLock = Math.max(0, this.protectorAttackLock - delta);
      } else if (shouldChase && moving && actualHorizSpeed > 0.25 && this.animActions['run']) {
        this.playAnim('run', 0.16);
        this.animActions['run'].timeScale = Math.max(0.75, Math.min(1.65, actualHorizSpeed / 3.08));
      } else if (this.animActions['walk']) {
        this.playAnim('walk', 0.20);
        // Native Mixamo walk clips advance at ~0.34 m/s; match playback to ground velocity smoothly
        this.animActions['walk'].timeScale = moving && actualHorizSpeed > 0.1
          ? Math.max(1.2, Math.min(4.2, actualHorizSpeed / 0.36))
          : 0.12;
      }
    }

    // Shamble & combat animation on modelRoot (procedural wobble only if no Mixamo clips exist)
    if (this.flinchTimer > 0) this.flinchTimer -= delta;
    if (this.lungeTimer > 0) this.lungeTimer -= delta;

    const hasClipSet = Object.keys(this.animActions).length > 0;
    if (!hasClipSet) {
      const bob = moving ? Math.abs(Math.sin(this.walkCycle)) * 0.07 : 0;
      const sway = moving ? Math.sin(this.walkCycle) * 0.08 : Math.sin(performance.now() * 0.002) * 0.02;
      const pitch = this.flinchTimer > 0 ? -0.22 : this.lungeTimer > 0 ? 0.28 : (moving ? 0.08 : 0);
      this.modelRoot.position.y = bob;
      this.modelRoot.rotation.z = sway;
      this.modelRoot.rotation.x = pitch;
    } else {
      this.modelRoot.position.y = 0;
      this.modelRoot.rotation.z = 0;
      this.modelRoot.rotation.x = this.flinchTimer > 0 ? -0.08 : 0;
    }
    if (this.mixer && dist < 55) {
      this.mixer.update(delta);
    }
  }

  destroy(scene: THREE.Scene) {
    scene.remove(this.mesh);
    if (this.healthBarMesh) {
      this.healthBarMesh.material.dispose();
    }
    if (this.hpTexture) this.hpTexture.dispose();
    for (const m of this.clonedMaterials) m.dispose();
  }
}

export class ZombieManager {
  scene: THREE.Scene;
  collision: SpatialCollisionSystem;
  player: PlayerController;
  inventory: InventorySystem;
  modelLoader: ModelLoader;

  zombies: ZombieEntity[] = [];
  activeDemon: ZombieEntity | null = null;
  currentDemonLevel = 1;
  allDemonsDefeated = false;

  private zombieProto: THREE.Object3D | null = null;
  private demonProto: THREE.Object3D | null = null;
  private protectorProto: THREE.Object3D | null = null;
  private flameBallProto: THREE.Object3D | null = null;
  private demonAnims: THREE.AnimationClip[] = [];
  private protectorAnims: THREE.AnimationClip[] = [];
  private citizenAnims: THREE.AnimationClip[] = [];
  private lastDemonPos: THREE.Vector3 | null = null;
  private enemyGrenades: EnemyGrenade[] = [];
  private bannerEl: HTMLElement | null = null;

  // Citizen wave & kill tracking (Total constant = 90: 20 within 50m -> remaining 70 on crossing 50m)
  hordeReady = false;
  isPaused = false;
  private initialPlayerPos = new THREE.Vector3();
  citizenKillCount = 0;
  levelCitizenKills = 0;
  private levelCitizenPenalty = 0;
  zombieThumbs: Record<ZombieRole, string> = { citizen: '', protector: '', demon: '' };
  spawnedCitizenTotal = 0;
  extraWaveSpawned = false;

  // Progressive 1-decimal scoring (Demons + Protectors total = 1000.0; Time Bonus & No-Citizen Bonus can exceed 1000.0)
  score = 0;
  private levelStartScore = 0;
  private levelScores: number[] = [0, 0, 0, 0, 0];
  levelElapsedSec = 0;
  killedProtectorsThisLevel = 0;
  private protectorBonusAwarded = false;
  onLevelCompleteUi?: (completedLevel: number, nextLevel: number, isVictory: boolean) => void;
  onStateMutated?: () => void;
  private lastCompleteBreakdown: SavedLevelCompleteBreakdown | null = null;
  private pendingSavedRuinPos: THREE.Vector3 | null = null;
  private pendingSavedDemonHp: number | null = null;
  private pendingSavedCoins: SavedCoinSpot[] | null = null;
  private coinsReadyForSave = false;

  // Ruin 3D model, floating demon tendrils, infinite protector timer & dev HUD
  private ruinMesh: THREE.Object3D | null = null;
  private ruinBox: THREE.Box3 | null = null;
  private ruinLight: THREE.PointLight | null = null;
  ruinPos: THREE.Vector3 | null = null;
  ruinPillars: THREE.Vector3[] = [];
  ruinDiscovered = false;
  private ruinFading = false;
  private ruinFadeProgress = 0;
  private protectorSpawnTimer = 4.0;
  spawnedProtectorsThisLevel = 0;
  private lastSwordNoticeMs = 0;
  awaitingNextLevelConfirm = false;
  private isLoadingLevel = false;
  private threatAssetsLoaded = false;
  private threatAssetsPromise: Promise<void> | null = null;
  energyStrings: THREE.Mesh[] = [];
  private energyStringMat = new THREE.MeshStandardMaterial({
    color: 0x0e0406,
    emissive: 0x5c0814,
    emissiveIntensity: 0.42,
    roughness: 0.72,
    transparent: true,
    opacity: 0.94
  });

  constructor(
    scene: THREE.Scene,
    collision: SpatialCollisionSystem,
    player: PlayerController,
    inventory: InventorySystem,
    modelLoader: ModelLoader
  ) {
    this.scene = scene;
    this.collision = collision;
    this.player = player;
    this.inventory = inventory;
    this.modelLoader = modelLoader;
    this.createBannerUI();
  }

  private createBannerUI() {
    if (!document.getElementById('demon-banner')) {
      const div = document.createElement('div');
      div.id = 'demon-banner';
      div.style.cssText =
        'position:fixed;top:62px;left:50%;transform:translateX(-50%);padding:8px 18px;border-radius:0;' +
        'background:rgba(11,16,8,0.94);color:#b5d477;' +
        'font-family:"Silkscreen",monospace;font-weight:700;font-size:11px;letter-spacing:0.6px;border:2px solid #536434;' +
        'z-index:999;display:none;text-align:center;box-shadow:0 4px 0 rgba(0,0,0,0.72);text-transform:uppercase;';
      document.body.appendChild(div);
      this.bannerEl = div;
    }

    window.addEventListener('keydown', (e) => {
      if (!this.awaitingNextLevelConfirm || this.isLoadingLevel) return;
      if (e.code === 'ArrowDown' || e.code === 'ArrowUp' || e.code === 'ArrowRight') {
        document.getElementById('btn-next-level')?.focus();
      } else if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        void this.confirmAndLoadNextLevel();
      }
    });
  }

  private round1(val: number): number {
    return Math.round(val * 10) / 10;
  }

  private syncScoreHud() {
    const el = document.getElementById('score-status');
    if (el) el.innerText = this.score.toFixed(1);
    const dEl = document.getElementById('death-score-val');
    if (dEl) dEl.innerText = this.score.toFixed(1);
    const dlEl = document.getElementById('death-level-val');
    if (dlEl) dlEl.innerText = String(this.currentDemonLevel);
    this.onStateMutated?.();
  }

  private showLevelCompletePrompt(
    completedLevel: number,
    nextLevel: number,
    breakdown?: { earned: number; timeBonus: number; pacifistBonus: number; coinReward: number; isVictory: boolean }
  ) {
    this.awaitingNextLevelConfirm = true;
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
    const overlay = document.getElementById('level-complete-overlay');
    const titleEl = document.getElementById('lvl-complete-title');
    const subEl = document.getElementById('lvl-complete-sub');
    const nextBtn = document.getElementById('btn-next-level') as HTMLButtonElement | null;
    const btnLbl = document.getElementById('btn-next-level-label');
    const isVictory = Boolean(breakdown?.isVictory);

    if (titleEl) titleEl.innerText = isVictory ? 'ALL 5 LEVELS COMPLETED!' : `LEVEL ${completedLevel} COMPLETED!`;
    if (subEl) {
      subEl.innerText = isVictory
        ? 'You purified every Demon Ruin and saved the city!'
        : `Ruin energy cleared. Choose Replay, Next Level (Level ${nextLevel}), Restart, or Settings.`;
    }
    if (nextBtn) nextBtn.style.display = isVictory ? 'none' : 'inline-flex';
    if (btnLbl) btnLbl.innerText = `NEXT LEVEL (${nextLevel})`;

    const setVal = (id: string, v: number) => {
      const e = document.getElementById(id);
      if (e) e.innerText = v.toFixed(1);
    };
    setVal('lvl-earned-val', breakdown?.earned ?? 0);
    setVal('lvl-time-val', breakdown?.timeBonus ?? 0);
    setVal('lvl-pacifist-val', breakdown?.pacifistBonus ?? 0);
    setVal('lvl-total-val', this.score);
    const coinRewardEl = document.getElementById('lvl-coin-reward-val');
    if (coinRewardEl) coinRewardEl.innerText = `+${breakdown?.coinReward ?? 0} COINS`;

    const wiseBox = document.getElementById('lvl-wise-scores-box');
    if (wiseBox) {
      wiseBox.style.display = isVictory ? 'grid' : 'none';
      if (isVictory) {
        for (let i = 1; i <= 5; i++) {
          setVal(`lvl-score-${i}`, this.levelScores[i - 1] ?? 0);
        }
        setVal('lvl-score-final', this.score);
      }
    }

    if (overlay) {
      overlay.style.display = 'flex';
    }
    this.onLevelCompleteUi?.(completedLevel, nextLevel, isVictory);
  }

  /**
   * Completely despawns the previous level's ruins, energy tendrils, pillar colliders,
   * enemy grenades, and all previous Demon & Protector zombies before starting Level 2..5.
   */
  private clearPreviousDemonStage() {
    this.coinsReadyForSave = false;
    this.lastCompleteBreakdown = null;
    this.pendingSavedCoins = null;
    this.pendingSavedRuinPos = null;
    this.pendingSavedDemonHp = null;
    this.clearRuinAndStrings();
    this.ruinPos = null;
    this.ruinPillars = [];
    this.ruinDiscovered = false;
    this.ruinFading = false;
    this.ruinFadeProgress = 0;
    this.activeDemon = null;
    this.spawnedProtectorsThisLevel = 0;
    this.killedProtectorsThisLevel = 0;
    this.protectorBonusAwarded = false;
    this.levelCitizenKills = 0;
    this.levelCitizenPenalty = 0;
    this.levelElapsedSec = 0;

    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      if (z.role === 'demon' || z.role === 'protector') {
        z.destroy(this.scene);
        this.zombies.splice(i, 1);
      }
    }

    for (const g of this.enemyGrenades) {
      this.scene.remove(g.mesh);
    }
    this.enemyGrenades = [];
  }

  private positionPlayerNearRuin(ruinPos: THREE.Vector3) {
    for (let rad = 26; rad >= 14; rad -= 3) {
      for (let step = 0; step < 16; step++) {
        const ang = (step / 16) * Math.PI * 2;
        const px = ruinPos.x + Math.sin(ang) * rad;
        const pz = ruinPos.z + Math.cos(ang) * rad;
        if (!this.isSpawnClear(px, pz, 0.55, 1.8, false)) continue;
        const py = this.collision.findGroundHeightBelow(new THREE.Vector3(px, 2.5, pz), 0.45, 3.0) ?? 0.25;
        const dx = ruinPos.x - px;
        const dz = ruinPos.z - pz;
        const yaw = Math.atan2(-dx, -dz);
        this.player.teleport(px, py, pz, yaw);
        this.player.pitch = 0.04;
        return;
      }
    }
  }

  private cityBuildingMetas: CityBuildingMeta[] = [];
  private interiorHouses: { id: string; cx: number; cz: number; group: THREE.Group; bounds: THREE.Box3 }[] = [];

  setCityMetas(metas: CityBuildingMeta[]) {
    this.cityBuildingMetas = metas;
  }

  setInteriorHouses(houses: { id: string; cx: number; cz: number; group: THREE.Group; bounds: THREE.Box3 }[]) {
    this.interiorHouses = houses;
  }

  /** Spawns 50-coin sets strictly inside houses and buildings (no rooftops or roads), capped at 1,000-2,500 coins per level. */
  private async spawnLevelCoins() {
    if (this.pendingSavedCoins && this.pendingSavedCoins.length > 0) {
      await this.inventory.spawnExactCoinPickups(this.pendingSavedCoins);
      this.pendingSavedCoins = null;
      this.coinsReadyForSave = true;
      return;
    }
    this.inventory.clearCoinPickups();

    const COIN_VALUE = 50;
    const MIN_SETS = 24; // 1,200 coins minimum per level (strictly >= 1,000)
    const MAX_SETS = 48; // 2,400 coins maximum per level (strictly <= 2,500)

    const indoorSpots: Array<{ x: number; y: number; z: number }> = [
      // Abandoned House & 2BHK House
      { x: -121.0, y: 0.94, z: 24.5 },
      { x: -123.5, y: 4.08, z: 23.0 },
      { x: -89.8, y: 0.84, z: 63.2 },
      { x: -81.4, y: 1.22, z: 62.6 },
      { x: -93.4, y: 0.98, z: 54.2 },
      // Hospital (+105, +35)
      { x: 105.0, y: 0.55, z: 35.0 },
      { x: 96.5, y: 1.26, z: 34.5 },
      { x: 109.5, y: 0.55, z: 32.0 },
      // Police Station (+105, -35)
      { x: 100.5, y: 1.27, z: -42.5 },
      { x: 105.2, y: 1.27, z: -42.5 },
      { x: 112.5, y: 0.52, z: -24.5 },
      // School
      { x: SCHOOL_POS.x - 4.0, y: 0.55, z: SCHOOL_POS.z },
      { x: SCHOOL_POS.x + 4.0, y: 0.55, z: SCHOOL_POS.z + 2.0 },
      // Tower Alpha interior floors
      { x: TOWER_ALPHA_POS.x - 2.0, y: 0.55, z: TOWER_ALPHA_POS.z + 2.0 },
      { x: TOWER_ALPHA_POS.x - 2.0, y: 7.75, z: TOWER_ALPHA_POS.z + 2.0 },
      { x: TOWER_ALPHA_POS.x - 2.0, y: 18.55, z: TOWER_ALPHA_POS.z + 2.0 }
    ];

    // Add GLB interior houses (realistic_house_with_interior, house_with_interior, living_room_suite, etc.)
    for (const h of this.interiorHouses) {
      if (h.id === 'abandoned_house') continue;
      const hit = this.collision.raycastWorld(new THREE.Vector3(h.cx, 3.2, h.cz), new THREE.Vector3(0, -1, 0), 4.0);
      const y = hit ? hit.point.y + 0.06 : 0.85;
      indoorSpots.push({ x: h.cx + (Math.random() - 0.5) * 1.4, y, z: h.cz + (Math.random() - 0.5) * 1.4 });
    }

    // Add ground-floor and upper-floor interior spots inside all 22 city buildings
    for (const m of this.cityBuildingMetas) {
      const cx = (m.minX + m.maxX) * 0.5;
      const cz = (m.minZ + m.maxZ) * 0.5;
      indoorSpots.push({ x: cx - 2.0, y: 0.55, z: cz - 2.0 });
      indoorSpots.push({ x: cx - 2.0, y: 0.55, z: cz + 2.2 });
      if (m.floors >= 2) {
        indoorSpots.push({ x: cx - 2.0, y: 0.2 + m.floorHeight + 0.18, z: cz });
      }
    }

    const targetSets = Math.min(
      indoorSpots.length,
      MIN_SETS + Math.floor(Math.random() * (MAX_SETS - MIN_SETS + 1))
    );

    let spawnedSets = 0;
    const shuffledIndoors = [...indoorSpots].sort(() => Math.random() - 0.5);
    for (let i = 0; i < shuffledIndoors.length && spawnedSets < targetSets; i++) {
      const spot = shuffledIndoors[i];
      const hit = this.collision.raycastWorld(new THREE.Vector3(spot.x, spot.y + 1.4, spot.z), new THREE.Vector3(0, -1, 0), 2.4);
      const y = hit ? hit.point.y + 0.05 : spot.y + 0.05;
      await this.inventory.registerPickup('coin_stack', new THREE.Vector3(spot.x, y, spot.z), COIN_VALUE, 0);
      spawnedSets++;
    }
    console.log(`[Coins] Spawned ${spawnedSets} coin sets strictly inside houses & buildings (${spawnedSets * COIN_VALUE} coins)`);
    this.coinsReadyForSave = true;
  }

  private async loadDemonStage(targetLevel: number, teleportNearRuin = false) {
    if (this.isLoadingLevel) return;
    this.hasExplicitStageLoaded = true;
    this.isLoadingLevel = true;
    const prevLevel = this.currentDemonLevel;
    this.awaitingNextLevelConfirm = false;
    const overlay = document.getElementById('level-complete-overlay');
    if (overlay) overlay.style.display = 'none';

    try {
      showLoadingScreen(
        `Loading Level ${targetLevel} / 5`,
        18,
        `Despawning previous Level ${Math.max(1, prevLevel)} ruins, demon & protectors...`
      );
      await nextAnimationFrame();
      this.clearPreviousDemonStage();
      this.currentDemonLevel = targetLevel;
      this.levelStartScore = this.score;
      this.allDemonsDefeated = false;

      updateLoadingProgress(48, `Scouting random Ruin site for Level ${targetLevel}...`);
      await nextAnimationFrame();

      updateLoadingProgress(75, `Raising stone pillars, tendrils & Level ${targetLevel} Demon...`);
      await nextAnimationFrame();
      await this.ensureThreatAssetsLoaded();
      await this.spawnNextDemonZombie();
      await this.spawnLevelCoins();

      if (teleportNearRuin && this.ruinPos) {
        this.positionPlayerNearRuin(this.ruinPos);
      }

      updateLoadingProgress(96, `Deploying Level ${targetLevel} Protectors...`);
      await nextAnimationFrame();
      await hideLoadingScreen();
      this.syncScoreHud();
    } finally {
      this.isLoadingLevel = false;
    }
  }

  async confirmAndLoadNextLevel() {
    if (!this.awaitingNextLevelConfirm || this.isLoadingLevel) return;
    const nextLvl = Math.min(5, this.currentDemonLevel + 1);
    await this.loadDemonStage(nextLvl, false);
  }

  respawnInCurrentLevel() {
    if (this.isLoadingLevel) return;
    this.inventory.restoreVitalsForReplay();
    this.player.reviveNearDeathLocation(10);
  }

  async replayCurrentLevel() {
    if (this.isLoadingLevel) return;
    this.score = this.levelStartScore;
    this.syncScoreHud();
    this.inventory.restoreVitalsForReplay();
    this.player.reviveAtSpawn();
    await this.loadDemonStage(this.currentDemonLevel, false);
  }

  async restartNewGameFromLevel1() {
    if (this.isLoadingLevel) return;
    this.score = 0;
    this.levelStartScore = 0;
    this.levelScores = [0, 0, 0, 0, 0];
    this.citizenKillCount = 0;
    this.levelCitizenKills = 0;
    this.levelCitizenPenalty = 0;
    this.syncScoreHud();
    this.inventory.resetForNewGame();
    this.player.reviveAtSpawn();
    await this.loadDemonStage(1, false);
  }

  private showBanner(html: string, durationMs = 4500) {
    if (!this.bannerEl) return;
    this.bannerEl.innerHTML = html;
    this.bannerEl.style.display = 'block';
    setTimeout(() => {
      if (this.bannerEl) this.bannerEl.style.display = 'none';
    }, durationMs);
  }

  private isSpawnClear(x: number, z: number, radius: number, height: number, keepOutOfRuin = false): boolean {
    if (Math.abs(x - TOWER_ALPHA_POS.x) < 18 && Math.abs(z - TOWER_ALPHA_POS.z) < 20) return false;
    if (Math.abs(x - SCHOOL_POS.x) < 27 && Math.abs(z - SCHOOL_POS.z) < 20) return false;
    if (keepOutOfRuin && this.ruinPos && Math.hypot(x - this.ruinPos.x, z - this.ruinPos.z) < RUIN_CITIZEN_EXCLUSION_M) {
      return false;
    }
    if (this.collision.getSurfaceType(new THREE.Vector3(x, 0.25, z)) === 'interior') {
      return false;
    }
    return this.collision.tryHorizontalMove(x, 0.25, z, x, z, radius, height, 0.35, true) !== null;
  }

  private findSafeGroundPos(minDistFromOrigin: number, maxRadius: number, colRadius: number, colHeight: number): THREE.Vector3 {
    for (let attempt = 0; attempt < 60; attempt++) {
      const angle = Math.random() * Math.PI * 2;
      const dist = minDistFromOrigin + Math.random() * (maxRadius - minDistFromOrigin);
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;
      if (this.isSpawnClear(x, z, colRadius + 0.15, colHeight, true)) {
        const y = this.collision.findGroundHeightBelow(new THREE.Vector3(x, 0.5, z), colRadius, 1.0) ?? 0.25;
        return new THREE.Vector3(x, y, z);
      }
    }
    return new THREE.Vector3(0, 0.25, -32);
  }

  /** Critical boot: loads ONLY citizen zombie model + animations and spawns 10 nearby citizens (no Demon/Protectors/Ruin). */
  async initCriticalHorde() {
    const [citRes, citClips] = await Promise.all([
      this.modelLoader.loadRaw('zombie_base'),
      loadZombieMixamoClips('./models/characters/citizen_anims.json')
    ]);
    if (!citRes) {
      console.error('Failed to load zombie_base (./models/characters/zombie.glb)');
      return;
    }
    this.zombieProto = rigCitizenPrototype(citRes.object);
    this.citizenAnims = citClips;
    this.initialPlayerPos.copy(this.player.position);
    this.generateZombieThumbnails(['citizen']);

    this.spawnZombieCitizensNear(10, this.initialPlayerPos, 14, 42);
    this.hordeReady = true;
  }

  /** Deferred background loading: loads Demon, Protector, Flame Ball, and spawns Ruin + Protectors + indoor coins. */
  async ensureThreatAssetsLoaded() {
    if (this.threatAssetsLoaded) return;
    if (this.threatAssetsPromise) return this.threatAssetsPromise;

    this.threatAssetsPromise = (async () => {
      const [demRes, protRes, flameRes, protClips] = await Promise.all([
        this.modelLoader.loadById('demon_zombie'),
        this.modelLoader.loadById('demon_protector'),
        this.modelLoader.loadById('vfx_flame_ball'),
        loadZombieMixamoClips('./models/characters/protector_anims.json')
      ]);
      this.demonProto = demRes?.object ?? this.zombieProto;
      this.demonAnims = demRes?.animations ?? [];
      this.protectorProto = protRes?.object ?? this.zombieProto;
      this.protectorAnims = protClips.length > 0 ? protClips : (protRes?.animations ?? []);
      this.flameBallProto = flameRes?.object ?? null;
      this.generateZombieThumbnails(['protector', 'demon']);
      this.threatAssetsLoaded = true;
      this.onThreatThumbsReady?.();
    })();

    return this.threatAssetsPromise;
  }

  public onThreatThumbsReady: (() => void) | null = null;
  private hasExplicitStageLoaded = false;

  async spawnDeferredRuinAndCoins() {
    await this.ensureThreatAssetsLoaded();
    if (this.hasExplicitStageLoaded || this.isLoadingLevel) return;
    if (!this.awaitingNextLevelConfirm && !this.allDemonsDefeated && !this.activeDemon) {
      await this.spawnNextDemonZombie(this.pendingSavedRuinPos, this.pendingSavedDemonHp);
    }
    this.pendingSavedRuinPos = null;
    this.pendingSavedDemonHp = null;
    if (!this.hasExplicitStageLoaded && !this.isLoadingLevel && !this.allDemonsDefeated && !this.awaitingNextLevelConfirm) {
      await this.spawnLevelCoins();
    } else if (this.pendingSavedCoins) {
      await this.inventory.spawnExactCoinPickups(this.pendingSavedCoins);
      this.pendingSavedCoins = null;
      this.coinsReadyForSave = true;
    }
  }

  exportSaveSnapshot(): SavedGameState['zombie'] {
    return {
      currentDemonLevel: this.currentDemonLevel,
      allDemonsDefeated: this.allDemonsDefeated,
      awaitingNextLevelConfirm: this.awaitingNextLevelConfirm || this.lastCompleteBreakdown !== null,
      lastCompleteBreakdown: this.lastCompleteBreakdown ? { ...this.lastCompleteBreakdown } : null,
      score: this.score,
      levelStartScore: this.levelStartScore,
      levelScores: [...this.levelScores],
      citizenKillCount: this.citizenKillCount,
      levelCitizenKills: this.levelCitizenKills,
      levelCitizenPenalty: this.levelCitizenPenalty,
      levelElapsedSec: this.levelElapsedSec,
      killedProtectorsThisLevel: this.killedProtectorsThisLevel,
      protectorBonusAwarded: this.protectorBonusAwarded,
      ruinPos: this.ruinPos
        ? { x: this.ruinPos.x, y: this.ruinPos.y, z: this.ruinPos.z }
        : this.pendingSavedRuinPos
          ? { x: this.pendingSavedRuinPos.x, y: this.pendingSavedRuinPos.y, z: this.pendingSavedRuinPos.z }
          : null,
      activeDemonHp:
        this.activeDemon && !this.activeDemon.isDead
          ? this.activeDemon.health
          : this.pendingSavedDemonHp,
      remainingCoins: this.coinsReadyForSave ? this.inventory.exportRemainingCoins() : this.pendingSavedCoins
    };
  }

  restoreSaveSnapshot(z: SavedGameState['zombie']) {
    this.currentDemonLevel = Math.max(1, Math.min(5, Math.floor(z.currentDemonLevel || 1)));
    this.allDemonsDefeated = Boolean(z.allDemonsDefeated);
    this.awaitingNextLevelConfirm = Boolean(z.awaitingNextLevelConfirm);
    this.lastCompleteBreakdown = z.lastCompleteBreakdown ? { ...z.lastCompleteBreakdown } : null;
    this.score = Number.isFinite(z.score) ? z.score : 0;
    this.levelStartScore = Number.isFinite(z.levelStartScore) ? z.levelStartScore : 0;
    this.levelScores = Array.isArray(z.levelScores) && z.levelScores.length === 5 ? [...z.levelScores] : [0, 0, 0, 0, 0];
    this.citizenKillCount = z.citizenKillCount ?? 0;
    this.levelCitizenKills = z.levelCitizenKills ?? 0;
    this.levelCitizenPenalty = z.levelCitizenPenalty ?? 0;
    this.levelElapsedSec = z.levelElapsedSec ?? 0;
    this.killedProtectorsThisLevel = z.killedProtectorsThisLevel ?? 0;
    this.protectorBonusAwarded = Boolean(z.protectorBonusAwarded);
    this.pendingSavedRuinPos = z.ruinPos ? new THREE.Vector3(z.ruinPos.x, z.ruinPos.y, z.ruinPos.z) : null;
    this.pendingSavedDemonHp = z.activeDemonHp ?? null;
    this.pendingSavedCoins = Array.isArray(z.remainingCoins) ? z.remainingCoins : null;
    this.syncScoreHud();
  }

  showSavedLevelCompleteOverlay() {
    if (!this.awaitingNextLevelConfirm) return;
    const b = this.lastCompleteBreakdown;
    const completed = b?.completedLevel ?? this.currentDemonLevel;
    const nextLvl = b?.nextLevel ?? Math.min(5, completed + 1);
    this.showLevelCompletePrompt(completed, nextLvl, {
      earned: b?.earned ?? 0,
      timeBonus: b?.timeBonus ?? 0,
      pacifistBonus: b?.pacifistBonus ?? 0,
      coinReward: b?.coinReward ?? 0,
      isVictory: b?.isVictory ?? this.allDemonsDefeated
    });
  }

  private generateZombieThumbnails(rolesToRender: ZombieRole[] = ['citizen', 'protector', 'demon']) {
    try {
      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
      renderer.setSize(96, 96);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.setClearColor(0x000000, 0);

      const scene = new THREE.Scene();
      scene.add(new THREE.AmbientLight(0xffffff, 2.2));
      const key = new THREE.DirectionalLight(0xfff5e4, 2.0);
      key.position.set(2.0, 3.0, 2.5);
      scene.add(key);

      const cam = new THREE.PerspectiveCamera(34, 1, 0.05, 500);
      const map: Record<ZombieRole, THREE.Object3D | null> = {
        citizen: this.zombieProto,
        protector: this.protectorProto,
        demon: this.demonProto
      };

      for (const role of rolesToRender) {
        const proto = map[role];
        if (!proto) continue;
        const preview = cloneSkinned(proto);
        preview.rotation.set(0.08, Math.PI * 0.14, 0);
        preview.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(preview);
        const size = box.getSize(new THREE.Vector3());
        const center = box.getCenter(new THREE.Vector3());
        preview.position.sub(center);

        const maxDim = Math.max(size.x, size.y, size.z, 0.5);
        const dist = (maxDim * 0.62) / Math.tan(THREE.MathUtils.degToRad(17));
        cam.position.set(0, size.y * 0.12, dist);
        cam.lookAt(0, size.y * 0.08, 0);

        scene.add(preview);
        renderer.render(scene, cam);
        this.zombieThumbs[role] = renderer.domElement.toDataURL('image/png');
        scene.remove(preview);
      }

      renderer.dispose();
    } catch (err) {
      console.warn('Zombie thumbnail generation skipped:', err);
    }
  }

  private spawnZombieCitizensNear(count: number, center: THREE.Vector3, minDist: number, maxDist: number) {
    if (!this.zombieProto) return;
    for (let i = 0; i < count; i++) {
      let pos: THREE.Vector3 | null = null;
      for (let attempt = 0; attempt < 70; attempt++) {
        const angle = Math.random() * Math.PI * 2;
        const r = minDist + Math.random() * (maxDist - minDist);
        const x = center.x + Math.cos(angle) * r;
        const z = center.z + Math.sin(angle) * r;
        if (Math.abs(x) > 172 || Math.abs(z) > 172) continue;
        if (this.isSpawnClear(x, z, 0.45, 1.75, true)) {
          const y = this.collision.findGroundHeightBelow(new THREE.Vector3(x, 0.6, z), 0.45, 1.2) ?? 0.25;
          pos = new THREE.Vector3(x, y, z);
          break;
        }
      }
      const finalPos = pos ?? this.findSafeGroundPos(18, 48, 0.45, 1.75);
      const citizen = new ZombieEntity('citizen', 0, this.zombieProto, finalPos, 120, 1.55, 8, 'none', this.citizenAnims);
      this.scene.add(citizen.mesh);
      this.zombies.push(citizen);
      this.spawnedCitizenTotal++;
    }
  }

  private spawnRemainingCitizensEvenly(count: number) {
    if (!this.zombieProto) return;
    // Stratified 9x8 grid across [-170, +170] so all 70 remaining citizens stay strictly inside the populated map
    const cols = 9;
    const rows = 8;
    const span = 340;
    const cellW = span / cols;
    const cellH = span / rows;
    const indices: number[] = [];
    for (let k = 0; k < cols * rows; k++) indices.push(k);
    for (let k = indices.length - 1; k > 0; k--) {
      const j = Math.floor(Math.random() * (k + 1));
      [indices[k], indices[j]] = [indices[j], indices[k]];
    }

    for (let i = 0; i < count; i++) {
      let chosen: THREE.Vector3 | null = null;
      const cellIdx = indices[i % indices.length];
      const gx = cellIdx % cols;
      const gz = Math.floor(cellIdx / cols);
      for (let attempt = 0; attempt < 24; attempt++) {
        const x = -170 + (gx + Math.random()) * cellW;
        const z = -170 + (gz + Math.random()) * cellH;
        if (this.isSpawnClear(x, z, 0.45, 1.75, true)) {
          const y = this.collision.findGroundHeightBelow(new THREE.Vector3(x, 0.6, z), 0.45, 1.2) ?? 0.25;
          chosen = new THREE.Vector3(x, y, z);
          break;
        }
      }
      const finalPos = chosen ?? this.findSafeGroundPos(52, 170, 0.45, 1.75);
      const citizen = new ZombieEntity('citizen', 0, this.zombieProto, finalPos, 120, 1.55, 8, 'none', this.citizenAnims);
      this.scene.add(citizen.mesh);
      this.zombies.push(citizen);
      this.spawnedCitizenTotal++;
    }
  }

  private isRuinFootprintClear(x: number, z: number): boolean {
    if (!this.isSpawnClear(x, z, 1.0, 4.0, false)) return false;
    const p = new THREE.Vector3(x, 0.25, z);
    if (this.collision.getSurfaceType(p) !== 'grass') return false;
    for (const [ox, oz] of [[5.5, 0], [-5.5, 0], [0, 5.5], [0, -5.5], [4.2, 4.2], [-4.2, -4.2]]) {
      const q = new THREE.Vector3(x + ox, 0.25, z + oz);
      if (this.collision.getSurfaceType(q) !== 'grass') return false;
      if (!this.isSpawnClear(x + ox, z + oz, 0.6, 3.5, false)) return false;
    }
    return true;
  }

  private pickDistinctDemonSpawn(): THREE.Vector3 {
    for (let attempt = 0; attempt < 120; attempt++) {
      // Sample randomly inside populated map bounds [-168..+168], including city blocks & inner outskirts
      const preferOuter = attempt < 70 && Math.random() < 0.55;
      const x = preferOuter
        ? (Math.random() > 0.5 ? 1 : -1) * (135 + Math.random() * 32)
        : (Math.random() * 2 - 1) * 168;
      const z = (Math.random() * 2 - 1) * 168;
      if (Math.abs(x) > 170 || Math.abs(z) > 170) continue;
      if (this.lastDemonPos && Math.hypot(x - this.lastDemonPos.x, z - this.lastDemonPos.z) < 60) continue;
      if (this.player.position && Math.hypot(x - this.player.position.x, z - this.player.position.z) < 42) continue;
      if (this.isRuinFootprintClear(x, z)) {
        return new THREE.Vector3(x, 0.2, z);
      }
    }
    return new THREE.Vector3(140, 0.2, 115);
  }

  private clearRuinAndStrings() {
    this.collision.removeAABBsByTag('ruin_pillar');
    if (this.ruinLight) {
      this.scene.remove(this.ruinLight);
      this.ruinLight = null;
    }
    if (this.ruinMesh) {
      this.scene.remove(this.ruinMesh);
      this.ruinMesh = null;
    }
    this.ruinBox = null;
    for (const s of this.energyStrings) {
      this.scene.remove(s);
      s.geometry.dispose();
    }
    this.energyStrings = [];
  }

  /**
   * Raycasts onto the loaded ruin mesh to extract the 3 actual tallest stone pillar peaks
   * and the central hill floor height directly between them so the Demon floats cleanly in the middle.
   */
  private inspectRuinPillars(ruin: THREE.Object3D, fallbackCenter: THREE.Vector3): { demonFloatPos: THREE.Vector3; pillars: THREE.Vector3[] } {
    ruin.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(ruin);
    const size = box.getSize(new THREE.Vector3());
    const rc = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const highThreshold = box.min.y + size.y * 0.62;
    const peaks: THREE.Vector3[] = [];

    for (let gx = box.min.x + 0.4; gx <= box.max.x - 0.4; gx += 0.45) {
      for (let gz = box.min.z + 0.4; gz <= box.max.z - 0.4; gz += 0.45) {
        rc.set(new THREE.Vector3(gx, box.max.y + 2.0, gz), down);
        const hits = rc.intersectObject(ruin, true);
        if (hits.length > 0 && hits[0].point.y > highThreshold) {
          peaks.push(hits[0].point.clone());
        }
      }
    }

    peaks.sort((a, b) => b.y - a.y);
    const pillars: THREE.Vector3[] = [];
    for (const p of peaks) {
      const farEnough = pillars.every((k) => Math.hypot(p.x - k.x, p.z - k.z) >= 2.0);
      if (farEnough) {
        pillars.push(p);
        if (pillars.length === 3) break;
      }
    }

    while (pillars.length < 3) {
      const i = pillars.length;
      const a = (i / 3) * Math.PI * 2 + 0.4;
      pillars.push(new THREE.Vector3(fallbackCenter.x + Math.cos(a) * 3.1, box.max.y - 0.6, fallbackCenter.z + Math.sin(a) * 3.1));
    }

    // Centroid strictly between the 3 pillars + surface raycast for exact floor elevation
    const cx = (pillars[0].x + pillars[1].x + pillars[2].x) / 3;
    const cz = (pillars[0].z + pillars[1].z + pillars[2].z) / 3;
    rc.set(new THREE.Vector3(cx, box.max.y + 2.0, cz), down);
    const midHits = rc.intersectObject(ruin, true);
    const floorAtMid = midHits.length > 0 ? midHits[0].point.y : fallbackCenter.y + 0.8;
    const avgPillarTop = (pillars[0].y + pillars[1].y + pillars[2].y) / 3;
    // Float suspended neatly mid-air between pillar height (feet clearly floating above stone floor)
    const floatY = Math.min(avgPillarTop - 1.35, Math.max(floorAtMid + 0.95, (floorAtMid + avgPillarTop) * 0.42));

    return { demonFloatPos: new THREE.Vector3(cx, floatY, cz), pillars };
  }

  private async placeRuinOnMap(
    levelScale = 1.0,
    fixedPos: THREE.Vector3 | null = null
  ): Promise<{ center: THREE.Vector3; demonFloatPos: THREE.Vector3; pillars: THREE.Vector3[] }> {
    this.clearRuinAndStrings();
    this.ruinDiscovered = false;
    this.ruinFading = false;
    this.ruinFadeProgress = 0;

    const spawnPos = fixedPos ? fixedPos.clone() : this.pickDistinctDemonSpawn();
    this.lastDemonPos = spawnPos.clone();
    this.ruinPos = spawnPos.clone();

    const ruinRes = await this.modelLoader.loadById('ruin_hill');
    let demonFloatPos = new THREE.Vector3(spawnPos.x, spawnPos.y + 2.2 * levelScale, spawnPos.z);
    let pillars: THREE.Vector3[] = [];

    if (ruinRes) {
      const ruin = ruinRes.object;
      ruin.scale.multiplyScalar(levelScale);
      ruin.position.set(spawnPos.x, spawnPos.y - 0.08 * levelScale, spawnPos.z);
      ruin.rotation.y = Math.random() * Math.PI * 2;
      ruin.traverse((c) => {
        if (c instanceof THREE.Mesh && c.material) {
          const mats = Array.isArray(c.material) ? c.material : [c.material];
          for (const m of mats) {
            m.transparent = true;
            m.opacity = 1.0;
          }
        }
      });
      this.scene.add(ruin);
      this.ruinMesh = ruin;

      const inspected = this.inspectRuinPillars(ruin, spawnPos);
      demonFloatPos = inspected.demonFloatPos;
      pillars = inspected.pillars;
      this.ruinBox = new THREE.Box3().setFromObject(ruin).expandByScalar(0.8 * levelScale);

      // Register 3 fast lightweight AABB pillar colliders scaled cleanly per level
      const pad = 0.85 * levelScale;
      for (const p of pillars) {
        this.collision.addAABB(
          new THREE.Box3(
            new THREE.Vector3(p.x - pad, spawnPos.y, p.z - pad),
            new THREE.Vector3(p.x + pad, Math.max(spawnPos.y + 3.5 * levelScale, p.y), p.z + pad)
          ),
          'ruin_pillar'
        );
      }
    } else {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.35;
        pillars.push(new THREE.Vector3(spawnPos.x + Math.cos(a) * 3.4 * levelScale, spawnPos.y + 4.2 * levelScale, spawnPos.z + Math.sin(a) * 3.4 * levelScale));
      }
    }

    this.ruinPillars = pillars;
    return { center: spawnPos, demonFloatPos, pillars };
  }

  private createDemonEnergyStrings(demonBasePos: THREE.Vector3, pillars: THREE.Vector3[], levelScale = 1.0) {
    // 18 sinister Vecna-style curved tendrils anchored from Demon back/shoulders/hips/arms to the 3 real pillars
    this.ruinLight = new THREE.PointLight(0x8a1024, 2.2, 13 * levelScale, 1.1);
    this.ruinLight.position.set(demonBasePos.x, demonBasePos.y + 1.6 * levelScale, demonBasePos.z);
    this.scene.add(this.ruinLight);

    const bodyOffsets = [
      new THREE.Vector3(0, 1.95 * levelScale, 0),
      new THREE.Vector3(0.38 * levelScale, 1.62 * levelScale, 0.14 * levelScale),
      new THREE.Vector3(-0.38 * levelScale, 1.62 * levelScale, -0.14 * levelScale),
      new THREE.Vector3(0.34 * levelScale, 1.25 * levelScale, -0.18 * levelScale),
      new THREE.Vector3(-0.34 * levelScale, 1.25 * levelScale, 0.18 * levelScale),
      new THREE.Vector3(0, 0.85 * levelScale, 0)
    ];

    const rc = new THREE.Raycaster();
    const tubeRadius = 0.028 * Math.min(2.0, Math.sqrt(levelScale));
    for (let pIdx = 0; pIdx < pillars.length; pIdx++) {
      const pillar = pillars[pIdx];
      for (let sIdx = 0; sIdx < 6; sIdx++) {
        const start = demonBasePos.clone().add(bodyOffsets[sIdx % bodyOffsets.length]);
        const targetY = pillar.y - (0.3 + sIdx * 0.42) * levelScale;
        let end = pillar.clone().add(
          new THREE.Vector3((sIdx % 2 - 0.5) * 0.22 * levelScale, targetY - pillar.y, ((sIdx + 1) % 2 - 0.5) * 0.22 * levelScale)
        );

        // Raycast from Demon body toward pillar stone surface so string cleanly embeds into pillar
        if (this.ruinMesh) {
          const targetAtH = new THREE.Vector3(pillar.x, targetY, pillar.z);
          const dir = targetAtH.clone().sub(start);
          const len = dir.length();
          if (len > 0.2) {
            rc.set(start, dir.normalize());
            const hits = rc.intersectObject(this.ruinMesh, true);
            if (hits.length > 0 && hits[0].distance <= len + 1.5 * levelScale) {
              end = hits[0].point.clone().addScaledVector(rc.ray.direction, 0.05 * levelScale);
            }
          }
        }

        const mid1 = start.clone().lerp(end, 0.35);
        const mid2 = start.clone().lerp(end, 0.68);
        mid1.y += (sIdx % 2 === 0 ? 0.18 : -0.22) * levelScale;
        mid2.y -= 0.15 * levelScale;
        const curve = new THREE.CatmullRomCurve3([start, mid1, mid2, end]);
        const tubeGeo = new THREE.TubeGeometry(curve, 14, tubeRadius, 6, false);
        const mesh = new THREE.Mesh(tubeGeo, this.energyStringMat);
        this.scene.add(mesh);
        this.energyStrings.push(mesh);
      }
    }
  }

  private getActiveProtectorCount(): number {
    let count = 0;
    for (const z of this.zombies) {
      if (z.role === 'protector' && !z.isDead) count++;
    }
    return count;
  }

  private spawnOneProtector(center: THREE.Vector3, cfg: DemonLevelConfig, idx: number, levelScale = 1.0) {
    const limits = getProtectorLimits(cfg.level);
    if (this.getActiveProtectorCount() >= limits.maxActive) return;
    if (this.spawnedProtectorsThisLevel >= limits.maxTotal) return;
    const proto = this.protectorProto ?? this.zombieProto;
    if (!proto) return;
    const a = (idx / Math.max(1, cfg.protectorCount)) * Math.PI * 2 + Math.random() * 0.9;
    const rad = (5.5 + Math.random() * 7.5) * Math.min(1.8, Math.sqrt(levelScale));
    let px = center.x + Math.cos(a) * rad;
    let pz = center.z + Math.sin(a) * rad;
    if (!this.isSpawnClear(px, pz, 0.5, 1.92, false)) {
      px = center.x + Math.cos(a) * 4.5 * levelScale;
      pz = center.z + Math.sin(a) * 4.5 * levelScale;
    }
    const py = this.collision.findGroundHeightBelow(new THREE.Vector3(px, 2.5, pz), 0.42, 3.0) ?? 0.25;
    const isArmed = idx < cfg.armedProtectorCount || (cfg.level === 5 && Math.random() < 0.5);
    const protector = new ZombieEntity(
      'protector',
      cfg.level,
      proto,
      new THREE.Vector3(px, py, pz),
      cfg.protectorHp,
      cfg.protectorSpeed,
      cfg.protectorMeleeDmg,
      isArmed ? 'smg_pistol' : 'none',
      this.protectorAnims
    );
    this.scene.add(protector.mesh);
    this.zombies.push(protector);
    this.spawnedProtectorsThisLevel++;
  }

  async spawnNextDemonZombie(fixedRuinPos: THREE.Vector3 | null = null, hpOverride: number | null = null) {
    const demProto = this.demonProto ?? this.zombieProto;
    if (!demProto || this.currentDemonLevel > 5) return;
    const cfg = DEMON_LEVELS[this.currentDemonLevel - 1];
    const levelScale = Math.pow(1.25, Math.max(0, cfg.level - 1));
    const { center: spawnPos, demonFloatPos, pillars } = await this.placeRuinOnMap(levelScale, fixedRuinPos);
    this.protectorSpawnTimer = getProtectorSpawnIntervalSec(cfg.level);
    this.spawnedProtectorsThisLevel = 0;

    const demon = new ZombieEntity(
      'demon',
      cfg.level,
      demProto,
      demonFloatPos,
      cfg.demonHp,
      cfg.demonSpeed,
      cfg.demonMeleeDmg,
      cfg.demonWeapon,
      this.demonAnims
    );
    if (hpOverride !== null && Number.isFinite(hpOverride) && hpOverride > 0) {
      demon.health = Math.min(demon.maxHealth, hpOverride);
    }
    demon.isFloatingInRuin = true;
    demon.baseFloatY = demonFloatPos.y;
    this.scene.add(demon.mesh);
    this.zombies.push(demon);
    this.activeDemon = demon;

    this.createDemonEnergyStrings(demonFloatPos, pillars, levelScale);

    // Default initial protectors (3 at Level 1)
    for (let i = 0; i < cfg.protectorCount; i++) {
      this.spawnOneProtector(spawnPos, cfg, i, levelScale);
    }

    const modeText =
      cfg.level === 5
        ? `GOD MODE • GLOWING SWORD ONLY • GRENADES & ${cfg.protectorCount} PROTECTORS`
        : cfg.level === 4
        ? `GLOWING SWORD ONLY • ARMED & ${cfg.protectorCount} PROTECTORS`
        : `SLAY WITH GLOWING SWORD • ${cfg.protectorCount} PROTECTORS`;
    this.showBanner(
      `DEMON ZOMBIE LEVEL ${cfg.level}/5 HAS SPAWNED!<br><span style="font-size:12px;color:#ffa502">${modeText}</span>`,
      5000
    );
  }

  raycastZombies(origin: THREE.Vector3, dir: THREE.Vector3, maxDist: number): ZombieRaycastHit | null {
    let closestHit: ZombieRaycastHit | null = null;
    let minDist = maxDist;

    for (const z of this.zombies) {
      if (z.isDead) continue;
      const radius = z.collisionRadius + 0.12;
      const height = z.collisionHeight;
      const base = z.position;

      const ox = origin.x - base.x;
      const oz = origin.z - base.z;
      const a = dir.x * dir.x + dir.z * dir.z;
      const b = 2 * (ox * dir.x + oz * dir.z);
      const c = ox * ox + oz * oz - radius * radius;
      const discr = b * b - 4 * a * c;

      if (discr >= 0 && a > 0.0001) {
        const sqrtD = Math.sqrt(discr);
        for (const t of [(-b - sqrtD) / (2 * a), (-b + sqrtD) / (2 * a)]) {
          if (t > 0.1 && t < minDist) {
            const hitY = origin.y + dir.y * t;
            if (hitY >= base.y && hitY <= base.y + height) {
              minDist = t;
              const point = origin.clone().addScaledVector(dir, t);
              const normal = new THREE.Vector3(point.x - base.x, 0, point.z - base.z).normalize();
              closestHit = {
                zombie: z,
                point,
                normal,
                distance: t,
                isHeadshot: hitY > base.y + height * 0.76
              };
              break;
            }
          }
        }
      }
    }
    return closestHit;
  }

  notifyDemonSwordRequired(z: ZombieEntity) {
    if (z.role !== 'demon' || z.isDead) return;
    const now = performance.now();
    if (now - this.lastSwordNoticeMs < 2600) return;
    this.lastSwordNoticeMs = now;
    this.showBanner(
      `LEVEL ${z.level} DEMON IS IMMUNE TO GUNFIRE & KNIVES!<br><span style="font-size:12px;color:#74b9ff">Equip the Glowing Fantasy Sword to slay it!</span>`,
      2800
    );
  }

  applyExplosionDamage(pos: THREE.Vector3, radius: number, maxDamage: number) {
    for (const z of this.zombies) {
      if (z.isDead) continue;
      const dist = z.position.distanceTo(pos);
      if (dist <= radius) {
        const dmg = Math.round(maxDamage * Math.max(0.25, 1 - dist / radius));
        if (z.role === 'demon') {
          z.takeDamage(dmg, 'explosion');
          this.notifyDemonSwordRequired(z);
          continue;
        }
        const killed = z.takeDamage(dmg, 'explosion');
        this.checkDemonDeath(z, killed);
      }
    }
  }

  applyMeleeDamage(
    playerPos: THREE.Vector3,
    lookDir: THREE.Vector3,
    range: number,
    damage: number,
    isSword = false,
    minDot = 0.45
  ): boolean {
    let hitAny = false;
    const src = isSword ? 'sword' : 'knife';
    for (const z of this.zombies) {
      if (z.isDead) continue;
      const toZ = z.position.clone().sub(playerPos);
      const horizDist = Math.hypot(toZ.x, toZ.z);
      const vertDist = Math.abs(z.position.y + 0.9 - playerPos.y);
      if (horizDist <= range && vertDist <= 3.2) {
        toZ.y = 0;
        if (horizDist > 0.001) toZ.divideScalar(horizDist);
        if (horizDist <= 1.2 || lookDir.dot(toZ) > minDot) {
          hitAny = true;
          if (z.role === 'demon' && !isSword) {
            z.takeDamage(damage, src);
            this.notifyDemonSwordRequired(z);
            continue;
          }
          const killed = z.takeDamage(damage, src);
          this.checkDemonDeath(z, killed);
        }
      }
    }
    return hitAny;
  }

  checkDemonDeath(z: ZombieEntity, wasKilled: boolean) {
    if (!wasKilled) return;
    const dist = z.position.distanceTo(this.player.position);
    this.player.playSpatialSound('zombie_death', dist, z.role === 'demon' ? 0.85 : 0.65, 220);

    if (z.role === 'citizen') {
      this.citizenKillCount++;
      this.levelCitizenKills++;
      const penalty = this.round1(10.0 + (this.citizenKillCount - 1) * 5.0);
      this.levelCitizenPenalty = this.round1(this.levelCitizenPenalty + penalty);
      this.score = Math.max(0, this.round1(this.score - penalty));
      this.syncScoreHud();
      this.showBanner(
        `DO NOT KILL CITIZEN ZOMBIES! (-${penalty.toFixed(1)} SCORE • ${this.citizenKillCount} killed)`,
        2600
      );
      return;
    }

    if (z.role === 'protector') {
      this.killedProtectorsThisLevel++;
      const lim = getProtectorLimits(this.currentDemonLevel);
      const protPool = [26.7, 33.3, 40.0, 46.7, 53.3][this.currentDemonLevel - 1] ?? 26.7;
      if (!this.protectorBonusAwarded) {
        if (Number.isFinite(lim.maxTotal) && this.killedProtectorsThisLevel >= lim.maxTotal) {
          this.protectorBonusAwarded = true;
          this.score = this.round1(this.score + protPool);
          this.syncScoreHud();
          this.showBanner(`ALL ${lim.maxTotal} PROTECTORS SLAIN! +${protPool.toFixed(1)} BONUS!`, 3000);
        }
      }
      return;
    }

    if (z.role === 'demon' && z === this.activeDemon) {
      const completedLevel = this.currentDemonLevel;
      this.activeDemon = null;
      this.ruinFading = true;
      // Trigger dying animation on all remaining Protectors when the Demon falls
      for (const p of this.zombies) {
        if (p.role === 'protector' && !p.isDead) {
          p.takeDamage(p.health + 999, 'sword');
        }
      }

      const demonPts = [140.0, 150.0, 160.0, 170.0, 180.0][completedLevel - 1] ?? 140.0;
      const protPool = [26.7, 33.3, 40.0, 46.7, 53.3][completedLevel - 1] ?? 26.7;
      let earned = demonPts;
      // If Protector sweep bonus wasn't already claimed during level, award proportional share (or full on fixed-total sweep)
      if (!this.protectorBonusAwarded) {
        const lim = getProtectorLimits(completedLevel);
        const protEarned = Number.isFinite(lim.maxTotal)
          ? this.round1(protPool * Math.min(1, this.killedProtectorsThisLevel / Math.max(1, lim.maxTotal)))
          : this.killedProtectorsThisLevel > 0
            ? protPool
            : 0;
        earned = this.round1(earned + protEarned);
      }

      const parSec = [75, 90, 105, 120, 135][completedLevel - 1] ?? 90;
      const rawTimeBonus =
        this.levelElapsedSec <= parSec
          ? Math.min(35.0, (parSec - this.levelElapsedSec) * 0.5)
          : -Math.min(25.0, (this.levelElapsedSec - parSec) * 0.25);
      const timeBonus = this.round1(rawTimeBonus);
      const pacifistBonus = this.levelCitizenKills === 0 ? 20.0 : -this.levelCitizenPenalty;

      // Positive level net adds earned + timeBonus + pacifistBonus (negative citizen penalties already deducted live on kill)
      const levelNet = this.round1(earned + timeBonus + (this.levelCitizenKills === 0 ? 20.0 : 0));
      this.levelScores[completedLevel - 1] = this.round1(levelNet - this.levelCitizenPenalty);
      this.score = Math.max(0, this.round1(this.score + levelNet));
      this.syncScoreHud();

      // Level-completion coin rewards: L1: 200+50%, L2: 250+50%, L3: 300+50%, L4: 400+75%, L5: 500+50%
      const baseCoins = [200, 250, 300, 400, 500][completedLevel - 1] ?? 200;
      const pctBonus = completedLevel === 4 ? 0.75 : 0.50;
      const coinReward = baseCoins + Math.floor(this.inventory.coins * pctBonus);
      this.inventory.addCoins(coinReward);

      const isVictory = completedLevel >= 5;
      this.allDemonsDefeated = isVictory;
      this.lastCompleteBreakdown = {
        completedLevel,
        nextLevel: Math.min(5, completedLevel + 1),
        earned,
        timeBonus,
        pacifistBonus,
        coinReward,
        isVictory
      };
      this.onStateMutated?.();
      setTimeout(() => {
        this.showLevelCompletePrompt(completedLevel, Math.min(5, completedLevel + 1), {
          earned,
          timeBonus,
          pacifistBonus,
          coinReward,
          isVictory
        });
      }, 2500);
    }
  }

  private handleEnemyRangedFire(origin: THREE.Vector3, target: THREE.Vector3, weapon: EnemyWeaponType, level: number) {
    if (weapon === 'demon_spell') {
      let orbMesh: THREE.Object3D;
      if (this.flameBallProto) {
        orbMesh = this.flameBallProto.clone(true);
        const s = 0.58 + Math.max(0, level - 3) * 0.12;
        orbMesh.scale.setScalar(s);
        orbMesh.position.copy(origin);
      } else {
        orbMesh = new THREE.Mesh(
          new THREE.SphereGeometry(0.24, 10, 8),
          new THREE.MeshBasicMaterial({ color: 0xff5500 })
        );
        orbMesh.position.copy(origin);
      }
      this.scene.add(orbMesh);
      const vel = target.clone().sub(origin).normalize().multiplyScalar(17.5);
      this.enemyGrenades.push({
        mesh: orbMesh,
        pos: origin.clone(),
        vel,
        fuse: 2.2,
        isSpell: true,
        spellDmg: 16 + level * 4
      });
    } else if (weapon === 'grenade') {
      const gMesh = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 8, 8),
        new THREE.MeshLambertMaterial({ color: 0x2f6b2f })
      );
      gMesh.position.copy(origin);
      this.scene.add(gMesh);
      const dir = target.clone().sub(origin);
      const vel = dir.normalize().multiplyScalar(14);
      vel.y += 5.5;
      this.enemyGrenades.push({ mesh: gMesh, pos: origin.clone(), vel, fuse: 1.6 });
    } else {
      const dmg = weapon === 'pistol_rifle' ? 8 + level : 6;
      const dist = origin.distanceTo(target);
      if (dist < 32 && Math.random() < 0.45) {
        this.inventory.applyDamage(dmg, 'Armed Zombie Gunfire');
        this.player.screenShake = Math.max(this.player.screenShake, 0.12);
        this.player.playProceduralTone('pistol');
      }
    }
  }

  /**
   * Returns true if the dead corpse lies within the camera's visible sight (frustum/close range)
   * without a solid building/obstacle wall between the player's camera and the corpse.
   */
  isCorpseInPlayerSight(z: ZombieEntity, frustum?: THREE.Frustum): boolean {
    const cam = this.player.camera;
    const camPos = cam.position;
    const corpseCenter = new THREE.Vector3(z.position.x, z.position.y + 0.35, z.position.z);
    const toCorpse = corpseCenter.clone().sub(camPos);
    const dist = toCorpse.length();
    if (dist > 80.0) return false;

    let activeFrustum = frustum;
    if (!activeFrustum) {
      cam.updateMatrixWorld();
      const projScreen = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      activeFrustum = new THREE.Frustum().setFromProjectionMatrix(projScreen);
    }

    // Consider close perimeter (< 2.5m) or active camera frustum as in player sight
    if (dist > 2.5 && !activeFrustum.containsPoint(corpseCenter)) {
      return false;
    }

    if (dist > 0.6) {
      toCorpse.divideScalar(dist);
      const wallHit = this.collision.raycastWorld(camPos, toCorpse, dist - 0.55);
      if (wallHit) return false;
    }
    return true;
  }

  update(delta: number) {
    if (!this.hordeReady || this.isPaused) return;
    if (!this.awaitingNextLevelConfirm && !this.player.isDead) {
      this.levelElapsedSec += delta;
    }
    const playerPos = this.player.position;
    const camQuat = this.player.camera.quaternion;

    // Citizen spawn rule: 10 nearby citizens on critical boot -> spawn remaining up to 90 total when player crosses 50m radius
    if (!this.extraWaveSpawned && playerPos.distanceTo(this.initialPlayerPos) > INITIAL_SPAWN_RADIUS_M) {
      this.extraWaveSpawned = true;
      this.spawnRemainingCitizensEvenly(Math.max(0, TOTAL_CITIZEN_ZOMBIES - this.spawnedCitizenTotal));
    }

    // Ruin sight detection (<= 50m + camera frustum + unobstructed LOS including ruin's own mesh) & infinite protector spawner inside 20m
    if (this.ruinPos) {
      const distToRuin = playerPos.distanceTo(this.ruinPos);
      if (!this.ruinDiscovered && distToRuin <= 50.0) {
        this.player.camera.updateMatrixWorld();
        const proj = new THREE.Matrix4().multiplyMatrices(
          this.player.camera.projectionMatrix,
          this.player.camera.matrixWorldInverse
        );
        const frustum = new THREE.Frustum().setFromProjectionMatrix(proj);
        const checkTargets = [
          new THREE.Vector3(this.ruinPos.x, this.ruinPos.y + 3.0, this.ruinPos.z),
          ...this.ruinPillars
        ];
        const camPos = this.player.camera.position;
        for (const rt of checkTargets) {
          if (!frustum.containsPoint(rt)) continue;
          const dir = rt.clone().sub(camPos);
          const len = dir.length();
          if (len <= 0.6) {
            this.ruinDiscovered = true;
            break;
          }
          const hit = this.collision.raycastWorld(camPos, dir.divideScalar(len), len - 0.5);
          if (!hit || hit.tag === 'ruin_pillar' || (this.ruinBox && this.ruinBox.containsPoint(hit.point))) {
            this.ruinDiscovered = true;
            break;
          }
        }
      }

      if (
        (distToRuin <= RUIN_PLAYER_TRIGGER_M || (this.activeDemon?.hasBrokenFree ?? false)) &&
        this.activeDemon &&
        !this.activeDemon.isDead
      ) {
        const limits = getProtectorLimits(this.currentDemonLevel);
        if (
          this.getActiveProtectorCount() < limits.maxActive &&
          this.spawnedProtectorsThisLevel < limits.maxTotal
        ) {
          this.protectorSpawnTimer -= delta;
          if (this.protectorSpawnTimer <= 0) {
            const cfg = DEMON_LEVELS[Math.min(DEMON_LEVELS.length - 1, this.currentDemonLevel - 1)];
            const lvlScale = Math.pow(1.25, Math.max(0, cfg.level - 1));
            this.protectorSpawnTimer = getProtectorSpawnIntervalSec(cfg.level);
            this.spawnOneProtector(this.ruinPos, cfg, Math.floor(Math.random() * 12), lvlScale);
          }
        }
      }
    }

    // When a Level 3–5 Demon shatters out of the ruin tendrils to charge, remove the bound energy strings cleanly
    if (this.activeDemon?.hasBrokenFree && this.energyStrings.length > 0 && !this.ruinFading) {
      for (const s of this.energyStrings) {
        this.scene.remove(s);
        s.geometry.dispose();
      }
      this.energyStrings = [];
    }

    if (this.ruinFading) {
      this.ruinFadeProgress = Math.min(1, this.ruinFadeProgress + delta * 0.45);
      const alpha = 1 - this.ruinFadeProgress;
      this.energyStringMat.opacity = alpha * 0.92;
      if (this.ruinMesh) {
        this.ruinMesh.position.y -= delta * 0.65;
        this.ruinMesh.traverse((c) => {
          if (c instanceof THREE.Mesh && c.material) {
            const mats = Array.isArray(c.material) ? c.material : [c.material];
            for (const m of mats) m.opacity = alpha;
          }
        });
      }
      if (this.ruinFadeProgress >= 1) {
        this.clearRuinAndStrings();
        this.ruinFading = false;
      }
    } else if (this.energyStrings.length > 0) {
      const pulse = 0.35 + 0.25 * Math.sin(performance.now() * 0.005);
      this.energyStringMat.emissiveIntensity = pulse;
      if (this.ruinLight) {
        this.ruinLight.intensity = 1.6 + pulse * 1.4;
      }
    }

    for (let i = this.enemyGrenades.length - 1; i >= 0; i--) {
      const g = this.enemyGrenades[i];
      if (!g.isSpell) {
        g.vel.y -= 15 * delta;
      }
      g.pos.addScaledVector(g.vel, delta);
      if (!g.isSpell && g.pos.y < 0.25) {
        g.pos.y = 0.25;
        g.vel.multiplyScalar(0.4);
      }
      g.mesh.position.copy(g.pos);
      if (g.isSpell) {
        g.mesh.rotation.y += delta * 7.5;
        g.mesh.rotation.x += delta * 3.8;
      }
      g.fuse -= delta;
      const distToPlayer = g.pos.distanceTo(playerPos);
      const spellDirectHit = Boolean(g.isSpell && distToPlayer < 1.35);
      if (g.fuse <= 0 || spellDirectHit) {
        this.scene.remove(g.mesh);
        this.enemyGrenades.splice(i, 1);
        const radius = g.isSpell ? 4.2 : 7.5;
        if (distToPlayer < radius) {
          const baseDmg = g.spellDmg ?? 35;
          const dmg = Math.round(baseDmg * (1 - distToPlayer / radius));
          this.inventory.applyDamage(dmg, g.isSpell ? 'Demon Spell Attack' : 'Demon Level 5 Grenade');
          this.player.screenShake = Math.max(this.player.screenShake, 0.38);
          this.player.playProceduralTone('explosion');
        }
      }
    }

    let corpseFrustum: THREE.Frustum | null = null;
    let closestChaseDist = 999;
    for (let i = this.zombies.length - 1; i >= 0; i--) {
      const z = this.zombies[i];
      z.update(
        delta,
        playerPos,
        camQuat,
        this.collision,
        (dmg, isDemon) => {
          this.inventory.applyDamage(
            dmg,
            isDemon ? 'Demon Zombie Attack' : z.role === 'protector' ? 'Protector Zombie Attack' : 'Zombie Citizen Attack'
          );
          this.player.screenShake = Math.max(this.player.screenShake, isDemon ? 0.28 : 0.15);
          this.player.playSpatialSound('zombie_scream', z.position.distanceTo(playerPos), isDemon ? 0.78 : 0.58, 950);
        },
        (origin, target, weapon, level) => this.handleEnemyRangedFire(origin, target, weapon, level),
        this.ruinPos,
        this.ruinDiscovered
      );
      if (!z.isDead && z.isChasing) {
        const d = z.position.distanceTo(playerPos);
        if (d < closestChaseDist) closestChaseDist = d;
      }

      // Keep dead zombie corpses for 30-45s, and NEVER despawn while in the player's sight
      if (z.isDead && z.corpseTimer <= 0) {
        if (!corpseFrustum) {
          this.player.camera.updateMatrixWorld();
          const projScreen = new THREE.Matrix4().multiplyMatrices(
            this.player.camera.projectionMatrix,
            this.player.camera.matrixWorldInverse
          );
          corpseFrustum = new THREE.Frustum().setFromProjectionMatrix(projScreen);
        }
        if (!this.isCorpseInPlayerSight(z, corpseFrustum)) {
          z.destroy(this.scene);
          this.zombies.splice(i, 1);
        }
      }
    }
    if (closestChaseDist <= 22) {
      this.player.playSpatialSound('zombie_sound', closestChaseDist, 0.44, 4200);
    }
  }
}
