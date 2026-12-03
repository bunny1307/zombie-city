import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

export type WeaponGripPose =
  | 'none'
  | 'smg'
  | 'knife'
  | 'sword'
  | 'shotgun'
  | 'rifle'
  | 'pistol'
  | 'grenade'
  | 'food';

export interface SoldierAnimState {
  speed: number;
  forwardSpeed?: number; // + forward, - backward
  strafeSpeed?: number;  // + right, - left
  isSprinting: boolean;
  isGrounded: boolean;
  isOnStairs: boolean;
  stairDirection: number; // +1 walking up steps, -1 walking down steps, 0 flat
  isCrouching: boolean;
  flashlightOn: boolean;
  pitch: number;
  grip: WeaponGripPose;
  isAiming: boolean;
  isFiring?: boolean;
  isDrawing?: boolean;
  drawNonce?: number;
  attackProgress: number; // 0 = idle, (0..1] across strike/shot/throw/eat
  isJumpAttack?: boolean;
  attackNonce?: number;
  isReloading: boolean;
  reloadProgress?: number; // 0..1 across reload phases
  aimTarget?: THREE.Vector3; // 3D world position where the crosshair is aiming
}

/**
 * Loads `military_man_army_man_soldier.glb` and converts its static T-pose meshes
 * into an 11-bone anatomical GPU-skinned character rig (pelvis, torso, head,
 * bilateral shoulders + elbows, bilateral hips + knees).
 *
 * Coordinate convention: Soldier faces `+Z`, `+Y` is up, `-X` is the soldier's RIGHT arm/leg,
 * and `+X` is the soldier's LEFT arm/leg (so in TPV after Y-rotation PI, `-X` sits on the screen's RIGHT!).
 */
export class AnimatedSoldierRig {
  root = new THREE.Group();
  loaded = false;

  private rootPelvis!: THREE.Bone;
  private torsoBone!: THREE.Bone;
  private headBone!: THREE.Bone;
  private leftShoulder!: THREE.Bone;
  private leftElbow!: THREE.Bone;
  private leftHandBone!: THREE.Bone;
  private rightShoulder!: THREE.Bone;
  private rightElbow!: THREE.Bone;
  private rightHandBone!: THREE.Bone;
  private leftHip!: THREE.Bone;
  private leftKnee!: THREE.Bone;
  private rightHip!: THREE.Bone;
  private rightKnee!: THREE.Bone;

  private rightHandMount = new THREE.Group();
  private leftHandMount = new THREE.Group();
  private mountOverridePos: THREE.Vector3 | null = null;
  private mountOverrideRot: THREE.Euler | null = null;
  private mountOverrideScale: number | null = null;
  private equippedHandObj: THREE.Object3D | null = null;
  private equippedItemId: string | null = null;
  private equippedLeftTorchObj: THREE.Object3D | null = null;

  private idlePhase = 0;
  private walkCycle = 0;
  private moveBlend = 0;
  private sprintBlend = 0;
  private crouchBlend = 0;
  private airTime = 0;
  swordSlashParity = 0;

  private swordMixer: THREE.AnimationMixer | null = null;
  private swordActions: Record<string, THREE.AnimationAction> = {};
  private gunActions: Record<string, THREE.AnimationAction> = {};
  activeSwordAnim = '';
  activeGunAnim = '';
  private activeMixamoMode: 'none' | 'sword' | 'gun' | 'unarmed' = 'none';
  private activeLowerAnim = '';
  private activeUpperAnim = '';
  private lastAttackNonce = -1;
  private lastDrawNonce = -1;

