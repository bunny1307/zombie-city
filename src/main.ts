import * as THREE from 'three';
import { PlayerController } from './player.ts';
import { CityEnvironment } from './environment.ts';
import { HospitalBuilding } from './buildings/hospital.ts';
import { SchoolBuilding, SCHOOL_POS } from './buildings/school.ts';
import { PoliceStationBuilding } from './buildings/police.ts';
import { House2BHKBuilding } from './buildings/house2bhk.ts';
import { Tower10Building, TOWER_ALPHA_POS } from './buildings/tower10.ts';
import { ModelLoader } from './modelLoader.ts';
import { WorldDecorator } from './worldDecorator.ts';
import { ZombieManager } from './zombieManager.ts';
import { IndoorHorrorSystem } from './indoorHorrorSystem.ts';
import { SpatialCollisionSystem } from './collision.ts';
import { PooledLightManager } from './lightPool.ts';
import { GrassWorldSystem } from './grassSystem.ts';
import { InventorySystem } from './inventory.ts';
import { showLoadingScreen, updateLoadingProgress, hideLoadingScreen, nextAnimationFrame } from './loadingUi.ts';
import { renderCreditsList } from './creditsData.ts';
import { loadSavedGameState, saveGameState, SavedGameState } from './saveSystem.ts';

class GameApp {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  collision: SpatialCollisionSystem;
  lightPool: PooledLightManager;
  player: PlayerController;
  inventory: InventorySystem;
  environment: CityEnvironment;
  modelLoader: ModelLoader;
  worldDecorator: WorldDecorator;
  zombieManager: ZombieManager;
  horrorSystem: IndoorHorrorSystem;
  grassSystem: GrassWorldSystem | null = null;

  hospital: HospitalBuilding;
  school: SchoolBuilding;
  policeStation: PoliceStationBuilding;
  house2bhk: House2BHKBuilding;
  tower10: Tower10Building;

  // Smooth Uncapped Render Loop & Throttled HUD Metrics
  private lastRenderTime = performance.now();
  private fpsAccum = 0;
  private fpsFrames = 0;
  private bgStreamingStarted = false;
  private briefingCountdownTimer: number | null = null;
  private briefingCanProceed = false;
  private saveReady = false;

  locationBanner: HTMLElement | null;
  coordsStatus: HTMLElement | null;

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.locationBanner = document.getElementById('hud-location-banner');
    this.coordsStatus = document.getElementById('coords-status');

