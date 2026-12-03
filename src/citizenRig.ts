import * as THREE from 'three';

export interface ZombieMixamoClipJson {
  name: string;
  duration: number;
  times: number[];
  hipsBoneName?: string;
  hipsRestPos?: number[];
  hipsPos?: number[];
  pelvisPos?: number[];
  tracks: Record<string, number[]>;
}

/**
 * Fetches a compact JSON clip bank (Protector or Citizen) and converts it into
 * native `THREE.AnimationClip` instances targeting the mesh's skeleton bone names.
 */
export async function loadZombieMixamoClips(url: string): Promise<THREE.AnimationClip[]> {
  try {
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = (await res.json()) as { clips: ZombieMixamoClipJson[] };
    const clips: THREE.AnimationClip[] = [];

    for (const c of data.clips) {
      const tracks: THREE.KeyframeTrack[] = [];
      const posBone = THREE.PropertyBinding.sanitizeNodeName(c.hipsBoneName ?? 'pelvis');
      const posArr = c.hipsPos ?? c.pelvisPos;
      if (posArr && posArr.length === c.times.length * 3) {
        tracks.push(new THREE.VectorKeyframeTrack(`${posBone}.position`, c.times, posArr));
      }
      for (const [boneName, values] of Object.entries(c.tracks)) {
        if (values && values.length === c.times.length * 4) {
          const cleanName = THREE.PropertyBinding.sanitizeNodeName(boneName);
          tracks.push(new THREE.QuaternionKeyframeTrack(`${cleanName}.quaternion`, c.times, values));
        }
      }
      if (tracks.length > 0) {
        clips.push(new THREE.AnimationClip(c.name, c.duration, tracks));
      }
    }
    return clips;
  } catch (err) {
    console.warn(`Failed to load zombie clips (${url}):`, err);
    return [];
  }
}

const CITIZEN_BONE_NAMES = [
  'pelvis',      // 0
  'torso',       // 1
  'head',        // 2
  'leftShoulder',// 3
  'leftElbow',   // 4
  'leftHand',    // 5
  'rightShoulder',// 6
  'rightElbow',  // 7
  'rightHand',   // 8
  'leftHip',     // 9
  'leftKnee',    // 10
  'leftFoot',    // 11
  'rightHip',    // 12
  'rightKnee',   // 13
  'rightFoot'    // 14
] as const;

const BONE_INDEX = Object.fromEntries(CITIZEN_BONE_NAMES.map((n, i) => [n, i])) as Record<(typeof CITIZEN_BONE_NAMES)[number], number>;

function smoothstep(x: number, e0: number, e1: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0 || 1e-6)));
  return t * t * (3 - 2 * t);
}

function avgPts(pts: THREE.Vector3[]): THREE.Vector3 {
  const s = new THREE.Vector3();
  for (const p of pts) s.add(p);
  return pts.length ? s.divideScalar(pts.length) : s;
}

function rotateAround(p: THREE.Vector3, pivot: THREE.Vector3, quat: THREE.Quaternion, w = 1): THREE.Vector3 {
  if (w <= 1e-5) return p.clone();
  const v = p.clone().sub(pivot).applyQuaternion(quat).add(pivot);
  return w >= 1 - 1e-5 ? v : p.clone().lerp(v, w);
}

function labelConnectedComponents(verts: THREE.Vector3[], indices: Uint16Array | Uint32Array | number[]): number[][] {
  const n = verts.length;
  const parent = Int32Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const unite = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const buckets = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    const p = verts[i];
    const k = `${Math.round(p.x * 200)}_${Math.round(p.y * 200)}_${Math.round(p.z * 200)}`;
    const existing = buckets.get(k);
    if (existing !== undefined) unite(i, existing);
    else buckets.set(k, i);
  }
  for (let t = 0; t < indices.length; t += 3) {
    unite(indices[t], indices[t + 1]);
    unite(indices[t], indices[t + 2]);
  }
  const comps = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let arr = comps.get(r);
    if (!arr) {
      arr = [];
      comps.set(r, arr);
    }
    arr.push(i);
  }
  return [...comps.values()];
}

interface RawPart {
  name: string;
  kind: 'tors' | 'head' | 'hands' | 'pants' | 'boots';
  material: THREE.Material | THREE.Material[];
  geometry: THREE.BufferGeometry;
  verts: THREE.Vector3[];
  idx: number[];
}