  async load(): Promise<boolean> {
    const loader = new GLTFLoader();
    const draco = new DRACOLoader();
    draco.setDecoderPath('/draco/');
    loader.setDRACOLoader(draco);

    try {
      const gltf = await loader.loadAsync('/models/characters/military_man_army_man_soldier.glb');
      const raw = gltf.scene;
      raw.updateMatrixWorld(true);

      const rawBox = new THREE.Box3().setFromObject(raw);
      const rawSize = rawBox.getSize(new THREE.Vector3());
      const rawCenter = rawBox.getCenter(new THREE.Vector3());
      const targetHeight = 1.78;
      const scale = targetHeight / Math.max(rawSize.y, 0.01);

      // Build 11-bone anatomical skeleton facing +Z: -X = RIGHT side, +X = LEFT side
      this.rootPelvis = new THREE.Bone();
      this.rootPelvis.name = 'pelvis';
      this.rootPelvis.position.set(0, 0.88, 0);

      this.torsoBone = new THREE.Bone();
      this.torsoBone.name = 'torso';
      this.torsoBone.position.set(0, 0, 0);
      this.rootPelvis.add(this.torsoBone);

      this.headBone = new THREE.Bone();
      this.headBone.name = 'head';
      this.headBone.position.set(0, 0.64, 0);
      this.torsoBone.add(this.headBone);

      // Anatomical LEFT arm (+X)
      this.leftShoulder = new THREE.Bone();
      this.leftShoulder.name = 'leftShoulder';
      this.leftShoulder.rotation.order = 'YXZ';
      this.leftShoulder.position.set(0.21, 0.50, 0);
      this.torsoBone.add(this.leftShoulder);

      this.leftElbow = new THREE.Bone();
      this.leftElbow.name = 'leftElbow';
      this.leftElbow.position.set(0.24, 0, 0);
      this.leftShoulder.add(this.leftElbow);

      this.leftHandBone = new THREE.Bone();
      this.leftHandBone.name = 'leftHand';
      this.leftHandBone.position.set(0.31, 0, 0); // wrist at world X = +0.72m
      this.leftElbow.add(this.leftHandBone);

      // Anatomical RIGHT arm (-X) — matches right hand in FPV and screen right in TPV!
      this.rightShoulder = new THREE.Bone();
      this.rightShoulder.name = 'rightShoulder';
      this.rightShoulder.rotation.order = 'YXZ';
      this.rightShoulder.position.set(-0.21, 0.50, 0);
      this.torsoBone.add(this.rightShoulder);

      this.rightElbow = new THREE.Bone();
      this.rightElbow.name = 'rightElbow';
      this.rightElbow.position.set(-0.24, 0, 0);
      this.rightShoulder.add(this.rightElbow);

      this.rightHandBone = new THREE.Bone();
      this.rightHandBone.name = 'rightHand';
      this.rightHandBone.position.set(-0.31, 0, 0); // wrist at world X = -0.72m
      this.rightElbow.add(this.rightHandBone);

      // Anatomical LEFT leg (+X) & RIGHT leg (-X)
      this.leftHip = new THREE.Bone();
      this.leftHip.name = 'leftHip';
      this.leftHip.position.set(0.10, 0, 0);
      this.rootPelvis.add(this.leftHip);

      this.leftKnee = new THREE.Bone();
      this.leftKnee.name = 'leftKnee';
      this.leftKnee.position.set(0, -0.43, 0);
      this.leftHip.add(this.leftKnee);

      this.rightHip = new THREE.Bone();
      this.rightHip.name = 'rightHip';
      this.rightHip.position.set(-0.10, 0, 0);
      this.rootPelvis.add(this.rightHip);

      this.rightKnee = new THREE.Bone();
      this.rightKnee.name = 'rightKnee';
      this.rightKnee.position.set(0, -0.43, 0);
      this.rightHip.add(this.rightKnee);

      // Right hand socket attaches inside anatomical RIGHT palm (-0.12m from -0.72 wrist = -0.84m world)
      this.rightHandMount.name = 'rightHandMount';
      this.rightHandMount.position.set(-0.12, -0.015, 0.015);
      this.rightHandMount.rotation.set(Math.PI / 2, Math.PI / 2, 0);
      this.rightHandBone.add(this.rightHandMount);
      if (this.equippedHandObj) {
        this.rightHandMount.add(this.equippedHandObj);
      }

      // Left hand socket attaches inside anatomical LEFT palm (+0.12m from +0.72 wrist = +0.84m world)
      this.leftHandMount.name = 'leftHandMount';
      this.leftHandMount.position.set(0.12, -0.015, 0.015);
      this.leftHandMount.rotation.set(Math.PI / 2, -Math.PI / 2, 0);
      this.leftHandBone.add(this.leftHandMount);
      if (this.equippedLeftTorchObj) {
        this.leftHandMount.add(this.equippedLeftTorchObj);
      }

      const bones = [
        this.rootPelvis,    // 0
        this.torsoBone,     // 1
        this.headBone,      // 2
        this.leftShoulder,  // 3 (+X)
        this.leftElbow,     // 4 (+X)
        this.rightShoulder, // 5 (-X)
        this.rightElbow,    // 6 (-X)
        this.leftHip,       // 7 (+X)
        this.leftKnee,      // 8 (+X)
        this.rightHip,      // 9 (-X)
        this.rightKnee,     // 10 (-X)
        this.leftHandBone,  // 11 (+X glove)
        this.rightHandBone  // 12 (-X glove)
      ];

      this.root.add(this.rootPelvis);

      const normMatrix = new THREE.Matrix4()
        .makeScale(scale, scale, scale)
        .multiply(new THREE.Matrix4().makeTranslation(-rawCenter.x, -rawBox.min.y, -rawCenter.z));

      raw.traverse((child) => {
        if (!(child instanceof THREE.Mesh) || !child.geometry) return;

        const geo = child.geometry.clone();
        const combined = new THREE.Matrix4().multiplyMatrices(normMatrix, child.matrixWorld);
        geo.applyMatrix4(combined);

        const srcMat = Array.isArray(child.material) ? child.material[0] : child.material;
        const std = srcMat as THREE.MeshStandardMaterial;

        const pos = geo.getAttribute('position');
        if ((std?.name || '').toLowerCase() === 'body' && pos.count > 400) {
          const idx = geo.getIndex();
          if (idx) {
            const keepIdx: number[] = [];
            for (let t = 0; t < idx.count; t += 3) {
              const a = idx.getX(t);
              const b = idx.getX(t + 1);
              const c = idx.getX(t + 2);
              const avgY = (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3;
              const avgX = (pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3;
              if (avgY < 1.46 && Math.abs(avgX) < 0.79) continue;
              keepIdx.push(a, b, c);
            }
            geo.setIndex(keepIdx);
          }
        }

        const vCount = pos.count;
        const skinIndices = new Uint16Array(vCount * 4);
        const skinWeights = new Float32Array(vCount * 4);

        for (let i = 0; i < vCount; i++) {
          const x = pos.getX(i);
          const y = pos.getY(i);

          let b0 = 1;
          let b1 = 1;
          let w0 = 1.0;
          let w1 = 0.0;

          if (y < 0.89) {
            // +X -> left leg (7, 8), -X -> right leg (9, 10)
            const hipBone = x >= 0 ? 7 : 9;
            const kneeBone = x >= 0 ? 8 : 10;
            if (y > 0.78) {
              const t = (0.89 - y) / 0.11;
              b0 = hipBone; w0 = t;
              b1 = 0; w1 = 1 - t;
            } else if (y > 0.49) {
              b0 = hipBone; w0 = 1;
            } else if (y > 0.40) {
              const t = (0.49 - y) / 0.09;
              b0 = kneeBone; w0 = t;
              b1 = hipBone; w1 = 1 - t;
            } else {
              b0 = kneeBone; w0 = 1;
            }
          } else if (y >= 1.20 && y <= 1.56 && x > 0.17) {
            // Anatomical LEFT arm (+X -> bones 3, 4 & wrist/glove 11)
            if (x < 0.26) {
              const t = (x - 0.17) / 0.09;
              b0 = 3; w0 = t;
              b1 = 1; w1 = 1 - t;
            } else if (x < 0.41) {
              b0 = 3; w0 = 1;
            } else if (x < 0.49) {
              const t = (x - 0.41) / 0.08;
              b0 = 4; w0 = t;
              b1 = 3; w1 = 1 - t;
            } else if (x < 0.69) {
              b0 = 4; w0 = 1;
            } else if (x < 0.75) {
              const t = (x - 0.69) / 0.06;
              b0 = 11; w0 = t;
              b1 = 4; w1 = 1 - t;
            } else {
              b0 = 11; w0 = 1;
            }
          } else if (y >= 1.20 && y <= 1.56 && x < -0.17) {
            // Anatomical RIGHT arm (-X -> bones 5, 6 & wrist/glove 12)
            if (x > -0.26) {
              const t = (-0.17 - x) / 0.09;
              b0 = 5; w0 = t;
              b1 = 1; w1 = 1 - t;
            } else if (x > -0.41) {
              b0 = 5; w0 = 1;
            } else if (x > -0.49) {
              const t = (-0.41 - x) / 0.08;
              b0 = 6; w0 = t;
              b1 = 5; w1 = 1 - t;
            } else if (x > -0.69) {
              b0 = 6; w0 = 1;
            } else if (x > -0.75) {
              const t = (-0.69 - x) / 0.06;
              b0 = 12; w0 = t;
              b1 = 6; w1 = 1 - t;
            } else {
              b0 = 12; w0 = 1;
            }
          } else if (y > 1.49) {
            if (y < 1.56) {
              const t = (y - 1.49) / 0.07;
              b0 = 2; w0 = t;
              b1 = 1; w1 = 1 - t;
            } else {
              b0 = 2; w0 = 1;
            }
          }

          skinIndices[i * 4] = b0;
          skinIndices[i * 4 + 1] = b1;
          skinWeights[i * 4] = w0;
          skinWeights[i * 4 + 1] = w1;
        }

        geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
        geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

        const fastMat = new THREE.MeshLambertMaterial({
          map: std.map ?? null,
          color: std.color ? std.color.clone() : new THREE.Color(0xffffff)
        });

        const skinned = new THREE.SkinnedMesh(geo, fastMat);
        skinned.castShadow = false;
        skinned.receiveShadow = false;
        skinned.frustumCulled = false;
        this.root.add(skinned);
      });

      this.root.parent?.updateMatrixWorld(true);
      this.root.updateMatrixWorld(true);
      const skeleton = new THREE.Skeleton(bones);
      for (const child of this.root.children) {
        if (child instanceof THREE.SkinnedMesh) {
          child.bind(skeleton, child.matrixWorld);
        }
      }

      // Drop both arms naturally along body sides (+X drops with -1.36; -X drops with +1.36)
      this.leftShoulder.rotation.z = -1.36;
      this.rightShoulder.rotation.z = 1.36;
      this.leftElbow.rotation.y = -0.36;
      this.rightElbow.rotation.y = 0.36;

      await this.loadMixamoClipBanks();

      this.loaded = true;
      return true;
    } catch (err) {
      console.warn('Could not load military_man_army_man_soldier.glb:', err);
      return false;
    }
  }

  private async fetchJsonClipBank(url: string) {
    const resp = await fetch(url);
    if (!resp.ok) return [];
    const data = (await resp.json()) as {
      clips: Array<{
        name: string;
        duration: number;
        times: number[];
        pelvisPos: number[];
        tracks: Record<string, number[]>;
      }>;
    };
    return data.clips;
  }

  private buildClipFromJson(
    c: { name: string; duration: number; times: number[]; pelvisPos: number[]; tracks: Record<string, number[]> },
    allowTracks?: Set<string>,
    clipName?: string
  ): THREE.AnimationClip {
    const kfTracks: THREE.KeyframeTrack[] = [];
    if (!allowTracks || allowTracks.has('pelvis.position')) {
      kfTracks.push(new THREE.VectorKeyframeTrack('pelvis.position', c.times, c.pelvisPos));
    }
    for (const [bName, vals] of Object.entries(c.tracks)) {
      const tName = `${bName}.quaternion`;
      if (!allowTracks || allowTracks.has(tName)) {
        kfTracks.push(new THREE.QuaternionKeyframeTrack(tName, c.times, vals));
      }
    }
    return new THREE.AnimationClip(clipName ?? c.name, c.duration, kfTracks);
  }

  private async loadMixamoClipBanks() {
    this.swordMixer = new THREE.AnimationMixer(this.root);
    try {
      const swordClips = await this.fetchJsonClipBank('/models/characters/player_sword_anims.json');
      for (const c of swordClips) {
        const action = this.swordMixer.clipAction(this.buildClipFromJson(c));
        if (c.name === 'slash' || c.name === 'jump_attack' || c.name === 'jump') {
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
          if (c.name === 'slash') action.timeScale = 1.35;
          if (c.name === 'jump_attack') action.timeScale = 1.55;
          if (c.name === 'jump') action.timeScale = 1.12;
        } else {
          action.setLoop(THREE.LoopRepeat, Infinity);
        }
        this.swordActions[c.name] = action;
      }
    } catch (err) {
      console.warn('Sword Mixamo clips skipped:', err);
    }

    try {
      const gunClips = await this.fetchJsonClipBank('/models/characters/player_gun_anims.json');
      const LOWER = new Set([
        'pelvis.position',
        'pelvis.quaternion',
        'leftHip.quaternion',
        'leftKnee.quaternion',
        'rightHip.quaternion',
        'rightKnee.quaternion'
      ]);
      const UPPER = new Set([
        'torso.quaternion',
        'head.quaternion',
        'leftShoulder.quaternion',
        'leftElbow.quaternion',
        'leftHand.quaternion',
        'rightShoulder.quaternion',
        'rightElbow.quaternion',
        'rightHand.quaternion'
      ]);

      const reg = (name: string, clip: THREE.AnimationClip, once = false, timeScale = 1.0, clamp = true) => {
        const act = this.swordMixer!.clipAction(clip);
        act.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
        act.clampWhenFinished = clamp;
        act.timeScale = timeScale;
        this.gunActions[name] = act;
      };

      for (const c of gunClips) {
        if (c.name === 'unarmed_run') {
          reg('unarmed_run', this.buildClipFromJson(c));
          reg('run_lower', this.buildClipFromJson(c, LOWER, 'run_lower'));
        } else if (c.name === 'death') {
          reg('death', this.buildClipFromJson(c), true, 1.0, true);
        } else if (c.name === 'rifle_idle') {
          reg('idle_lower', this.buildClipFromJson(c, LOWER, 'idle_lower'));
          reg('rifle_idle_upper', this.buildClipFromJson(c, UPPER, 'rifle_idle_upper'));
        } else if (c.name === 'gunplay') {
          reg('gunplay_upper', this.buildClipFromJson(c, UPPER, 'gunplay_upper'), false, 1.2);
        } else if (c.name === 'gunplay_rapid') {
          reg('gunplay_rapid_upper', this.buildClipFromJson(c, UPPER, 'gunplay_rapid_upper'), false, 1.0);
        } else if (c.name === 'draw_gun') {
          reg('draw_gun_upper', this.buildClipFromJson(c, UPPER, 'draw_gun_upper'), true, 2.2, false);
        }
      }
    } catch (err) {
      console.warn('Gun Mixamo clips skipped:', err);
    }
  }

  private playBankAnim(
    bank: Record<string, THREE.AnimationAction>,
    curName: string,
    nextName: string,
    fadeSec = 0.16,
    forceRestart = false
  ): string {
    const next = bank[nextName];
    if (!next) return curName;
    if (curName === nextName && !forceRestart) return curName;
    const prev = curName ? bank[curName] : undefined;
    next.reset();
    next.setEffectiveWeight(1);
    next.play();
    if (prev && prev !== next && fadeSec > 0) {
      prev.crossFadeTo(next, fadeSec, false);
    }
    return nextName;
  }

  private resetFromMixamoMode() {
    this.swordMixer?.stopAllAction();
    this.activeMixamoMode = 'none';
    this.activeSwordAnim = '';
    this.activeGunAnim = '';
    this.activeLowerAnim = '';
    this.activeUpperAnim = '';
    this.rootPelvis.position.set(0, 0.88, 0);
    for (const obj of [
      this.rootPelvis,
      this.torsoBone,
      this.headBone,
      this.leftShoulder,
      this.leftElbow,
      this.leftHandBone,
      this.rightShoulder,
      this.rightElbow,
      this.rightHandBone,
      this.leftHip,
      this.leftKnee,
      this.rightHip,
      this.rightKnee
    ]) {
      obj.quaternion.identity();
    }
    this.rightHandMount.position.set(-0.12, -0.015, 0.015);
    this.rightHandMount.rotation.set(Math.PI / 2, Math.PI / 2, 0);
  }

  // Calibrated weapon grips per item & Mixamo pose
  private static readonly SWORD_GRIP_EULER = new THREE.Euler(
    Math.PI,
    THREE.MathUtils.degToRad(25),
    THREE.MathUtils.degToRad(60),
    'XYZ'
  );
  private static readonly SWORD_RUN_GRIP_EULER = new THREE.Euler(
    Math.PI,
    THREE.MathUtils.degToRad(-10),
    THREE.MathUtils.degToRad(-89),
    'XYZ'
  );
  private static readonly KNIFE_GRIP_EULER = new THREE.Euler(
    THREE.MathUtils.degToRad(-103),
    THREE.MathUtils.degToRad(-59),
    THREE.MathUtils.degToRad(158),
    'XYZ'
  );
  private static readonly HOLD_GRIP_EULER = new THREE.Euler(0, 0, 0, 'XYZ');
  private static readonly TORCH_HOLD_EULER = new THREE.Euler(0, Math.PI / 2, 0, 'XYZ');

  private static readonly GUN_EULERS: Record<string, THREE.Euler> = {
    gunplay_rapid: new THREE.Euler(THREE.MathUtils.degToRad(-151), THREE.MathUtils.degToRad(85), THREE.MathUtils.degToRad(-101), 'XYZ'),
    aim_run:       new THREE.Euler(THREE.MathUtils.degToRad(-151), THREE.MathUtils.degToRad(85), THREE.MathUtils.degToRad(-101), 'XYZ'),
    gunplay:       new THREE.Euler(THREE.MathUtils.degToRad(161), THREE.MathUtils.degToRad(80), THREE.MathUtils.degToRad(-69), 'XYZ'),
    rifle_idle:    new THREE.Euler(THREE.MathUtils.degToRad(-63), THREE.MathUtils.degToRad(69), THREE.MathUtils.degToRad(171), 'XYZ'),
    run_carry:     new THREE.Euler(THREE.MathUtils.degToRad(-63), THREE.MathUtils.degToRad(69), THREE.MathUtils.degToRad(171), 'XYZ'),
    draw_gun:      new THREE.Euler(THREE.MathUtils.degToRad(-39), THREE.MathUtils.degToRad(86), THREE.MathUtils.degToRad(135), 'XYZ'),
    pistol_gp:     new THREE.Euler(THREE.MathUtils.degToRad(161), THREE.MathUtils.degToRad(82), THREE.MathUtils.degToRad(-65), 'XYZ'),
    pistol_rapid:  new THREE.Euler(THREE.MathUtils.degToRad(-151), THREE.MathUtils.degToRad(85), THREE.MathUtils.degToRad(-101), 'XYZ')
  };

  private static readonly GUN_ITEM_POS: Record<string, [number, number, number]> = {
    thompson_smg:  [-0.155, -0.035, -0.025],
    ppsh_smg:      [-0.155, -0.035, -0.020],
    assault_rifle: [-0.155, -0.035, -0.035],
    stg44_rifle:   [-0.155, -0.035, -0.030],
    m1_garand:     [-0.155, -0.035, -0.015],
    pump_shotgun:  [-0.145, -0.030, -0.015],
    pistol_9mm:    [-0.135, -0.022,  0.008],
    m1911_pistol:  [-0.135, -0.022,  0.008]
  };

  private static seatModeForGrip(grip: WeaponGripPose): 'sword' | 'sword_run' | 'knife' | 'gun' | 'pistol' | 'hold' {
    if (grip === 'sword') return 'sword';
    if (grip === 'knife') return 'knife';
    if (grip === 'pistol') return 'pistol';
    if (grip === 'smg' || grip === 'rifle' || grip === 'shotgun') return 'gun';
    return 'hold';
  }

  private applyHandMountSeat(mode: 'sword' | 'sword_run' | 'knife' | 'gun' | 'pistol' | 'hold', poseHint = 'gunplay_rapid') {
    if (this.mountOverridePos && this.mountOverrideRot) {
      this.rightHandMount.position.copy(this.mountOverridePos);
      this.rightHandMount.rotation.copy(this.mountOverrideRot);
      if (this.equippedHandObj && this.mountOverrideScale !== null) {
        this.equippedHandObj.scale.setScalar(this.mountOverrideScale);
      }
      return;
    }
    if (mode === 'sword_run') {
      this.rightHandMount.position.set(-0.165, -0.04, -0.02);
      this.rightHandMount.rotation.copy(AnimatedSoldierRig.SWORD_RUN_GRIP_EULER);
    } else if (mode === 'sword') {
      this.rightHandMount.position.set(-0.165, -0.04, -0.115);
      this.rightHandMount.rotation.copy(AnimatedSoldierRig.SWORD_GRIP_EULER);
    } else if (mode === 'knife') {
      this.rightHandMount.position.set(-0.135, -0.02, -0.01);
      this.rightHandMount.rotation.copy(AnimatedSoldierRig.KNIFE_GRIP_EULER);
    } else if (mode === 'hold') {
      this.rightHandMount.position.set(-0.125, -0.02, 0.0);
      this.rightHandMount.rotation.copy(
        this.equippedItemId === 'prop_torch' ? AnimatedSoldierRig.TORCH_HOLD_EULER : AnimatedSoldierRig.HOLD_GRIP_EULER
      );
    } else if (mode === 'pistol') {
      const p = AnimatedSoldierRig.GUN_ITEM_POS[this.equippedItemId ?? ''] ?? [-0.135, -0.022, 0.008];
      this.rightHandMount.position.set(p[0], p[1], p[2]);
      const eKey = poseHint === 'gunplay_rapid' || poseHint === 'aim_run' ? 'pistol_rapid' : 'pistol_gp';
      this.rightHandMount.rotation.copy(AnimatedSoldierRig.GUN_EULERS[eKey]);
    } else {
      const p = AnimatedSoldierRig.GUN_ITEM_POS[this.equippedItemId ?? ''] ?? [-0.155, -0.035, -0.025];
      this.rightHandMount.position.set(p[0], p[1], p[2]);
      const e = AnimatedSoldierRig.GUN_EULERS[poseHint] ?? AnimatedSoldierRig.GUN_EULERS.gunplay_rapid;
      this.rightHandMount.rotation.copy(e);
    }
  }

  /** Exposes/sets rightHandMount & weapon scale for the interactive `/models.html` grip tuner. */
  setHandMountOverride(pos: THREE.Vector3 | null, rot: THREE.Euler | null, itemScale: number | null = null) {
    this.mountOverridePos = pos ? pos.clone() : null;
    this.mountOverrideRot = rot ? rot.clone() : null;
    this.mountOverrideScale = itemScale;
    if (this.equippedHandObj && itemScale !== null) {
      this.equippedHandObj.scale.setScalar(itemScale);
    }
  }

  getHandMountState() {
    return {
      pos: this.rightHandMount.position.clone(),
      rot: new THREE.Euler().setFromQuaternion(this.rightHandMount.quaternion),
      scale: this.equippedHandObj ? this.equippedHandObj.scale.x : 1
    };
  }

  /** Studio/Showcase helper: drives an arbitrary clip cleanly with optional time scrub (`0..1`) for visual inspection. */
  animateStudioPreview(
    delta: number,
    clipKey: string,
    opts: { grip: WeaponGripPose; paused?: boolean; scrubFrac?: number | null; timeScale?: number; flashlightOn?: boolean }
  ) {
    if (!this.loaded || !this.swordMixer) return;
    if (this.equippedLeftTorchObj) {
      this.equippedLeftTorchObj.visible = Boolean(opts.flashlightOn);
    }

    const scale = opts.timeScale ?? 1.0;
    const isSword = clipKey.startsWith('sword:');
    const isUnarmed = clipKey === 'unarmed:run';
    const isDeath = clipKey === 'gun:death';

    const updateClipProgress = (act: THREE.AnimationAction | undefined) => {
      if (!act) return;
      if (opts.scrubFrac !== undefined && opts.scrubFrac !== null) {
        const d = act.getClip().duration || 1;
        act.paused = false;
        act.time = Math.max(0, Math.min(d - 0.001, opts.scrubFrac * d));
        act.timeScale = 0;
      } else if (opts.paused) {
        act.timeScale = 0;
      } else {
        act.paused = false;
        act.timeScale = scale;
      }
    };

    if (isSword) {
      if (this.activeMixamoMode !== 'sword') this.resetFromMixamoMode();
      this.activeMixamoMode = 'sword';
      const cName = clipKey.slice(6);
      this.activeSwordAnim = this.playBankAnim(this.swordActions, this.activeSwordAnim, cName, 0.14);
      const act = this.swordActions[cName];
      if (act && act.loop === THREE.LoopOnce && act.time >= (act.getClip().duration || 1) - 0.02 && !opts.paused && opts.scrubFrac == null) {
        act.reset().play();
      }
      updateClipProgress(act);
      const seat =
        opts.grip === 'sword'
          ? cName === 'run'
            ? 'sword_run'
            : 'sword'
          : AnimatedSoldierRig.seatModeForGrip(opts.grip);
      this.applyHandMountSeat(seat);
      this.swordMixer.update(opts.paused || opts.scrubFrac != null ? 0 : delta);
      return;
    }

    if (isUnarmed || isDeath) {
      if (this.activeMixamoMode !== 'unarmed') this.resetFromMixamoMode();
      this.activeMixamoMode = 'unarmed';
      const cName = isDeath ? 'death' : 'unarmed_run';
      this.activeGunAnim = this.playBankAnim(this.gunActions, this.activeGunAnim, cName, 0.14);
      const act = this.gunActions[cName];
      if (act && isDeath && act.time >= (act.getClip().duration || 1) - 0.02 && !opts.paused && opts.scrubFrac == null) {
        act.reset().play();
      }
      updateClipProgress(act);
      this.applyHandMountSeat(AnimatedSoldierRig.seatModeForGrip(opts.grip));
      this.swordMixer.update(opts.paused || opts.scrubFrac != null ? 0 : delta);
      return;
    }

    // Firearm preview combinations (`gun:rifle_idle`, `gun:gunplay`, `gun:gunplay_rapid`, `gun:draw_gun`, `gun:aim_run`, `gun:run_carry`)
    if (this.activeMixamoMode !== 'gun') this.resetFromMixamoMode();
    this.activeMixamoMode = 'gun';
    const sub = clipKey.replace(/^gun:/, '');
    const lowerName = sub === 'aim_run' || sub === 'run_carry' ? 'run_lower' : 'idle_lower';
    const upperName =
      sub === 'gunplay'
        ? 'gunplay_upper'
        : sub === 'gunplay_rapid' || sub === 'aim_run'
          ? 'gunplay_rapid_upper'
          : sub === 'draw_gun'
            ? 'draw_gun_upper'
            : 'rifle_idle_upper';

    this.activeLowerAnim = this.playBankAnim(this.gunActions, this.activeLowerAnim, lowerName, 0.14);
    this.activeUpperAnim = this.playBankAnim(this.gunActions, this.activeUpperAnim, upperName, 0.14);
    const lAct = this.gunActions[lowerName];
    const uAct = this.gunActions[upperName];
    if (uAct && upperName === 'draw_gun_upper' && uAct.time >= (uAct.getClip().duration || 1) - 0.02 && !opts.paused && opts.scrubFrac == null) {
      uAct.reset().play();
    }
    updateClipProgress(lAct);
    updateClipProgress(uAct);
    this.applyHandMountSeat(AnimatedSoldierRig.seatModeForGrip(opts.grip), sub);
    this.swordMixer.update(opts.paused || opts.scrubFrac != null ? 0 : delta);
  }

  /** Returns barrel-tip world position for the right-hand weapon. */
  getRightHandWorldPos(barrelOffset = 0.45): THREE.Vector3 {
    const wp = new THREE.Vector3();
    this.rightHandMount.updateWorldMatrix(true, false);
    this.rightHandMount.getWorldPosition(wp);
    // Offset forward along barrel direction (local -Z of mount, transformed to world)
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.rightHandMount.getWorldQuaternion(new THREE.Quaternion()));
    wp.addScaledVector(fwd, barrelOffset);
    return wp;
  }

  attachRightHandItem(obj: THREE.Object3D | null, itemId: string | null = null) {
    if (this.equippedHandObj && this.equippedHandObj.parent === this.rightHandMount) {
      this.rightHandMount.remove(this.equippedHandObj);
    }
    this.equippedHandObj = obj;
    this.equippedItemId = obj ? itemId : null;
    if (obj) {
      this.rightHandMount.add(obj);
    }
  }

  /** Attaches the permanent torch model to the anatomical LEFT hand socket. */
  attachLeftHandTorch(obj: THREE.Object3D | null) {
    if (this.equippedLeftTorchObj && this.equippedLeftTorchObj.parent === this.leftHandMount) {
      this.leftHandMount.remove(this.equippedLeftTorchObj);
    }
    this.equippedLeftTorchObj = obj;
    if (obj) {
      this.leftHandMount.add(obj);
    }
  }

  /** Returns left-hand torch emitter position in world space. */
  getLeftHandWorldPos(tipOffset = 0.2): THREE.Vector3 {
    const wp = new THREE.Vector3();
    this.leftHandMount.updateWorldMatrix(true, false);
    this.leftHandMount.getWorldPosition(wp);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.leftHandMount.getWorldQuaternion(new THREE.Quaternion()));
    wp.addScaledVector(fwd, tipOffset);
    return wp;
  }