    // 1. Scene & Camera (Tighter 0.06m near plane prevents point-blank wall clipping)
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.06, 420);

    // 2. Mobile / Integrated-GPU Friendly Renderer (Zero Shadows, No Tone Mapping Overhead)
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      stencil: false,
      powerPreference: 'default'
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.0));
    this.renderer.shadowMap.enabled = false;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // 3. Spatial Collision Engine & Pooled Light Manager
    this.collision = new SpatialCollisionSystem(this.scene);
    this.lightPool = new PooledLightManager(this.scene, 6);

    // 4. Asset Loader, Inventory (10 Slots + Pickups + Vitals) & Tactical Army Man Player
    this.modelLoader = new ModelLoader();
    this.player = new PlayerController(this.camera, canvas, this.scene, this.collision);
    this.inventory = new InventorySystem(this.scene, this.modelLoader);
    this.player.setInventory(this.inventory);
    this.zombieManager = new ZombieManager(this.scene, this.collision, this.player, this.inventory, this.modelLoader);
    this.player.zombieManager = this.zombieManager;

    // 5. Environment (Roads, Sidewalks, Grass Ground, Permanent Night Sky)
    this.environment = new CityEnvironment(this.scene, this.player, this.lightPool);
    this.horrorSystem = new IndoorHorrorSystem(this.scene, this.player, this.environment, this.collision, this.inventory);
    this.horrorSystem.setZombieManager(this.zombieManager);

    // 6. Build All 5 Main Explorable Buildings (Batched Static Meshes + Pooled Lights)
    this.hospital = new HospitalBuilding(this.scene, this.player, this.lightPool);
    this.school = new SchoolBuilding(this.scene, this.player, this.lightPool);
    this.policeStation = new PoliceStationBuilding(this.scene, this.player, this.lightPool);
    this.house2bhk = new House2BHKBuilding(this.scene, this.player, this.lightPool);
    this.tower10 = new Tower10Building(this.scene, this.player, this.lightPool);

    // 7. Critical Boot Only (<20s): starting food, 22 building structures, & nearby citizen zombies
    showLoadingScreen('ZOMBIE IN THE CITY', 18, 'Preparing starting sector & nearby zombies...');
    renderCreditsList();
    this.setupUiFlow();
    this.worldDecorator = new WorldDecorator(this.scene, this.modelLoader, this.player, this.inventory, this.lightPool);
    this.inventory.onStateMutated = () => this.persistGameStateNow();
    this.zombieManager.onStateMutated = () => this.persistGameStateNow();
    window.addEventListener('pagehide', () => this.persistGameStateNow());
    window.addEventListener('beforeunload', () => this.persistGameStateNow());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.persistGameStateNow();
    });
    window.setInterval(() => {
      if (!this.isPaused) this.persistGameStateNow();
    }, 1500);
    void this.runCriticalBoot();

    window.addEventListener('resize', () => this.onWindowResize());

    requestAnimationFrame((t) => this.animate(t));
  }

  private async runCriticalBoot() {
    try {
      await this.inventory.preloadCriticalAssets();
      updateLoadingProgress(45, 'Building city blocks & starting plaza...');
      await nextAnimationFrame();

      await this.worldDecorator.populateCritical();
      this.horrorSystem.setCityMetas(this.worldDecorator.cityBuildingMetas);
      this.zombieManager.setCityMetas(this.worldDecorator.cityBuildingMetas);
      this.player.setCameraFpvLockCheck(() => this.horrorSystem.checkInsideBuilding(this.player.position));

      const saved = loadSavedGameState();
      if (saved) {
        this.player.restoreSavedState(saved.player);
        await this.inventory.restoreSaveSnapshot(saved.inventory);
        this.horrorSystem.restoreLensState(saved.horror);
        this.zombieManager.restoreSaveSnapshot(saved.zombie);
      }

      updateLoadingProgress(75, 'Spawning nearby zombies...');
      await nextAnimationFrame();
      await this.zombieManager.initCriticalHorde();

      updateLoadingProgress(100, 'Ready!');
      await hideLoadingScreen();
      if (saved) {
        this.hasSavedGame = true;
      }
      void this.startBackgroundWorldStreaming();
      this.showMainMenu(false);
    } catch (err) {
      console.error('Critical boot error:', err);
      await hideLoadingScreen();
      void this.startBackgroundWorldStreaming();
      this.showMainMenu(false);
    }
  }

  private persistGameStateNow() {
    if (!this.saveReady || !this.hasStartedGame) return;
    const payload: SavedGameState = {
      v: 1,
      savedAt: Date.now(),
      player: {
        x: this.player.position.x,
        y: this.player.position.y,
        z: this.player.position.z,
        yaw: this.player.yaw,
        pitch: this.player.pitch,
        isFirstPerson: this.player.isFirstPerson,
        isCrouching: this.player.isCrouching,
        flashlightOn: this.player.flashlightOn,
        isDead: this.player.isDead
      },
      inventory: this.inventory.exportSaveSnapshot(),
      horror: this.horrorSystem.exportLensState(),
      zombie: this.zombieManager.exportSaveSnapshot()
    };
    saveGameState(payload);
  }

  private async startBackgroundWorldStreaming() {
    if (this.bgStreamingStarted) return;
    this.bgStreamingStarted = true;
    const yieldFrame = async () => {
      if (!this.isPaused) {
        await new Promise((r) => setTimeout(r, 90));
      }
      await nextAnimationFrame();
    };
    const runPhase = async (label: string, fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (err) {
        console.warn(`Background streaming warning (${label}):`, err);
      }
      await yieldFrame();
    };

    // Prioritize Tanks, Vehicles, Supply Crates & Guns FIRST so they are ready right at Tower Alpha spawn!
    await runPhase('vehicles', () => this.worldDecorator.placeAllVehicles());
    await runPhase('weapons', () => this.worldDecorator.placeMilitaryCratesAndWeapons());
    await runPhase('threats', () => this.zombieManager.ensureThreatAssetsLoaded());

    await runPhase('grass', async () => {
      this.grassSystem = new GrassWorldSystem(this.worldDecorator.buildingExclusions);
      await this.grassSystem.init(this.scene, this.modelLoader);
    });

    await runPhase('trees', () =>
      this.worldDecorator.placeInstancedGLBTrees((x, z) => (this.grassSystem ? this.grassSystem.isExcluded(x, z) : false))
    );
    await runPhase('torch', () => this.horrorSystem.initTorchAndLensAssets(this.modelLoader));

    await runPhase('houses', async () => {
      await this.worldDecorator.placeInteriorHouses();
      this.horrorSystem.setInteriorHouses(this.worldDecorator.interiorHouses);
      this.zombieManager.setInteriorHouses(this.worldDecorator.interiorHouses);
    });

    await runPhase('art', () => this.worldDecorator.placePaintingsPostersAndCeramics());
    await runPhase('roomProps', () => this.worldDecorator.placeRoomPropsAndArmchairs());
    await runPhase('medicalFood', () => this.worldDecorator.placeMedicalAndFoodProps());
    await runPhase('doorsWindows', () => this.worldDecorator.placeCC0DoorsWindowsSteps());
    await runPhase('furnishings', () => this.worldDecorator.placeCC0InteriorFurnishings());
    await runPhase('ruinAndCoins', () => this.zombieManager.spawnDeferredRuinAndCoins());
  }

  private hasStartedGame = false;
  private hasSavedGame = false;
  private isPaused = false;
  private settingsReturnTo: 'menu' | 'level' = 'menu';

  private clearBriefingTimer() {
    if (this.briefingCountdownTimer !== null) {
      window.clearInterval(this.briefingCountdownTimer);
      this.briefingCountdownTimer = null;
    }
  }

  private showMainMenu(isPauseMenu: boolean) {
    this.clearBriefingTimer();
    this.persistGameStateNow();
    const menu = document.getElementById('retro-menu-overlay');
    const resumeBtn = document.getElementById('btn-menu-resume');
    const pauseHudBtn = document.getElementById('btn-hud-pause');
    const credits = document.getElementById('retro-credits-overlay');
    const controls = document.getElementById('retro-controls-overlay');
    const death = document.getElementById('death-overlay');
    const upgrades = document.getElementById('upgrades-menu-overlay');
    const briefing = document.getElementById('level-briefing-overlay');
    if (credits) credits.style.display = 'none';
    if (controls) controls.style.display = 'none';
    if (death) death.style.display = 'none';
    if (upgrades) upgrades.style.display = 'none';
    if (briefing) briefing.style.display = 'none';
    const canShowResume = isPauseMenu ? this.hasStartedGame : this.hasSavedGame;
    if (resumeBtn) resumeBtn.style.display = canShowResume ? 'inline-flex' : 'none';
    if (pauseHudBtn) pauseHudBtn.style.display = 'none';
    if (menu) menu.style.display = 'flex';
    this.isPaused = true;
    this.player.isInputBlocked = true;
    this.zombieManager.isPaused = true;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  private resumeGameplay() {
    this.clearBriefingTimer();
    const menu = document.getElementById('retro-menu-overlay');
    const credits = document.getElementById('retro-credits-overlay');
    const controls = document.getElementById('retro-controls-overlay');
    const lvlOverlay = document.getElementById('level-complete-overlay');
    const death = document.getElementById('death-overlay');
    const upgrades = document.getElementById('upgrades-menu-overlay');
    const briefing = document.getElementById('level-briefing-overlay');
    const pauseHudBtn = document.getElementById('btn-hud-pause');
    if (menu) menu.style.display = 'none';
    if (credits) credits.style.display = 'none';
    if (controls) controls.style.display = 'none';
    if (lvlOverlay) lvlOverlay.style.display = 'none';
    if (death) death.style.display = 'none';
    if (upgrades) upgrades.style.display = 'none';
    if (briefing) briefing.style.display = 'none';
    if (pauseHudBtn) pauseHudBtn.style.display = 'block';
    this.isPaused = false;
    this.player.isInputBlocked = false;
    this.zombieManager.isPaused = false;
    this.persistGameStateNow();
  }

  private setupUiFlow() {
    const menu = document.getElementById('retro-menu-overlay');
    const credits = document.getElementById('retro-credits-overlay');
    const controlsOverlay = document.getElementById('retro-controls-overlay');
    const lvlOverlay = document.getElementById('level-complete-overlay');
    const death = document.getElementById('death-overlay');
    const pauseHudBtn = document.getElementById('btn-hud-pause');

    const briefingOverlay = document.getElementById('level-briefing-overlay');
    const startBtn = document.getElementById('btn-start-level-briefing') as HTMLButtonElement | null;
    const bindThumb = (imgId: string, src: string) => {
      const img = document.getElementById(imgId) as HTMLImageElement | null;
      if (!img) return;
      if (src) {
        img.src = src;
        img.style.display = 'block';
      } else {
        img.style.display = 'none';
      }
    };
    const refreshBriefingThumbs = () => {
      bindThumb('briefing-img-citizen', this.zombieManager.zombieThumbs.citizen);
      bindThumb('briefing-img-protector', this.zombieManager.zombieThumbs.protector);
      bindThumb('briefing-img-demon', this.zombieManager.zombieThumbs.demon);
    };
    this.zombieManager.onThreatThumbsReady = refreshBriefingThumbs;

    const showLevelBriefing = (level: number) => {
      this.clearBriefingTimer();
      const lvlNumEl = document.getElementById('briefing-level-num');
      if (lvlNumEl) lvlNumEl.innerText = String(level);
      refreshBriefingThumbs();

      let remaining = 5;
      this.briefingCanProceed = false;
      if (startBtn) {
        startBtn.disabled = true;
        startBtn.innerText = `OK (${remaining}s)`;
      }
      this.briefingCountdownTimer = window.setInterval(() => {
        remaining--;
        if (remaining > 0) {
          if (startBtn) startBtn.innerText = `OK (${remaining}s)`;
        } else {
          this.clearBriefingTimer();
          this.briefingCanProceed = true;
          if (startBtn) {
            startBtn.disabled = false;
            startBtn.innerText = 'OK';
          }
        }
      }, 1000);

      if (menu) menu.style.display = 'none';
      if (lvlOverlay) lvlOverlay.style.display = 'none';
      if (death) death.style.display = 'none';
      if (pauseHudBtn) pauseHudBtn.style.display = 'none';
      if (briefingOverlay) briefingOverlay.style.display = 'flex';
      this.isPaused = true;
      this.player.isInputBlocked = true;
      this.zombieManager.isPaused = true;
      if (document.pointerLockElement) document.exitPointerLock();
    };

    startBtn?.addEventListener('click', () => {
      if (!this.briefingCanProceed) return;
      this.player.preloadAudio();
      this.resumeGameplay();
      void this.startBackgroundWorldStreaming();
    });

    document.getElementById('btn-menu-new-game')?.addEventListener('click', async () => {
      this.player.preloadAudio();
      if (menu) menu.style.display = 'none';
      if (this.hasStartedGame || this.hasSavedGame) {
        this.horrorSystem.restoreLensState({ hasLensEquipped: false, lensRemainingSec: 0 });
        await this.zombieManager.restartNewGameFromLevel1();
      }
      this.hasStartedGame = true;
      this.hasSavedGame = true;
      this.saveReady = true;
      this.persistGameStateNow();
      showLevelBriefing(1);
    });

    document.getElementById('btn-menu-resume')?.addEventListener('click', () => {
      if (!this.hasStartedGame && !this.hasSavedGame) return;
      this.player.preloadAudio();
      if (!this.hasStartedGame) {
        this.hasStartedGame = true;
        this.saveReady = true;
        if (menu) menu.style.display = 'none';
        if (this.player.isDead) {
          this.isPaused = true;
          this.player.isInputBlocked = true;
          this.zombieManager.isPaused = true;
          this.player.onPlayerDied?.();
          return;
        }
        if (this.zombieManager.awaitingNextLevelConfirm) {
          this.isPaused = true;
          this.player.isInputBlocked = true;
          this.zombieManager.isPaused = true;
          this.zombieManager.showSavedLevelCompleteOverlay();
          return;
        }
      }
      this.resumeGameplay();
    });

    document.getElementById('btn-menu-controls')?.addEventListener('click', () => {
      if (menu) menu.style.display = 'none';
      if (controlsOverlay) controlsOverlay.style.display = 'flex';
    });

    document.getElementById('btn-controls-back')?.addEventListener('click', () => {
      if (controlsOverlay) controlsOverlay.style.display = 'none';
      this.showMainMenu(this.hasStartedGame && this.isPaused);
    });

    document.getElementById('btn-menu-credits')?.addEventListener('click', () => {
      if (menu) menu.style.display = 'none';
      if (credits) credits.style.display = 'flex';
    });

    document.getElementById('btn-credits-back')?.addEventListener('click', () => {
      if (credits) credits.style.display = 'none';
      this.showMainMenu(this.hasStartedGame && this.isPaused);
    });

    document.getElementById('btn-menu-settings')?.addEventListener('click', () => {
      this.settingsReturnTo = 'menu';
      if (menu) menu.style.display = 'none';
      this.player.controlsSettings.toggleSettingsPanel(true);
    });

    document.getElementById('btn-level-settings')?.addEventListener('click', () => {
      this.settingsReturnTo = 'level';
      if (lvlOverlay) lvlOverlay.style.display = 'none';
      this.player.controlsSettings.toggleSettingsPanel(true);
    });

    this.player.controlsSettings.onSettingsClosed = () => {
      if (this.settingsReturnTo === 'level' && this.zombieManager.awaitingNextLevelConfirm) {
        if (lvlOverlay) lvlOverlay.style.display = 'flex';
      } else {
        this.showMainMenu(this.hasStartedGame && this.isPaused);
      }
    };

    pauseHudBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.hasStartedGame || this.player.isDead || this.zombieManager.awaitingNextLevelConfirm) return;
      this.showMainMenu(true);
    });

    const upgradesOverlay = document.getElementById('upgrades-menu-overlay');
    const ammoLvl3Popup = document.getElementById('ammo-lvl3-popup');
    const ammoLvl3GunList = document.getElementById('ammo-lvl3-gun-list');
    const upgradeConfigs: Array<{ track: 'health' | 'energy' | 'ammo'; level: 1 | 2 | 3; cost: number; label: string }> = [
      { track: 'health', level: 1, cost: 300, label: 'LVL 1 (+25 HP)' },
      { track: 'health', level: 2, cost: 500, label: 'LVL 2 (+50 HP)' },
      { track: 'health', level: 3, cost: 800, label: 'LVL 3 (+75 HP)' },
      { track: 'energy', level: 1, cost: 300, label: 'LVL 1 (+50% ENG / 20s)' },
      { track: 'energy', level: 2, cost: 500, label: 'LVL 2 (+80% ENG / 30s)' },
      { track: 'energy', level: 3, cost: 800, label: 'LVL 3 (+120% ENG / 35s)' },
      { track: 'ammo', level: 1, cost: 300, label: 'LVL 1 (+50% AMMO)' },
      { track: 'ammo', level: 2, cost: 500, label: 'LVL 2 (+100% AMMO)' },
      { track: 'ammo', level: 3, cost: 800, label: 'LVL 3 (INF AMMO GUN)' }
    ];

    const refreshUpgradesUi = () => {
      this.inventory.syncCoinsDom();
      for (const cfg of upgradeConfigs) {
        const btn = document.getElementById(`btn-upg-${cfg.track}-${cfg.level}`) as HTMLButtonElement | null;
        if (!btn) continue;
        const curLvl = this.inventory.upgradeLevels[cfg.track];
        const isOwned = curLvl >= cfg.level;
        const isEligible = curLvl === cfg.level - 1;
        const canAfford = this.inventory.coins >= cfg.cost;
        btn.disabled = isOwned || !isEligible || !canAfford;
        btn.classList.toggle('pixel-btn-secondary', !isEligible || isOwned);
        if (isOwned) {
          btn.innerText = `${cfg.label} • OWNED`;
        } else if (!isEligible) {
          btn.innerText = `${cfg.label} • LOCKED`;
        } else {
          btn.innerText = `${cfg.label} • ${cfg.cost} COINS`;
        }
      }
    };

    const openAmmoLvl3GunPopup = () => {
      if (!ammoLvl3Popup || !ammoLvl3GunList) return;
      ammoLvl3GunList.innerHTML = '';
      let foundGun = false;
      this.inventory.slots.forEach((slotItem, slotIdx) => {
        if (!slotItem || slotItem.kind !== 'weapon') return;
        foundGun = true;
        const gunBtn = document.createElement('button');
        gunBtn.type = 'button';
        gunBtn.className = 'pixel-btn pixel-pill pixel-btn-sm';
        gunBtn.innerText = `${slotItem.name} (Slot ${slotIdx === 9 ? '0' : slotIdx + 1})`;
        gunBtn.addEventListener('click', () => {
          if (this.inventory.purchaseUpgrade('ammo', 3, 800, slotIdx)) {
            ammoLvl3Popup.style.display = 'none';
            refreshUpgradesUi();
          }
        });
        ammoLvl3GunList.appendChild(gunBtn);
      });
      if (!foundGun) {
        const emptyMsg = document.createElement('div');
        emptyMsg.style.cssText = 'grid-column:span 2;color:#ff6b6b;font-size:0.78rem;';
        emptyMsg.innerText = 'No guns currently in inventory.';
        ammoLvl3GunList.appendChild(emptyMsg);
      }
      ammoLvl3Popup.style.display = 'block';
    };

    document.getElementById('btn-ammo-lvl3-cancel')?.addEventListener('click', () => {
      if (ammoLvl3Popup) ammoLvl3Popup.style.display = 'none';
    });

    for (const cfg of upgradeConfigs) {
      document.getElementById(`btn-upg-${cfg.track}-${cfg.level}`)?.addEventListener('click', () => {
        if (cfg.track === 'ammo' && cfg.level === 3) {
          openAmmoLvl3GunPopup();
          return;
        }
        if (this.inventory.purchaseUpgrade(cfg.track, cfg.level, cfg.cost)) {
          refreshUpgradesUi();
        }
      });
    }

    const openUpgradesMenu = () => {
      if (menu) menu.style.display = 'none';
      if (pauseHudBtn) pauseHudBtn.style.display = 'none';
      if (ammoLvl3Popup) ammoLvl3Popup.style.display = 'none';
      refreshUpgradesUi();
      if (upgradesOverlay) upgradesOverlay.style.display = 'flex';
      this.isPaused = true;
      this.player.isInputBlocked = true;
      this.zombieManager.isPaused = true;
      if (document.pointerLockElement) document.exitPointerLock();
    };

    document.getElementById('btn-upgrades-close')?.addEventListener('click', () => {
      this.resumeGameplay();
    });

    window.addEventListener('keydown', (e) => {
      if (!this.hasStartedGame || this.player.isDead || this.zombieManager.awaitingNextLevelConfirm || this.player.controlsSettings.isSettingsOpen) {
        return;
      }
      if (briefingOverlay?.style.display === 'flex') {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          if (!this.briefingCanProceed) return;
          this.player.preloadAudio();
          this.resumeGameplay();
          void this.startBackgroundWorldStreaming();
        }
        return;
      }
      const isUpgradesOpen = upgradesOverlay?.style.display === 'flex';
      if (e.code === 'KeyP') {
        if (isUpgradesOpen) return;
        if (this.isPaused) {
          this.resumeGameplay();
        } else {
          this.showMainMenu(true);
        }
      } else if (e.code === 'KeyU') {
        if (isUpgradesOpen) {
          this.resumeGameplay();
        } else if (!this.isPaused) {
          openUpgradesMenu();
        }
      }
    });

    this.zombieManager.onLevelCompleteUi = () => {
      this.player.isInputBlocked = true;
      this.zombieManager.isPaused = true;
      if (pauseHudBtn) pauseHudBtn.style.display = 'none';
      this.persistGameStateNow();
    };

    document.getElementById('btn-replay-level')?.addEventListener('click', async () => {
      if (lvlOverlay) lvlOverlay.style.display = 'none';
      await this.zombieManager.replayCurrentLevel();
      this.persistGameStateNow();
      showLevelBriefing(this.zombieManager.currentDemonLevel);
    });

    document.getElementById('btn-next-level')?.addEventListener('click', async () => {
      if (lvlOverlay) lvlOverlay.style.display = 'none';
      await this.zombieManager.confirmAndLoadNextLevel();
      this.persistGameStateNow();
      showLevelBriefing(this.zombieManager.currentDemonLevel);
    });

    document.getElementById('btn-restart-game')?.addEventListener('click', async () => {
      if (lvlOverlay) lvlOverlay.style.display = 'none';
      this.horrorSystem.restoreLensState({ hasLensEquipped: false, lensRemainingSec: 0 });
      await this.zombieManager.restartNewGameFromLevel1();
      this.hasStartedGame = true;
      this.persistGameStateNow();
      showLevelBriefing(1);
    });

    this.player.onPlayerDied = () => {
      if (pauseHudBtn) pauseHudBtn.style.display = 'none';
      const dScore = document.getElementById('death-score-val');
      const dLvl = document.getElementById('death-level-val');
      if (dScore) dScore.innerText = this.zombieManager.score.toFixed(1);
      if (dLvl) dLvl.innerText = String(this.zombieManager.currentDemonLevel);
      if (death) death.style.display = 'flex';
      this.persistGameStateNow();
    };

    document.getElementById('btn-death-respawn')?.addEventListener('click', () => {
      if (death) death.style.display = 'none';
      this.zombieManager.respawnInCurrentLevel();
      this.resumeGameplay();
    });

    document.getElementById('btn-death-replay')?.addEventListener('click', async () => {
      if (death) death.style.display = 'none';
      await this.zombieManager.replayCurrentLevel();
      this.persistGameStateNow();
      showLevelBriefing(this.zombieManager.currentDemonLevel);
    });

    document.getElementById('btn-death-new-game')?.addEventListener('click', async () => {
      if (death) death.style.display = 'none';
      this.horrorSystem.restoreLensState({ hasLensEquipped: false, lensRemainingSec: 0 });
      await this.zombieManager.restartNewGameFromLevel1();
      this.hasStartedGame = true;
      this.persistGameStateNow();
      showLevelBriefing(1);
    });
  }

  updateHUD() {
    const x = Math.round(this.player.position.x);
    const y = Math.round(this.player.position.y);
    const z = Math.round(this.player.position.z);

    if (this.coordsStatus) {
      this.coordsStatus.innerText = `X: ${x}, Y: ${y}, Z: ${z}`;
    }

    if (this.locationBanner) {
      const tx = Math.abs(x - TOWER_ALPHA_POS.x);
      const tz = Math.abs(z - TOWER_ALPHA_POS.z);
      if (y > 34 && tx < 15 && tz < 15) {
        this.locationBanner.innerText = '🏢 Tower Alpha - Rooftop Helipad & Gunship';
      } else if (y >= 1 && y <= 34 && tx < 15 && tz < 15) {
        const floor = Math.floor(y / 3.6);
        this.locationBanner.innerText = `🏢 Tower Alpha - Floor ${floor} Interior`;
      } else if (tx < 13 && tz < 13 && y < 1) {
        this.locationBanner.innerText = '🏢 Tower Alpha - Ground Lobby';
      } else if (Math.abs(x - 105) < 23 && Math.abs(z - 35) < 18) {
        const hFloor = y > 3.5 ? (y > 7.5 ? 'Rooftop' : 'Floor 2') : 'Ground Floor';
        this.locationBanner.innerText = `🏥 Metro General Hospital (${hFloor})`;
      } else if (Math.abs(x - SCHOOL_POS.x) < 27 && Math.abs(z - SCHOOL_POS.z) < 20) {
        const sFloor = y > 7.5 ? 'Rooftop' : (y > 3.5 ? 'Floor 2 (Library & Study Wing)' : 'Ground Floor (Classrooms & Lockers)');
        this.locationBanner.innerText = `🏫 Civic Central Academy (${sFloor})`;
      } else if (Math.abs(x - 105) < 20 && Math.abs(z - (-35)) < 16) {
        const pFloor = y > 7.5 ? 'Rooftop Comms' : (y > 3.5 ? 'Floor 2 (Briefing & Captain Office)' : 'Ground Floor (Cells & Armory)');
        this.locationBanner.innerText = `🚓 Metro District Precinct (${pFloor})`;
      } else if (Math.abs(x - (-85)) < 11 && Math.abs(z - 60) < 9) {
        this.locationBanner.innerText = '🏠 Suburban 2BHK House (Living, Kitchen, 2 Bedrooms, Bath)';
      } else if (Math.abs(x - (-116)) < 8 && Math.abs(z - 58) < 8) {
        this.locationBanner.innerText = '🏡 West Residence A (Walkable GLB Interior House)';
      } else if (Math.abs(x - (-85)) < 8 && Math.abs(z - 26) < 8) {
        this.locationBanner.innerText = '🏡 West Residence B (2-Story GLB Interior House)';
      } else if (Math.abs(x - (-124)) < 16 && Math.abs(z - 24) < 15) {
        const abFloor = y > 3.5 ? 'Floor 2' : 'Ground Floor & Yard';
        this.locationBanner.innerText = `🏚️ Abandoned 2-Story House (${abFloor})`;
      } else if (Math.abs(x - (-115)) < 8 && Math.abs(z - 95) < 8) {
        this.locationBanner.innerText = '🛋️ Furnished Living / Kitchen / Bedroom Suite';
      } else if (Math.abs(x - (TOWER_ALPHA_POS.x - 1)) < 12 && Math.abs(z - (TOWER_ALPHA_POS.z + 25)) < 10) {
        this.locationBanner.innerText = '🪖 Military Quarantine Checkpoint (Tank & Tactical 4x4)';
      } else {
        const cityMatch = this.worldDecorator.cityBuildingMetas.find(
          (m) => x >= m.minX && x <= m.maxX && z >= m.minZ && z <= m.maxZ
        );
        if (cityMatch) {
          const cFloor = Math.floor(Math.max(0, y - 0.3) / cityMatch.floorHeight);
          const floorText = cFloor >= cityMatch.floors ? 'Rooftop' : (cFloor === 0 ? 'Ground Floor' : `Floor ${cFloor + 1}`);
          this.locationBanner.innerText = `🏢 ${cityMatch.label} (${floorText})`;
        } else {
          this.locationBanner.innerText = '🏙️ City Quarantine Sector (Open Streets)';
        }
      }
    }
  }

  onWindowResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  animate(now: number) {
    requestAnimationFrame((t) => this.animate(t));

    const elapsedMs = now - this.lastRenderTime;
    this.lastRenderTime = now;
    const delta = Math.min(Math.max(elapsedMs / 1000, 0.001), 0.08);

    this.player.update(delta);
    this.zombieManager.update(delta);
    this.horrorSystem.update(delta);
    this.inventory.updatePickups(this.player.position, delta);
    this.lightPool.update(this.player.position, this.environment.isNight, delta);
    this.worldDecorator.updateVisibility(this.player.position);
    if (this.grassSystem) {
      this.grassSystem.update(this.player.position);
    }

    this.renderer.render(this.scene, this.camera);

    // Update HUD at 4 Hz to avoid per-frame DOM layout churn on low-end CPUs & mobile
    this.fpsAccum += Math.max(elapsedMs, 1);
    this.fpsFrames++;
    if (this.fpsAccum >= 250) {
      this.updateHUD();
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }
  }
}

function isMobileOrTabletDevice(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
  if (nav.userAgentData?.mobile) return true;
  const ua = navigator.userAgent || '';
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet|Silk|Kindle/i.test(ua)) {
    return true;
  }
  if (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) {
    return true;
  }
  if (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse) and (hover: none)').matches
  ) {
    return true;
  }
  return false;
}

if (isMobileOrTabletDevice()) {
  const loadingEl = document.getElementById('game-loading-screen');
  if (loadingEl) loadingEl.style.display = 'none';
  const blockEl = document.getElementById('mobile-block-overlay');
  if (blockEl) blockEl.style.display = 'flex';
} else {
  (window as unknown as { __gameApp?: GameApp }).__gameApp = new GameApp();
}
