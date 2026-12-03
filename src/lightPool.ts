import * as THREE from 'three';

export type FlickerMode = 'calm' | 'glitch' | 'continuous';

export interface VirtualLight {
  position: THREE.Vector3;
  color: number;
  intensity: number;
  distance: number;
  nightOnly: boolean;
  flicker?: boolean;
  flickerPhase: number;
  flickerMode: FlickerMode;
  modeEndTime: number;
  nextStepTime: number;
  stepFactor: number;
  currentFactor: number;
  bulbMeshMat?: THREE.MeshBasicMaterial | THREE.MeshLambertMaterial;
  shadeMeshMat?: THREE.MeshLambertMaterial;
}

/**
 * Replaces dozens of simultaneous PBR PointLights with a fixed pool of active
 * Three.js PointLights that dynamically track the closest lights to the player.
 * Cuts fragment shader lighting cost for low-end / 4GB RAM GPUs while delivering
 * bright wide streetlamp coverage and non-continuous randomized flicker bursts.
 */
export class PooledLightManager {
  private pool: THREE.PointLight[] = [];
  private virtualLights: VirtualLight[] = [];
  private activeAssignments: (VirtualLight | null)[] = [];
  private updateTimer = 0.08;

  constructor(scene: THREE.Scene, poolSize = 6) {
    for (let i = 0; i < poolSize; i++) {
      const pl = new THREE.PointLight(0xfff0d4, 0, 26, 1.0);
      pl.castShadow = false; // Never cast shadows from pooled point lights
      scene.add(pl);
      this.pool.push(pl);
      this.activeAssignments.push(null);
    }
  }

  registerLight(
    x: number,
    y: number,
    z: number,
    color = 0xfff0d4,
    intensity = 2.0,
    distance = 16,
    nightOnly = false,
    flicker = false,
    bulbMeshMat?: THREE.MeshBasicMaterial | THREE.MeshLambertMaterial,
    shadeMeshMat?: THREE.MeshLambertMaterial
  ): VirtualLight {
    const startCalm = 1.5 + Math.random() * 9.5;
    const vl: VirtualLight = {
      position: new THREE.Vector3(x, y, z),
      color,
      intensity,
      distance,
      nightOnly,
      flicker,
      flickerPhase: Math.random() * 20,
      flickerMode: 'calm',
      modeEndTime: startCalm,
      nextStepTime: 0,
      stepFactor: 1.0,
      currentFactor: 1.0,
      bulbMeshMat,
      shadeMeshMat
    };
    this.virtualLights.push(vl);
    return vl;
  }

  /**
   * Advances randomized non-continuous flicker state:
   * steady most of the time ('calm': 4.5-11.5s), interrupted at random by either
   * brief sporadic 'glitch' dips (0.55-1.6s) or occasional 'continuous' bursts (2.8-5.5s).
   */
  private advanceRandomFlicker(vl: VirtualLight, t: number): number {
    if (t >= vl.modeEndTime) {
      if (vl.flickerMode === 'calm') {
        const isContinuousBurst = Math.random() < 0.28;
        vl.flickerMode = isContinuousBurst ? 'continuous' : 'glitch';
        vl.modeEndTime = t + (isContinuousBurst ? 2.8 + Math.random() * 2.7 : 0.55 + Math.random() * 1.05);
        vl.nextStepTime = t;
      } else {
        vl.flickerMode = 'calm';
        vl.modeEndTime = t + 4.5 + Math.random() * 7.0;
        vl.stepFactor = 1.0;
      }
    }

    if (vl.flickerMode === 'calm') {
      vl.currentFactor = 0.96 + 0.04 * Math.sin(t * 6.5 + vl.flickerPhase);
      return vl.currentFactor;
    }

    if (t >= vl.nextStepTime) {
      if (vl.flickerMode === 'continuous') {
        vl.nextStepTime = t + 0.038 + Math.random() * 0.095;
        vl.stepFactor = Math.random() < 0.45 ? 0.08 + Math.random() * 0.22 : 0.65 + Math.random() * 0.35;
      } else {
        vl.nextStepTime = t + 0.055 + Math.random() * 0.14;
        vl.stepFactor = Math.random() < 0.38 ? 0.1 + Math.random() * 0.25 : 0.86 + Math.random() * 0.14;
      }
    }

    vl.currentFactor = vl.stepFactor;
    return vl.currentFactor;
  }

  update(playerPos: THREE.Vector3, isNight: boolean, delta: number) {
    const t = performance.now() * 0.001;

    // Advance randomized flicker factors and update visible lantern glass/bulbs every frame
    for (const vl of this.virtualLights) {
      const factor = vl.flicker && isNight ? this.advanceRandomFlicker(vl, t) : 1.0;
      vl.currentFactor = factor;

      if (vl.bulbMeshMat) {
        if (!isNight) {
          vl.bulbMeshMat.color.setHex(0x887f68);
          if ('emissive' in vl.bulbMeshMat) {
            vl.bulbMeshMat.emissive.setHex(0x000000);
            vl.bulbMeshMat.emissiveIntensity = 0;
          }
        } else {
          vl.bulbMeshMat.color.setHex(factor > 0.35 ? 0xffe4b8 : 0x262018);
          if ('emissive' in vl.bulbMeshMat) {
            vl.bulbMeshMat.emissive.setHex(0xffd284);
            vl.bulbMeshMat.emissiveIntensity = 0.2 + factor * 1.95;
          }
        }
      }
      if (vl.shadeMeshMat) {
        if (!isNight) {
          vl.shadeMeshMat.emissive.setHex(0x000000);
          vl.shadeMeshMat.emissiveIntensity = 0;
        } else {
          vl.shadeMeshMat.emissive.setHex(0xd4964c);
          vl.shadeMeshMat.emissiveIntensity = 0.08 + factor * 0.42;
        }
      }
    }

    this.updateTimer += delta;
    if (this.updateTimer >= 0.08) {
      this.updateTimer = 0;

      const candidates: { vl: VirtualLight; distSq: number }[] = [];
      const maxRangeSq = 38 * 38;

      for (const vl of this.virtualLights) {
        if (vl.nightOnly && !isNight) continue;
        const dSq = vl.position.distanceToSquared(playerPos);
        if (dSq < maxRangeSq) {
          candidates.push({ vl, distSq: dSq });
        }
      }

      candidates.sort((a, b) => a.distSq - b.distSq);

      for (let i = 0; i < this.pool.length; i++) {
        this.activeAssignments[i] = i < candidates.length ? candidates[i].vl : null;
      }
    }

    // Apply live intensities smoothly every frame to currently assigned lights
    for (let i = 0; i < this.pool.length; i++) {
      const pl = this.pool[i];
      const vl = this.activeAssignments[i];
      if (vl && (!vl.nightOnly || isNight)) {
        pl.position.copy(vl.position);
        pl.color.setHex(vl.color);
        pl.intensity = vl.intensity * vl.currentFactor;
        pl.distance = vl.distance;
      } else {
        pl.intensity = 0;
      }
    }
  }

  getStreetlightCount(): number {
    return this.virtualLights.filter((v) => v.position.y > 4.5).length;
  }

  getFlickerStats(): { total: number; flickering: number; calmNow: number; glitchNow: number; continuousNow: number } {
    const fl = this.virtualLights.filter((v) => v.flicker);
    return {
      total: this.virtualLights.length,
      flickering: fl.length,
      calmNow: fl.filter((v) => v.flickerMode === 'calm').length,
      glitchNow: fl.filter((v) => v.flickerMode === 'glitch').length,
      continuousNow: fl.filter((v) => v.flickerMode === 'continuous').length
    };
  }
}