  animate(delta: number, state: SoldierAnimState) {
    if (!this.loaded) return;

    this.idlePhase += delta * 2.2;
    const armDrop = 1.36;

    const targetCrouch = state.isCrouching ? 1 : 0;
    this.crouchBlend += (targetCrouch - this.crouchBlend) * Math.min(delta * 11, 1);

    if (state.isGrounded || state.isOnStairs) {
      this.airTime = 0;
    } else {
      this.airTime += delta;
    }

    const trueJumpAir = !state.isGrounded && !state.isOnStairs && this.airTime > 0.14;
    const isMoving = state.speed > 0.3;
    const fwdSpeed = state.forwardSpeed ?? state.speed;
    const strafeSpeed = state.strafeSpeed ?? 0;
    const targetMove = isMoving ? Math.min(1, state.speed / 4.2) : 0;
    const targetSprint = isMoving && state.isSprinting && fwdSpeed > 1.0 && !state.isAiming ? 1 : 0;
    this.moveBlend += (targetMove - this.moveBlend) * Math.min(delta * 10, 1);
    this.sprintBlend += (targetSprint - this.sprintBlend) * Math.min(delta * 8, 1);

    const isFirearm = state.grip === 'smg' || state.grip === 'shotgun' || state.grip === 'rifle' || state.grip === 'pistol';
    const isUnarmedRun =
      (state.grip === 'none' || state.grip === 'food') &&
      isMoving &&
      state.isGrounded &&
      !state.isCrouching &&
      state.attackProgress <= 0 &&
      Boolean(this.gunActions.unarmed_run);

    // 1. Mixamo Sword state machine
    if (state.grip === 'sword' && this.swordMixer && Object.keys(this.swordActions).length > 0) {
      if (this.activeMixamoMode !== 'sword') this.resetFromMixamoMode();
      this.activeMixamoMode = 'sword';
      const newAttackTriggered =
        state.attackNonce !== undefined && state.attackNonce !== this.lastAttackNonce && state.attackProgress > 0;
      if (state.attackNonce !== undefined) this.lastAttackNonce = state.attackNonce;

      let clipName = 'idle';
      if (state.attackProgress > 0) {
        clipName = state.isJumpAttack ? 'jump_attack' : 'slash';
      } else if (trueJumpAir || !state.isGrounded) {
        clipName = 'jump';
      } else if (isMoving) {
        clipName = 'run';
      }

      this.activeSwordAnim = this.playBankAnim(
        this.swordActions,
        this.activeSwordAnim,
        clipName,
        clipName === 'jump_attack' || clipName === 'slash' ? 0.08 : 0.16,
        newAttackTriggered
      );
      if (clipName === 'run' && this.swordActions.run) {
        this.swordActions.run.timeScale = state.isSprinting ? 1.32 : 0.95;
      }
      this.applyHandMountSeat(clipName === 'run' ? 'sword_run' : 'sword');
      this.swordMixer.update(delta);
      return;
    }

    // 2. Mixamo Rifle / Gun Holding, Aiming, Firing & Drawing state machine (disjoint upper + lower tracks)
    if (isFirearm && !state.isReloading && !state.isCrouching && this.swordMixer && Object.keys(this.gunActions).length > 0) {
      if (this.activeMixamoMode !== 'gun') this.resetFromMixamoMode();
      this.activeMixamoMode = 'gun';

      const newDraw = state.drawNonce !== undefined && state.drawNonce !== this.lastDrawNonce && Boolean(state.isDrawing);
      if (state.drawNonce !== undefined) this.lastDrawNonce = state.drawNonce;

      const lowerClip = isMoving ? 'run_lower' : 'idle_lower';
      this.activeLowerAnim = this.playBankAnim(this.gunActions, this.activeLowerAnim, lowerClip, 0.16);
      if (lowerClip === 'run_lower' && this.gunActions.run_lower) {
        this.gunActions.run_lower.timeScale = Math.max(0.75, Math.min(1.45, state.speed / 4.8));
      }

      const shooting = Boolean(state.isFiring) || state.attackProgress > 0;
      let upperClip = 'rifle_idle_upper';
      if (shooting || state.isAiming) {
        upperClip = state.grip === 'smg' || state.grip === 'rifle' ? 'gunplay_rapid_upper' : 'gunplay_upper';
      } else if (state.isDrawing && (newDraw || this.activeUpperAnim === 'draw_gun_upper')) {
        upperClip = 'draw_gun_upper';
      }

      this.activeUpperAnim = this.playBankAnim(
        this.gunActions,
        this.activeUpperAnim,
        upperClip,
        upperClip === 'draw_gun_upper' ? 0.08 : 0.14,
        newDraw
      );
      if (upperClip === 'gunplay_rapid_upper' || upperClip === 'gunplay_upper') {
        const act = this.gunActions[upperClip];
        if (act) act.timeScale = !shooting && state.isAiming ? 0.05 : (upperClip === 'gunplay_upper' ? 1.35 : 1.0);
      }

      this.activeGunAnim = `${this.activeLowerAnim}+${this.activeUpperAnim}`;
      this.applyHandMountSeat(state.grip === 'pistol' ? 'pistol' : 'gun', upperClip.replace(/_upper$/, ''));
      this.swordMixer.update(delta);
      return;
    }

    // 3. Mixamo Unarmed Run Forward
    if (isUnarmedRun && this.swordMixer) {
      if (this.activeMixamoMode !== 'unarmed') this.resetFromMixamoMode();
      this.activeMixamoMode = 'unarmed';
      this.activeGunAnim = this.playBankAnim(this.gunActions, this.activeGunAnim, 'unarmed_run', 0.16);
      if (this.gunActions.unarmed_run) {
        this.gunActions.unarmed_run.timeScale = Math.max(0.75, Math.min(1.45, state.speed / 5.0));
      }
      this.swordMixer.update(delta);
      return;
    }

    if (this.activeMixamoMode !== 'none') {
      this.resetFromMixamoMode();
    }

    // 1. LOWER BODY (Anatomical Swing/Stance Gait + Hip/Shoulder Counter-Rotation)
    const idleSway = Math.sin(this.idlePhase * 0.8);
    const idleShift = Math.cos(this.idlePhase * 0.45);
    let leftHipRx = -0.04 + idleSway * 0.03;
    let rightHipRx = 0.04 - idleSway * 0.03;
    let leftKneeRx = 0.10 + Math.max(0, idleShift) * 0.07;
    let rightKneeRx = 0.10 + Math.max(0, -idleShift) * 0.07;
    let leftHipRz = 0.025;
    let rightHipRz = -0.025;
    let pelvisRy = 0;
    let pelvisRz = 0;
    let torsoRx = 0.02 + Math.sin(this.idlePhase) * 0.015;
    let torsoRy = Math.sin(this.idlePhase * 0.52) * 0.035;
    let bobY = Math.sin(this.idlePhase) * 0.006;

    if (trueJumpAir) {
      leftHipRx = -0.45;
      leftKneeRx = 0.72;
      rightHipRx = 0.24;
      rightKneeRx = 0.42;
      torsoRx = 0.12;
    } else if (this.moveBlend > 0.01) {
      const dirSign = fwdSpeed < -0.35 ? -1 : 1;
      const speedRatio = Math.min(1.2, state.speed / 4.8);
      const freq = state.isOnStairs ? 9.8 : 7.4 + 3.0 * this.sprintBlend * speedRatio;
      this.walkCycle += delta * freq * dirSign;

      const s = Math.sin(this.walkCycle);
      const c = Math.cos(this.walkCycle);
      const mb = this.moveBlend;
      const sb = this.sprintBlend;
      const strafeRatio = Math.max(-1, Math.min(1, strafeSpeed / 4.8));

      let mLeftHipRx = 0;
      let mRightHipRx = 0;
      let mLeftKneeRx = 0.12;
      let mRightKneeRx = 0.12;
      let mTorsoRx = 0.04;
      let mTorsoRy = 0;
      let mBobY = 0;

      if (state.isOnStairs && state.stairDirection < 0) {
        const stepSwing = 0.50;
        mLeftHipRx = -s * stepSwing - 0.10;
        mRightHipRx = s * stepSwing - 0.10;
        mLeftKneeRx = 0.34 + Math.max(0, c) * 0.52;
        mRightKneeRx = 0.34 + Math.max(0, -c) * 0.52;
        mBobY = Math.abs(c) * 0.03;
        mTorsoRx = 0.08;
        mTorsoRy = s * 0.06;
      } else if (state.isOnStairs && state.stairDirection > 0) {
        const stepSwing = 0.62;
        mLeftHipRx = -s * stepSwing - 0.18;
        mRightHipRx = s * stepSwing - 0.18;
        mLeftKneeRx = 0.22 + Math.max(0, c) * 0.85;
        mRightKneeRx = 0.22 + Math.max(0, -c) * 0.85;
        mBobY = Math.abs(c) * 0.035;
        mTorsoRx = 0.16;
        mTorsoRy = s * 0.06;
      } else {
        // Smooth dual-phase athletic gait: swing recovery curl when cos(θ) > 0, soft stance cushion
        // when landing, and gentle heel lift on trailing push-off (no rigid leg lock or sudden snap).
        const isBack = dirSign < 0;
        const swing = isBack ? 0.34 : 0.42 + 0.24 * sb;
        const fwdBias = isBack ? 0.04 : -0.08 * sb;
        mLeftHipRx = -s * swing + fwdBias;
        mRightHipRx = s * swing + fwdBias;

        const swingKnee = isBack ? 0.36 : 0.44 + 0.42 * sb;
        const strikeFlex = isBack ? 0.14 : 0.16 + 0.14 * sb;
        const rearCurl = isBack ? 0 : 0.14 + 0.22 * sb;
        mLeftKneeRx = strikeFlex + Math.max(0, c) * swingKnee + Math.max(0, -s) * rearCurl;
        mRightKneeRx = strikeFlex + Math.max(0, -c) * swingKnee + Math.max(0, s) * rearCurl;

        mBobY = Math.abs(s) * (0.018 + 0.022 * sb) - 0.016 * sb;
        mTorsoRx = isBack ? -0.04 : 0.05 + 0.12 * sb;
        pelvisRy = s * (0.045 + 0.035 * sb) * mb;
        mTorsoRy = -s * (0.065 + 0.065 * sb);
        pelvisRz = (-strafeRatio * 0.04 + c * 0.02) * mb;
        leftHipRz = 0.025 + Math.abs(strafeRatio) * (0.05 + 0.07 * Math.max(0, s)) * mb;
        rightHipRz = -0.025 - Math.abs(strafeRatio) * (0.05 + 0.07 * Math.max(0, -s)) * mb;
      }

      leftHipRx = leftHipRx * (1 - mb) + mLeftHipRx * mb;
      rightHipRx = rightHipRx * (1 - mb) + mRightHipRx * mb;
      leftKneeRx = leftKneeRx * (1 - mb) + mLeftKneeRx * mb;
      rightKneeRx = rightKneeRx * (1 - mb) + mRightKneeRx * mb;
      torsoRx = torsoRx * (1 - mb) + mTorsoRx * mb;
      torsoRy = torsoRy * (1 - mb) + mTorsoRy * mb;
      bobY = bobY * (1 - mb) + mBobY * mb;
    }

    if (this.crouchBlend > 0.001) {
      const cb = this.crouchBlend;
      const crouchHipL = -0.94 - (isMoving ? Math.sin(this.walkCycle) * 0.22 * this.moveBlend : 0);
      const crouchHipR = -1.06 + (isMoving ? Math.sin(this.walkCycle) * 0.22 * this.moveBlend : 0);
      const crouchKneeL = 1.56 + (isMoving ? Math.max(0, Math.cos(this.walkCycle)) * 0.28 * this.moveBlend : 0);
      const crouchKneeR = 1.70 + (isMoving ? Math.max(0, -Math.cos(this.walkCycle)) * 0.28 * this.moveBlend : 0);

      leftHipRx = leftHipRx * (1 - cb) + crouchHipL * cb;
      rightHipRx = rightHipRx * (1 - cb) + crouchHipR * cb;
      leftKneeRx = leftKneeRx * (1 - cb) + crouchKneeL * cb;
      rightKneeRx = rightKneeRx * (1 - cb) + crouchKneeR * cb;
      leftHipRz = leftHipRz * (1 - cb) + 0.07 * cb;
      rightHipRz = rightHipRz * (1 - cb) - 0.07 * cb;
      torsoRx = torsoRx * (1 - cb) + 0.26 * cb;
    }

    this.leftHip.rotation.set(leftHipRx, 0, leftHipRz);
    this.rightHip.rotation.set(rightHipRx, 0, rightHipRz);
    this.leftKnee.rotation.set(leftKneeRx, 0, 0);
    this.rightKnee.rotation.set(rightKneeRx, 0, 0);

    const thighLen = 0.43;
    const shinLen = 0.45;
    const leftY = thighLen * Math.cos(Math.min(1.4, Math.abs(leftHipRx))) +
      shinLen * Math.cos(Math.min(1.4, Math.abs(leftHipRx + leftKneeRx)));
    const rightY = thighLen * Math.cos(Math.min(1.4, Math.abs(rightHipRx))) +
      shinLen * Math.cos(Math.min(1.4, Math.abs(rightHipRx + rightKneeRx)));
    // Weight pelvis height toward the stance leg so swing-phase knee fold does not drop the torso
    const stanceWeightedY = Math.max(leftY, rightY) * 0.72 + Math.min(leftY, rightY) * 0.28;
    this.rootPelvis.position.y = Math.max(0.50, stanceWeightedY) + bobY;
    this.rootPelvis.rotation.set(0, pelvisRy, pelvisRz);

    const isGunGrip = state.grip === 'smg' || state.grip === 'shotgun' || state.grip === 'rifle' || state.grip === 'pistol';
    if (isGunGrip) {
      const clampedPitch = Math.max(-0.45, Math.min(0.45, state.pitch));
      torsoRx += -clampedPitch * (0.24 * (1 - this.sprintBlend * 0.6));
    }
    this.torsoBone.rotation.set(torsoRx, torsoRy, 0);
    this.headBone.rotation.x = -state.pitch * 0.45 - this.crouchBlend * 0.18;
    this.headBone.rotation.y = isMoving ? -torsoRy * 0.4 : Math.sin(this.idlePhase * 0.42) * 0.07;

    // 2. UPPER BODY:
    // Anatomical RIGHT arm (-X): rz = +armDrop (down), rx < 0 (forward), ry > 0 (inward), elbow y > 0 (bend forward)
    // Anatomical LEFT arm (+X): rz = -armDrop (down), rx < 0 (forward), ry < 0 (inward), elbow y < 0 (bend forward)
    const sWalk = isMoving ? Math.sin(this.walkCycle) : 0;
    const breath = Math.sin(this.idlePhase);
    const atk = state.attackProgress;

    let lShX = -0.08;
    let lShY = 0;
    let lShZ = -armDrop;
    let lElY = -0.36;

    let rShX = -0.10;
    let rShY = 0;
    let rShZ = armDrop;
    let rElY = 0.36;

    const aimLift = state.isAiming ? -0.20 : 0;
    const gunArmPitch = isGunGrip ? -state.pitch * 0.48 : 0;

    switch (state.grip) {
      case 'smg': {
        rShX = -0.58 + aimLift + gunArmPitch + sWalk * 0.04;
        rShY = 0.14;
        rShZ = armDrop - 0.16;
        rElY = 1.24;
        lShX = -0.72 + aimLift + gunArmPitch * 0.8 - sWalk * 0.04;
        lShY = -0.46;
        lShZ = -armDrop + 0.18;
        lElY = -1.32;
        if (atk > 0) {
          const kick = Math.sin(atk * Math.PI) * 0.18;
          rShX -= kick;
          lShX -= kick * 0.7;
        }
        break;
      }
      case 'shotgun': {
        rShX = -0.62 + aimLift + gunArmPitch + sWalk * 0.03;
        rShY = 0.12;
        rShZ = armDrop - 0.24;
        rElY = 1.16;
        lShX = -0.84 + aimLift + gunArmPitch * 0.8;
        lShY = -0.42;
        lShZ = -armDrop + 0.22;
        lElY = -0.94;
        if (atk > 0) {
          const recoil = Math.sin(Math.min(1, atk * 2.2) * Math.PI) * 0.34;
          rShX -= recoil;
          lShX -= recoil * 0.8 + (atk > 0.35 ? Math.sin((atk - 0.35) * Math.PI * 1.5) * 0.28 : 0);
        }
        break;
      }
      case 'rifle': {
        rShX = -0.72 + aimLift + gunArmPitch + sWalk * 0.03;
        rShY = 0.14;
        rShZ = armDrop - 0.20;
        rElY = 1.32;
        lShX = -0.90 + aimLift + gunArmPitch * 0.8;
        lShY = -0.38;
        lShZ = -armDrop + 0.22;
        lElY = -0.78;
        if (atk > 0) {
          const kick = Math.sin(atk * Math.PI) * 0.22;
          rShX -= kick;
          lShX -= kick * 0.75;
        }
        break;
      }
      case 'pistol': {
        rShX = -1.16 + aimLift * 0.7 + gunArmPitch;
        rShY = 0.18;
        rShZ = armDrop - 0.08;
        rElY = 0.44;
        lShX = -1.14 + aimLift * 0.7 + gunArmPitch * 0.8;
        lShY = -0.24;
        lShZ = -armDrop + 0.08;
        lElY = -0.50;
        if (atk > 0) {
          const kick = Math.sin(atk * Math.PI) * 0.28;
          rShX -= kick;
          lShX -= kick * 0.85;
        }
        break;
      }
      case 'knife': {
        rShX = -0.44 + sWalk * 0.22;
        rShY = -0.06;
        rShZ = armDrop - 0.20;
        rElY = 1.42;
        lShX = -0.42 - sWalk * 0.30;
        lShY = -0.16;
        lShZ = -armDrop + 0.12;
        lElY = -0.96;
        if (atk > 0) {
          const swingWave = Math.sin(atk * Math.PI);
          rShX = -1.35 + swingWave * 0.95;
          rShY = 0.45 - atk * 1.1;
          rElY = 1.05 - swingWave * 0.5;
          torsoRy -= (0.5 - atk) * 0.32;
        }
        break;
      }
      case 'sword': {
        // Heroic one-handed sword guard stance angled clearly outward to the right so silhouette shines in TPV
        rShX = -0.42 + sWalk * 0.14 - breath * 0.04;
        rShY = -0.16 + sWalk * 0.05;
        rShZ = armDrop - 0.10;
        rElY = 0.56 - sWalk * 0.08;
        lShX = state.flashlightOn ? -1.16 + sWalk * 0.08 : -0.34 - sWalk * 0.24;
        lShY = state.flashlightOn ? -0.04 : -0.18;
        lShZ = -armDrop + 0.14;
        lElY = state.flashlightOn ? -0.32 : -0.92;

        if (this.sprintBlend > 0.02 && atk <= 0) {
          const sb = this.sprintBlend;
          rShX = rShX * (1 - sb) + (-0.22 + sWalk * 0.12) * sb;
          rShY = rShY * (1 - sb) + (-0.26) * sb;
          rElY = rElY * (1 - sb) + 0.44 * sb;
        }

        if (atk > 0) {
          const reverse = this.swordSlashParity % 2 === 1;
          const ease = (x: number) => x * x * (3 - 2 * x);
          if (atk < 0.22) {
            const u = ease(atk / 0.22);
            torsoRy += (reverse ? 0.24 : -0.28) * u;
            rShX = -0.42 + (reverse ? -0.38 : -1.02) * u;
            rShY = -0.16 + (reverse ? -0.52 : 0.62) * u;
            rElY = 0.56 - 0.28 * u;
          } else if (atk < 0.62) {
            const s = ease((atk - 0.22) / 0.40);
            if (reverse) {
              torsoRy += 0.24 - 0.58 * s;
              rShX = -0.80 - 0.65 * s;
              rShY = -0.68 + 1.18 * s;
              rElY = 0.28 + 0.36 * s;
            } else {
              torsoRy += -0.28 + 0.68 * s;
              rShX = -1.44 + 1.48 * s;
              rShY = 0.46 - 1.24 * s;
              rElY = 0.28 - 0.14 * s;
            }
          } else {
            const r = ease((atk - 0.62) / 0.38);
            const endTorso = reverse ? -0.34 : 0.40;
            const endRShX = reverse ? -1.45 : 0.04;
            const endRShY = reverse ? 0.50 : -0.78;
            const endRElY = reverse ? 0.64 : 0.14;
            torsoRy += endTorso * (1 - r);
            rShX = endRShX * (1 - r) + -0.42 * r;
            rShY = endRShY * (1 - r) + -0.16 * r;
            rElY = endRElY * (1 - r) + 0.56 * r;
          }
          if (!state.flashlightOn) {
            const bal = Math.sin(atk * Math.PI);
            lShX = -0.34 + bal * 0.28;
            lElY = -0.92 + bal * 0.36;
          }
        }
        break;
      }
      case 'grenade': {
        rShX = -0.78;
        rShY = 0.08;
        rShZ = armDrop - 0.32;
        rElY = 1.78;
        lShX = -0.52 - sWalk * 0.25;
        lShY = -0.22;
        lShZ = -armDrop + 0.12;
        lElY = -1.05;
        if (atk > 0) {
          if (atk < 0.35) {
            rShX = -0.78 + (atk / 0.35) * 1.15;
            rElY = 1.85;
          } else {
            const rel = (atk - 0.35) / 0.65;
            rShX = 0.37 - rel * 2.15;
            rElY = 1.85 - rel * 1.35;
          }
        }
        break;
      }
      case 'food': {
        rShX = -0.46 + (isMoving ? sWalk * 0.24 : breath * 0.05);
        rElY = 1.05;
        lShX = isMoving ? -0.10 - sWalk * 0.56 : -0.10 + breath * 0.06;
        lElY = isMoving ? -0.55 + sWalk * 0.25 : -0.42 - Math.sin(this.idlePhase * 1.1) * 0.08;
        if (atk > 0) {
          const bite = Math.abs(Math.sin(atk * Math.PI * 2));
          rShX = -0.65 - bite * 0.72;
          rShY = -0.26;
          rElY = 1.45 + bite * 0.65;
        }
        break;
      }
      case 'none':
      default: {
        // Natural arm counter-swing: right arm swings forward (-rx) when left leg swings forward (sWalk > 0)!
        const armSwing = (0.48 + 0.42 * this.sprintBlend) * this.moveBlend;
        const swingWave = sWalk * armSwing;
        // Left arm holds & aims the torch when flashlightOn is active!
        lShX = state.flashlightOn
          ? -1.22 + (isMoving ? sWalk * 0.08 : breath * 0.03)
          : -0.10 + breath * 0.05 * (1 - this.moveBlend) + swingWave;
        lElY = state.flashlightOn
          ? -0.28
          : -0.36 - 0.48 * this.sprintBlend - Math.max(0, -swingWave) * 0.52;
        rShX = -0.10 - breath * 0.05 * (1 - this.moveBlend) - swingWave;
        rElY = 0.36 + 0.48 * this.sprintBlend + Math.max(0, swingWave) * 0.52;
        lShZ = -armDrop + (0.04 * this.moveBlend + Math.sin(this.idlePhase * 0.6) * 0.025 * (1 - this.moveBlend));
        rShZ = armDrop - (0.04 * this.moveBlend + Math.cos(this.idlePhase * 0.6) * 0.025 * (1 - this.moveBlend));
        break;
      }
    }

    // Subtle athletic low-ready sprint tilt for long guns (smoothly blended without sudden sideways snap)
    if (
      this.sprintBlend > 0.02 &&
      !state.isAiming &&
      atk <= 0 &&
      !state.isReloading &&
      (state.grip === 'smg' || state.grip === 'shotgun' || state.grip === 'rifle')
    ) {
      const sb = this.sprintBlend;
      const pump = sWalk * 0.12;
      rShX = rShX * (1 - sb) + (-0.48 + pump) * sb;
      rShY = rShY * (1 - sb) + 0.26 * sb;
      rElY = rElY * (1 - sb) + 1.32 * sb;
      lShX = lShX * (1 - sb) + (-0.68 - pump) * sb;
      lShY = lShY * (1 - sb) + (-0.48) * sb;
      lElY = lElY * (1 - sb) + (-1.28) * sb;
    }

    if (state.isReloading && state.grip !== 'none' && state.grip !== 'knife' && state.grip !== 'food' && state.grip !== 'grenade') {
      const p = state.reloadProgress ?? 0.5;
      if (p < 0.35) {
        // Stage 1: Tilt weapon & drop spent magazine
        const t = p / 0.35;
        rShX += 0.22 * t;
        rShY = 0.25 * t;
        rElY = 1.48;
        lShX = -0.35 - 0.15 * t;
        lShY = -0.35;
        lElY = -0.95;
      } else if (p < 0.75) {
        // Stage 2: Bring fresh magazine from pouch up into receiver
        const t = (p - 0.35) / 0.4;
        const thrust = Math.sin(t * Math.PI);
        rShX += 0.22;
        rShY = 0.25;
        rElY = 1.52;
        lShX = -0.50 - 0.42 * thrust;
        lShY = -0.55;
        lElY = -1.35 - 0.45 * thrust;
      } else {
        // Stage 3: Rack charging handle & return to ready
        const t = (p - 0.75) / 0.25;
        const rack = Math.sin(t * Math.PI);
        rShX += 0.22 * (1 - t);
        rShY = 0.25 * (1 - t);
        rElY = 1.48 - 0.2 * t;
        lShX = -0.78 + 0.25 * rack;
        lShY = -0.46;
        lElY = -1.55 + 0.25 * rack;
      }
    }

    if (this.equippedLeftTorchObj) {
      this.equippedLeftTorchObj.visible = state.flashlightOn;
    }
    if (state.flashlightOn) {
      lShX -= state.pitch * 0.45;
      if (state.grip === 'none') rShX -= 0;
    }

    this.leftShoulder.rotation.set(lShX, lShY, lShZ);
    this.leftElbow.rotation.set(0, lElY, 0);
    this.rightShoulder.rotation.set(rShX, rShY, rShZ);
    this.rightElbow.rotation.set(0, rElY, 0);

    // 3. DYNAMIC GUN AIMING: Align weapon barrel to point toward crosshair target with smooth sprint slerp
    const isGun = state.grip === 'smg' || state.grip === 'shotgun' || state.grip === 'rifle' || state.grip === 'pistol';
    const readyQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(
        Math.PI / 2 + 0.22 * this.sprintBlend,
        Math.PI / 2 + 0.16 * this.sprintBlend,
        0
      )
    );
    if (state.grip === 'sword') {
      this.applyHandMountSeat('sword');
    } else if (isGun && state.aimTarget && !state.isReloading) {
      // Ensure right elbow world matrix is computed with latest bone rotations
      this.rightElbow.updateWorldMatrix(true, false);

      const handWorldPos = new THREE.Vector3();
      this.rightHandMount.getWorldPosition(handWorldPos);

      const aimDir = state.aimTarget.clone().sub(handWorldPos).normalize();
      if (aimDir.lengthSq() > 0.001) {
        // Construct desired world orientation where local -Z points directly along aimDir
        const targetPt = handWorldPos.clone().add(aimDir);
        const lookMat = new THREE.Matrix4().lookAt(handWorldPos, targetPt, new THREE.Vector3(0, 1, 0));
        const desiredWorldQuat = new THREE.Quaternion().setFromRotationMatrix(lookMat);

        // Convert desired world quaternion to rightHandMount local space (relative to rightElbow)
        const elbowWorldQuat = new THREE.Quaternion();
        this.rightElbow.getWorldQuaternion(elbowWorldQuat);
        const localQuat = elbowWorldQuat.clone().invert().multiply(desiredWorldQuat);

        const sprintCant = state.isAiming || atk > 0 || state.grip === 'pistol' ? 0 : this.sprintBlend * 0.65;
        this.rightHandMount.quaternion.copy(localQuat).slerp(readyQuat, sprintCant);
        this.rightHandMount.updateWorldMatrix(true, false);
      }
    } else {
      // Default resting / reload holding pose
      this.rightHandMount.quaternion.copy(readyQuat);
    }
  }
}