/**
 * Unposes the static leaning `zombie.glb` geometry into a neutral upright 1.75m T-Pose
 * and binds all 5 submeshes as GPU `SkinnedMesh`es to a clean 15-bone Mixamo skeleton.
 */
export function rigCitizenPrototype(rawObj: THREE.Object3D): THREE.Object3D {
  rawObj.updateMatrixWorld(true);

  const parts: RawPart[] = [];
  rawObj.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.geometry) return;
    const pos = child.geometry.attributes.position as THREE.BufferAttribute;
    if (!pos) return;
    const idxAttr = child.geometry.getIndex();
    const idx = idxAttr
      ? Array.from(idxAttr.array as ArrayLike<number>)
      : Array.from({ length: pos.count }, (_, i) => i);

    const verts: THREE.Vector3[] = [];
    for (let i = 0; i < pos.count; i++) {
      verts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld));
    }

    const name = child.name || '';
    const kind: RawPart['kind'] = name.includes('Torso')
      ? 'tors'
      : name.includes('Head')
        ? 'head'
        : name.includes('Hands')
          ? 'hands'
          : name.includes('pants')
            ? 'pants'
            : 'boots';
    parts.push({ name, kind, material: child.material, geometry: child.geometry.clone(), verts, idx });
  });

  const torsPart = parts.find((p) => p.kind === 'tors');
  const headPart = parts.find((p) => p.kind === 'head');
  const handsPart = parts.find((p) => p.kind === 'hands');
  const pantsPart = parts.find((p) => p.kind === 'pants');
  const bootsPart = parts.find((p) => p.kind === 'boots');

  if (!torsPart || !headPart || !handsPart || !pantsPart || !bootsPart) {
    return rawObj;
  }

  // Label separate forearm cuff shells & disconnected hand/boot shells
  const torsCuffSide: ('L' | 'R' | 'none')[] = new Array(torsPart.verts.length).fill('none');
  for (const comp of labelConnectedComponents(torsPart.verts, torsPart.idx)) {
    if (comp.length > 200) continue;
    const a = avgPts(comp.map((i) => torsPart.verts[i]));
    const side: 'L' | 'R' = a.x >= 0.13 ? 'L' : 'R';
    comp.forEach((i) => (torsCuffSide[i] = side));
  }

  const handSide: ('L' | 'R')[] = new Array(handsPart.verts.length).fill('R');
  for (const comp of labelConnectedComponents(handsPart.verts, handsPart.idx)) {
    const a = avgPts(comp.map((i) => handsPart.verts[i]));
    const side: 'L' | 'R' = a.x >= 0.13 ? 'L' : 'R';
    comp.forEach((i) => (handSide[i] = side));
  }

  const bootSide: ('L' | 'R')[] = new Array(bootsPart.verts.length).fill('R');
  for (const comp of labelConnectedComponents(bootsPart.verts, bootsPart.idx)) {
    const a = avgPts(comp.map((i) => bootsPart.verts[i]));
    const side: 'L' | 'R' = a.z >= 0.15 ? 'L' : 'R';
    comp.forEach((i) => (bootSide[i] = side));
  }

  const torsWArmL = torsPart.verts.map((p, i) => {
    if (torsCuffSide[i] === 'L') return 1.0;
    if (torsCuffSide[i] === 'R' || p.x < 0.18 || p.y < 1.15) return 0;
    return smoothstep(p.z, 0.20, 0.34) * smoothstep(p.x, 0.20, 0.27) * smoothstep(p.y, 1.18, 1.25);
  });
  const torsWArmR = torsPart.verts.map((p, i) => {
    if (torsCuffSide[i] === 'R') return 1.0;
    if (torsCuffSide[i] === 'L' || p.x > 0.07 || p.y < 1.15) return 0;
    return smoothstep(p.z, 0.18, 0.32) * smoothstep(0.06 - p.x, -0.02, 0.07) * smoothstep(p.y, 1.18, 1.25);
  });

  // 1. Straighten spine & head upright
  const pivotSpine = new THREE.Vector3(0.128, 0.94, 0.060);
  const qSpine = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.30);
  for (let i = 0; i < torsPart.verts.length; i++) {
    const p = torsPart.verts[i];
    const wSpine = Math.max(smoothstep(p.y, 0.915, 1.05), torsWArmL[i], torsWArmR[i]);
    torsPart.verts[i] = rotateAround(p, pivotSpine, qSpine, wSpine);
  }
  for (let i = 0; i < handsPart.verts.length; i++) {
    handsPart.verts[i] = rotateAround(handsPart.verts[i], pivotSpine, qSpine, 1.0);
  }
  const pivotNeck = new THREE.Vector3(0.128, 1.37, 0.060);
  const qHead = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.16);
  for (let i = 0; i < headPart.verts.length; i++) {
    const p = rotateAround(headPart.verts[i], pivotSpine, qSpine, 1.0);
    const wNeck = smoothstep(p.y, 1.32, 1.43);
    const rot = rotateAround(p, pivotNeck, qHead, wNeck);
    rot.z += -0.045 * wNeck;
    headPart.verts[i] = rot;
  }

  // 2. Extend both arms horizontally along +/-X T-Pose
  const buildArmChain = (side: 'L' | 'R') => {
    const targetSign = side === 'L' ? 1 : -1;
    const wArr = side === 'L' ? torsWArmL : torsWArmR;
    const sleevePts: THREE.Vector3[] = [];
    for (let i = 0; i < torsPart.verts.length; i++) {
      if (torsCuffSide[i] === 'none' && wArr[i] > 0.65) sleevePts.push(torsPart.verts[i]);
    }
    const hPts = handsPart.verts.filter((_, i) => handSide[i] === side);
    const shPivot = side === 'L' ? new THREE.Vector3(0.245, 1.365, 0.075) : new THREE.Vector3(0.010, 1.365, 0.075);
    sleevePts.sort((a, b) => a.z - b.z);
    const elbowAvg = avgPts(sleevePts.slice(Math.floor(sleevePts.length * 0.60), Math.floor(sleevePts.length * 0.90)));
    const handCenter = avgPts(hPts);

    const d1 = elbowAvg.clone().sub(shPivot);
    const wantYaw = targetSign > 0 ? 0 : Math.PI;
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(d1.z, d1.x) - wantYaw);
    const d1Yaw = d1.clone().applyQuaternion(qYaw);
    let dPitch = wantYaw - Math.atan2(d1Yaw.y, d1Yaw.x);
    while (dPitch > Math.PI) dPitch -= Math.PI * 2;
    while (dPitch < -Math.PI) dPitch += Math.PI * 2;
    const qSh = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), dPitch).multiply(qYaw);

    const elAfter = rotateAround(elbowAvg, shPivot, qSh, 1);
    const hcAfter = rotateAround(handCenter, shPivot, qSh, 1);
    const qEl = new THREE.Quaternion().setFromUnitVectors(hcAfter.sub(elAfter).normalize(), new THREE.Vector3(targetSign, 0, 0));
    return { shPivot, qSh, elAfter, qEl, targetSign };
  };

  const armL = buildArmChain('L');
  const armR = buildArmChain('R');
  const deformArm = (p: THREE.Vector3, wSh: number, rigidForearm: boolean, a: ReturnType<typeof buildArmChain>) => {
    if (wSh <= 1e-5 && !rigidForearm) return p;
    const wS = rigidForearm ? 1.0 : wSh;
    let q = rotateAround(p, a.shPivot, a.qSh, wS);
    const along = (q.x - a.elAfter.x) * a.targetSign;
    const wE = rigidForearm ? 1.0 : wS * smoothstep(along, -0.05, 0.04);
    q = rotateAround(q, a.elAfter, a.qEl, wE);
    return q;
  };

  for (let i = 0; i < torsPart.verts.length; i++) {
    const cs = torsCuffSide[i];
    if (cs === 'L') torsPart.verts[i] = deformArm(torsPart.verts[i], 1.0, true, armL);
    else if (cs === 'R') torsPart.verts[i] = deformArm(torsPart.verts[i], 1.0, true, armR);
    else if (torsWArmL[i] >= torsWArmR[i] && torsWArmL[i] > 1e-4) torsPart.verts[i] = deformArm(torsPart.verts[i], torsWArmL[i], false, armL);
    else if (torsWArmR[i] > 1e-4) torsPart.verts[i] = deformArm(torsPart.verts[i], torsWArmR[i], false, armR);
  }
  for (let i = 0; i < handsPart.verts.length; i++) {
    handsPart.verts[i] = deformArm(handsPart.verts[i], 1.0, true, handSide[i] === 'L' ? armL : armR);
  }

  // 3. Straighten legs vertically and flatten both boots onto ground plane
  const pantsSide: ('L' | 'R')[] = pantsPart.verts.map((p) => ((p.x - 0.135) + (p.z - 0.06) * 0.75 >= 0 ? 'L' : 'R'));
  const buildLeg = (side: 'L' | 'R') => {
    const down = new THREE.Vector3(0, -1, 0);
    const hip = avgPts(pantsPart.verts.filter((p, i) => pantsSide[i] === side && p.y >= 0.80 && p.y <= 0.93));
    hip.y = 0.88;
    const knee = avgPts(pantsPart.verts.filter((p, i) => pantsSide[i] === side && p.y >= 0.43 && p.y <= 0.56));
    knee.y = 0.49;
    const ankle = avgPts(pantsPart.verts.filter((p, i) => pantsSide[i] === side && p.y >= 0.14 && p.y <= 0.25));
    ankle.y = 0.18;
    const bPts = bootsPart.verts.filter((_, i) => bootSide[i] === side).sort((a, b) => a.z - b.z);
    const heel = avgPts(bPts.slice(0, Math.floor(bPts.length * 0.35)));
    const toe = avgPts(bPts.slice(Math.floor(bPts.length * 0.65)));

    const qThigh = new THREE.Quaternion().setFromUnitVectors(knee.clone().sub(hip).normalize(), down);
    const kneeNew = rotateAround(knee, hip, qThigh, 1);
    const ankMid = rotateAround(ankle, hip, qThigh, 1);
    const qShin = new THREE.Quaternion().setFromUnitVectors(ankMid.clone().sub(kneeNew).normalize(), down);
    const ankNew = rotateAround(ankMid, kneeNew, qShin, 1);
    const xf = (pt: THREE.Vector3) => rotateAround(rotateAround(pt, hip, qThigh, 1), kneeNew, qShin, 1);

    const bootFwd = xf(toe).sub(xf(heel));
    bootFwd.y = 0;
    const tgtYaw = new THREE.Quaternion().setFromUnitVectors(
      bootFwd.lengthSq() > 1e-4 ? bootFwd.normalize() : new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(side === 'L' ? 0.03 : -0.03, 0, 1).normalize()
    );

    const bYawed = bPts.map((pt) => rotateAround(xf(pt), ankNew, tgtYaw, 1));
    const zVals = bYawed.map((p) => p.z);
    const zMid = 0.5 * (Math.min(...zVals) + Math.max(...zVals));
    const sampleSole = (arr: THREE.Vector3[]) =>
      avgPts([...arr].sort((a, b) => a.y - b.y).slice(0, Math.max(4, Math.floor(arr.length * 0.25))));
    const backPt = sampleSole(bYawed.filter((p) => p.z <= zMid - 0.02));
    const frontPt = sampleSole(bYawed.filter((p) => p.z >= zMid + 0.02));
    const solePitch = Math.atan2(frontPt.y - backPt.y, Math.max(0.05, frontPt.z - backPt.z));
    const qBoot = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), solePitch).multiply(tgtYaw);

    const bFinal = bPts.map((pt) => rotateAround(xf(pt), ankNew, qBoot, 1));
    const yShift = 0.0 - Math.min(...bFinal.map((p) => p.y));
    const zShift = 0.060 - ankNew.z;
    const xShift = (side === 'L' ? 0.232 : 0.028) - ankNew.x;
    return { hip, qThigh, kneeNew, qShin, ankNew, qBoot, zShift, xShift, yShift };
  };

  const legL = buildLeg('L');
  const legR = buildLeg('R');
  const deformLeg = (p: THREE.Vector3, d: ReturnType<typeof buildLeg>, full: boolean) => {
    const wHip = full ? 1.0 : smoothstep(0.90 - p.y, -0.02, 0.14);
    if (wHip <= 1e-5) return p;
    let q = rotateAround(p, d.hip, d.qThigh, wHip);
    const wKnee = full ? 1.0 : smoothstep(d.kneeNew.y - q.y, -0.07, 0.07);
    q = rotateAround(q, d.kneeNew, d.qShin, wKnee);
    const wBoot = full ? 1.0 : smoothstep(0.22 - q.y, 0.0, 0.08);
    q = rotateAround(q, d.ankNew, d.qBoot, wBoot);
    const wShift = full ? 1.0 : smoothstep(0.86 - p.y, 0.0, 0.24);
    q.z += d.zShift * wShift;
    q.x += d.xShift * wShift;
    q.y += d.yShift * (full ? 1.0 : smoothstep(0.75 - p.y, 0.0, 0.55));
    return q;
  };

  for (let i = 0; i < pantsPart.verts.length; i++) {
    pantsPart.verts[i] = deformLeg(pantsPart.verts[i], pantsSide[i] === 'L' ? legL : legR, false);
  }
  for (let i = 0; i < bootsPart.verts.length; i++) {
    bootsPart.verts[i] = deformLeg(bootsPart.verts[i], bootSide[i] === 'L' ? legL : legR, true);
  }

  // 4. Normalize height to 1.75m seated cleanly on Y = 0, centered on X=0, Z=0
  let minY = Infinity;
  let maxY = -Infinity;
  for (const part of parts) {
    for (const v of part.verts) {
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
    }
  }
  const scale = 1.75 / Math.max(0.1, maxY - minY);
  const headMidX = avgPts(headPart.verts).x;
  for (const part of parts) {
    for (const v of part.verts) {
      v.x = (v.x - headMidX) * scale;
      v.y = (v.y - minY) * scale;
      v.z = (v.z - 0.060) * scale;
    }
  }

  // 5. Build clean 15-bone Mixamo skeleton (matches citizen_anims.json bone names!)
  const boneMap = new Map<string, THREE.Bone>();
  const makeBone = (name: string, parent: THREE.Object3D | null, x: number, y: number, z: number): THREE.Bone => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    if (parent) parent.add(b);
    boneMap.set(name, b);
    return b;
  };

  const pelvis = makeBone('pelvis', null, 0, 0.88, 0);
  // Anchor torso pivot low at lumbar waist (Y = 1.01) so leaning forward keeps shirt hem tucked flush into belt!
  const torso = makeBone('torso', pelvis, 0, 0.13, 0);
  makeBone('head', torso, 0, 0.49, 0);

  const lSh = makeBone('leftShoulder', torso, 0.17, 0.35, 0);
  const lEl = makeBone('leftElbow', lSh, 0.24, 0, 0);
  makeBone('leftHand', lEl, 0.22, 0, 0);

  const rSh = makeBone('rightShoulder', torso, -0.17, 0.35, 0);
  const rEl = makeBone('rightElbow', rSh, -0.24, 0, 0);
  makeBone('rightHand', rEl, -0.22, 0, 0);

  const lHip = makeBone('leftHip', pelvis, 0.095, -0.02, 0);
  const lKnee = makeBone('leftKnee', lHip, 0, -0.38, 0);
  makeBone('leftFoot', lKnee, 0, -0.38, 0);

  const rHip = makeBone('rightHip', pelvis, -0.095, -0.02, 0);
  const rKnee = makeBone('rightKnee', rHip, 0, -0.38, 0);
  makeBone('rightFoot', rKnee, 0, -0.38, 0);

  const bones = CITIZEN_BONE_NAMES.map((n) => boneMap.get(n)!);
  const riggedGroup = new THREE.Group();
  riggedGroup.name = 'CitizenSkinnedRig';
  riggedGroup.add(pelvis);
  // CRITICAL: Compute world matrices BEFORE creating Skeleton so boneInverses equal exact inv(restWorldMatrix)!
  riggedGroup.updateMatrixWorld(true);

  const assignWeights = (
    p: THREE.Vector3,
    kind: RawPart['kind'],
    sideHint?: 'L' | 'R'
  ): [number, number, number, number] => {
    const makePair = (a: (typeof CITIZEN_BONE_NAMES)[number], wa: number, b: (typeof CITIZEN_BONE_NAMES)[number]) => {
      const w0 = Math.max(0, Math.min(1, wa));
      return [BONE_INDEX[a], BONE_INDEX[b], w0, 1 - w0] as [number, number, number, number];
    };
    const pure = (a: (typeof CITIZEN_BONE_NAMES)[number]) =>
      [BONE_INDEX[a], 0, 1, 0] as [number, number, number, number];

    if (kind === 'head') {
      return p.y < 1.38 ? makePair('head', smoothstep(p.y, 1.30, 1.38), 'torso') : pure('head');
    }
    if (kind === 'hands') {
      const isLeft = sideHint === 'L';
      const ax = Math.abs(p.x);
      return makePair(
        isLeft ? 'leftHand' : 'rightHand',
        smoothstep(ax, 0.56, 0.65),
        isLeft ? 'leftElbow' : 'rightElbow'
      );
    }
    if (kind === 'boots') {
      const isLeft = sideHint === 'L';
      return p.y > 0.16
        ? makePair(isLeft ? 'leftFoot' : 'rightFoot', 1 - smoothstep(p.y, 0.16, 0.22), isLeft ? 'leftKnee' : 'rightKnee')
        : pure(isLeft ? 'leftFoot' : 'rightFoot');
    }
    if (kind === 'tors') {
      if (p.y > 1.15 && (sideHint === 'L' || p.x > 0.15)) {
        const ax = Math.max(p.x, sideHint === 'L' ? 0.42 : 0);
        if (ax < 0.24) return makePair('leftShoulder', smoothstep(ax, 0.14, 0.24), 'torso');
        if (ax < 0.44) return makePair('leftElbow', smoothstep(ax, 0.36, 0.44), 'leftShoulder');
        return makePair('leftHand', smoothstep(ax, 0.56, 0.65), 'leftElbow');
      }
      if (p.y > 1.15 && (sideHint === 'R' || p.x < -0.15)) {
        const ax = Math.max(-p.x, sideHint === 'R' ? 0.42 : 0);
        if (ax < 0.24) return makePair('rightShoulder', smoothstep(ax, 0.14, 0.24), 'torso');
        if (ax < 0.44) return makePair('rightElbow', smoothstep(ax, 0.36, 0.44), 'rightShoulder');
        return makePair('rightHand', smoothstep(ax, 0.56, 0.65), 'rightElbow');
      }
      return p.y <= 0.96 ? pure('pelvis') : makePair('torso', smoothstep(p.y, 0.96, 1.12), 'pelvis');
    }
    // pants
    if (p.y >= 0.88) return pure('pelvis');
    const isLeft = sideHint === 'L';
    const hipB = isLeft ? 'leftHip' : 'rightHip';
    const kneeB = isLeft ? 'leftKnee' : 'rightKnee';
    const footB = isLeft ? 'leftFoot' : 'rightFoot';
    if (p.y > 0.78) return makePair(hipB, 1 - smoothstep(p.y, 0.78, 0.88), 'pelvis');
    if (p.y > 0.44) return makePair(kneeB, 1 - smoothstep(p.y, 0.44, 0.54), hipB);
    return p.y < 0.18
      ? makePair(footB, 1 - smoothstep(p.y, 0.12, 0.18), kneeB)
      : pure(kneeB);
  };

  const skeleton = new THREE.Skeleton(bones);
  skeleton.calculateInverses();
  for (const part of parts) {
    const geo = part.geometry;
    const count = part.verts.length;
    const posArr = new Float32Array(count * 3);
    const skinIdx = new Uint16Array(count * 4);
    const skinWts = new Float32Array(count * 4);

    for (let i = 0; i < count; i++) {
      const v = part.verts[i];
      posArr[i * 3] = v.x;
      posArr[i * 3 + 1] = v.y;
      posArr[i * 3 + 2] = v.z;

      let hint: 'L' | 'R' | undefined;
      if (part.kind === 'tors') hint = torsCuffSide[i] === 'none' ? undefined : (torsCuffSide[i] as 'L' | 'R');
      else if (part.kind === 'hands') hint = handSide[i];
      else if (part.kind === 'boots') hint = bootSide[i];
      else if (part.kind === 'pants') hint = pantsSide[i];

      const [b0, b1, w0, w1] = assignWeights(v, part.kind, hint);
      skinIdx[i * 4] = b0;
      skinIdx[i * 4 + 1] = b1;
      skinWts[i * 4] = w0;
      skinWts[i * 4 + 1] = w1;
    }

    geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIdx, 4));
    geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWts, 4));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    const sm = new THREE.SkinnedMesh(geo, part.material);
    sm.name = part.name;
    sm.frustumCulled = false;
    sm.castShadow = false;
    sm.receiveShadow = false;
    sm.bind(skeleton, new THREE.Matrix4());
    riggedGroup.add(sm);
  }

  return riggedGroup;
}
