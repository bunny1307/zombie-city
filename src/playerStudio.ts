import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AnimatedSoldierRig, WeaponGripPose } from './soldierRig.ts';
import { ModelLoader } from './modelLoader.ts';
import { InventorySystem, ITEM_TEMPLATES } from './inventory.ts';

interface AnimOption {
  key: string;
  label: string;
  defaultItemId?: string;
}

const ANIM_OPTIONS: AnimOption[] = [
  { key: 'gun:rifle_idle', label: 'Rifle Idle', defaultItemId: 'assault_rifle' },
  { key: 'gun:gunplay', label: 'Gunplay (Aim/Burst)', defaultItemId: 'pump_shotgun' },
  { key: 'gun:gunplay_rapid', label: 'Gunplay Rapid', defaultItemId: 'thompson_smg' },
  { key: 'gun:draw_gun', label: 'Drawing Gun', defaultItemId: 'thompson_smg' },
  { key: 'gun:run_carry', label: 'Gun Run (Carry)', defaultItemId: 'assault_rifle' },
  { key: 'gun:aim_run', label: 'Gun Run (Firing)', defaultItemId: 'thompson_smg' },
  { key: 'sword:idle', label: 'Sword Idle', defaultItemId: 'fantasy_sword' },
  { key: 'sword:run', label: 'Sword Run (Fixed)', defaultItemId: 'fantasy_sword' },
  { key: 'sword:jump', label: 'Sword Jump', defaultItemId: 'fantasy_sword' },
  { key: 'sword:slash', label: 'Sword Slash', defaultItemId: 'fantasy_sword' },
  { key: 'sword:jump_attack', label: 'Sword Jump Attack', defaultItemId: 'fantasy_sword' },
  { key: 'unarmed:run', label: 'Unarmed Run Forward', defaultItemId: 'none' },
  { key: 'gun:death', label: 'Player Death', defaultItemId: 'none' }
];

const HOLDABLE_ORDER = [
  'thompson_smg',
  'assault_rifle',
  'stg44_rifle',
  'm1_garand',
  'ppsh_smg',
  'pump_shotgun',
  'pistol_9mm',
  'm1911_pistol',
  'fantasy_sword',
  'kabar_knife',
  'nr40_knife',
  'mk2_grenade',
  'f1_grenade',
  'food_meat',
  'food_fried_meat',
  'food_ham',
  'food_fish',
  'ammo_45_acp',
  'ammo_556_nato',
  'ammo_9mm_para',
  'ammo_12_gauge'
];

async function initPlayerStudio() {
  const canvas = document.getElementById('studio-canvas') as HTMLCanvasElement;
  const wrap = document.getElementById('viewport-wrap') as HTMLElement;
  const statusEl = document.getElementById('load-status') as HTMLElement;
  const holdSel = document.getElementById('holdable-select') as HTMLSelectElement;
  const animGrid = document.getElementById('anim-buttons') as HTMLElement;
  const chkTorch = document.getElementById('chk-torch') as HTMLInputElement;
  const chkAxes = document.getElementById('chk-axes') as HTMLInputElement;
  const btnPlayPause = document.getElementById('btn-play-pause') as HTMLButtonElement;
  const btnReplay = document.getElementById('btn-replay') as HTMLButtonElement;
  const rngSpeed = document.getElementById('rng-speed') as HTMLInputElement;
  const valSpeed = document.getElementById('val-speed') as HTMLElement;
  const rngScrub = document.getElementById('rng-scrub') as HTMLInputElement;
  const valScrub = document.getElementById('val-scrub') as HTMLElement;
  const overrideBadge = document.getElementById('override-badge') as HTMLElement;
  const jsonPreview = document.getElementById('json-preview') as HTMLElement;
  const toastEl = document.getElementById('toast') as HTMLElement;

  const posX = document.getElementById('pos-x') as HTMLInputElement;
  const posY = document.getElementById('pos-y') as HTMLInputElement;
  const posZ = document.getElementById('pos-z') as HTMLInputElement;
  const rotX = document.getElementById('rot-x') as HTMLInputElement;
  const rotY = document.getElementById('rot-y') as HTMLInputElement;
  const rotZ = document.getElementById('rot-z') as HTMLInputElement;
  const itemScale = document.getElementById('item-scale') as HTMLInputElement;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x161c26);
  scene.add(new THREE.AmbientLight(0xffffff, 1.35));
  const keyLight = new THREE.DirectionalLight(0xfff5e4, 1.85);
  keyLight.position.set(2.8, 4.5, 3.6);
  scene.add(keyLight);
  const rimLight = new THREE.DirectionalLight(0x70a1ff, 0.9);
  rimLight.position.set(-3.2, 2.2, -3.0);
  scene.add(rimLight);
  scene.add(new THREE.GridHelper(6, 16, 0x52657c, 0x263140));

  const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 80);
  camera.position.set(1.35, 1.38, 2.35);
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0, 0.96, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.update();

  const resize = () => {
    const w = Math.max(100, wrap.clientWidth);
    const h = Math.max(100, wrap.clientHeight);
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  window.addEventListener('resize', resize);

  const modelLoader = new ModelLoader();
  const inventory = new InventorySystem(scene, modelLoader);
  const soldier = new AnimatedSoldierRig();
  scene.add(soldier.root);

  await Promise.all([soldier.load(), inventory.preloadAssets()]);
  const torchRes = await modelLoader.loadById('prop_torch');
  if (torchRes) {
    const box = new THREE.Box3().setFromObject(torchRes.object);
    const center = box.getCenter(new THREE.Vector3());
    const torchWrap = new THREE.Group();
    const tMesh = torchRes.object.clone(true);
    tMesh.position.set(-center.x, -center.y, -center.z);
    tMesh.rotation.set(0, Math.PI, 0);
    torchWrap.add(tMesh);
    soldier.attachLeftHandTorch(torchWrap);
  }

  // Right-palm coordinate axis helper so grip pivots are visibly unmistakable
  const handAxes = new THREE.AxesHelper(0.24);
  soldier.attachRightHandItem(null);
  statusEl.textContent = 'Ready';

  // Populate Holdable dropdown
  const noneOpt = document.createElement('option');
  noneOpt.value = 'none';
  noneOpt.textContent = 'Empty Hands (Unarmed)';
  holdSel.appendChild(noneOpt);
  for (const id of HOLDABLE_ORDER) {
    const tpl = ITEM_TEMPLATES[id];
    if (!tpl) continue;
    const o = document.createElement('option');
    o.value = id;
    o.textContent = `${tpl.name} (${tpl.grip})`;
    holdSel.appendChild(o);
  }
  const torchOpt = document.createElement('option');
  torchOpt.value = 'prop_torch';
  torchOpt.textContent = 'Tactical Torch (prop_torch)';
  holdSel.appendChild(torchOpt);
  holdSel.value = 'thompson_smg';

  let currentItemId = 'thompson_smg';
  let currentGrip: WeaponGripPose = 'smg';
  let currentAnimKey = 'gun:gunplay_rapid';
  let paused = false;
  let useScrub = false;
  let overrideActive = false;

  const deg = (r: number) => Math.round((r * 180) / Math.PI);
  const rad = (d: number) => (d * Math.PI) / 180;

  const updateReadouts = () => {
    (document.getElementById('val-pos-x') as HTMLElement).textContent = Number(posX.value).toFixed(3);
    (document.getElementById('val-pos-y') as HTMLElement).textContent = Number(posY.value).toFixed(3);
    (document.getElementById('val-pos-z') as HTMLElement).textContent = Number(posZ.value).toFixed(3);
    (document.getElementById('val-rot-x') as HTMLElement).textContent = `${rotX.value}°`;
    (document.getElementById('val-rot-y') as HTMLElement).textContent = `${rotY.value}°`;
    (document.getElementById('val-rot-z') as HTMLElement).textContent = `${rotZ.value}°`;
    (document.getElementById('val-scale') as HTMLElement).textContent = Number(itemScale.value).toFixed(2);
    overrideBadge.textContent = overrideActive ? 'Custom Override' : 'Preset';
    overrideBadge.style.color = overrideActive ? '#ffa502' : '#2ed573';

    const payload = {
      itemId: currentItemId,
      animation: currentAnimKey,
      mountPos: [+Number(posX.value).toFixed(4), +Number(posY.value).toFixed(4), +Number(posZ.value).toFixed(4)],
      mountRotDeg: [Number(rotX.value), Number(rotY.value), Number(rotZ.value)],
      mountRotRad: [+rad(Number(rotX.value)).toFixed(4), +rad(Number(rotY.value)).toFixed(4), +rad(Number(rotZ.value)).toFixed(4)],
      scale: +Number(itemScale.value).toFixed(3)
    };
    jsonPreview.textContent = JSON.stringify(payload, null, 2);
  };

  const syncSlidersFromRig = () => {
    const st = soldier.getHandMountState();
    posX.value = st.pos.x.toFixed(3);
    posY.value = st.pos.y.toFixed(3);
    posZ.value = st.pos.z.toFixed(3);
    rotX.value = String(deg(st.rot.x));
    rotY.value = String(deg(st.rot.y));
    rotZ.value = String(deg(st.rot.z));
    itemScale.value = st.scale.toFixed(2);
    updateReadouts();
  };

  const applySlidersToRig = () => {
    overrideActive = true;
    soldier.setHandMountOverride(
      new THREE.Vector3(Number(posX.value), Number(posY.value), Number(posZ.value)),
      new THREE.Euler(rad(Number(rotX.value)), rad(Number(rotY.value)), rad(Number(rotZ.value))),
      Number(itemScale.value)
    );
    updateReadouts();
  };

  for (const el of [posX, posY, posZ, rotX, rotY, rotZ, itemScale]) {
    el.addEventListener('input', applySlidersToRig);
  }

  const equipHoldable = async (id: string) => {
    currentItemId = id;
    if (id === 'none') {
      currentGrip = 'none';
      soldier.attachRightHandItem(null);
      if (!overrideActive) updateReadouts();
      return;
    }
    let mesh: THREE.Object3D | null = null;
    if (id === 'prop_torch') {
      currentGrip = 'none';
      const tRes = await modelLoader.loadById('prop_torch');
      if (tRes) {
        const b = new THREE.Box3().setFromObject(tRes.object);
        const c = b.getCenter(new THREE.Vector3());
        const g = new THREE.Group();
        const t = tRes.object.clone(true);
        t.position.set(-c.x, -c.y, -c.z);
        t.rotation.set(0, Math.PI, 0);
        g.add(t);
        mesh = g;
      }
    } else {
      currentGrip = ITEM_TEMPLATES[id]?.grip ?? 'none';
      mesh = await inventory.createWeaponOrItemMesh(id, 'hand');
    }
    if (mesh) {
      handAxes.visible = chkAxes.checked;
      mesh.add(handAxes);
      soldier.attachRightHandItem(mesh, id);
      // Sample preset mount transform cleanly after one studio tick if not overridden
      if (!overrideActive) {
        soldier.setHandMountOverride(null, null, null);
        soldier.animateStudioPreview(0.016, currentAnimKey, { grip: currentGrip, flashlightOn: chkTorch.checked });
        syncSlidersFromRig();
      } else {
        applySlidersToRig();
      }
    }
  };

  holdSel.addEventListener('change', () => equipHoldable(holdSel.value));

  chkAxes.addEventListener('change', () => {
    handAxes.visible = chkAxes.checked;
  });

  // Animation buttons
  const renderAnimButtons = () => {
    animGrid.innerHTML = '';
    for (const opt of ANIM_OPTIONS) {
      const btn = document.createElement('button');
      btn.className = 'anim-btn' + (opt.key === currentAnimKey ? ' btn-active' : '');
      btn.textContent = opt.label;
      btn.addEventListener('click', async () => {
        currentAnimKey = opt.key;
        useScrub = false;
        // Convenience: if empty hands & choosing sword/gun anim, or if switching mode, optionally match holdable cleanly
        if (opt.key.startsWith('sword:') && currentGrip !== 'sword' && currentGrip !== 'knife') {
          holdSel.value = 'fantasy_sword';
          await equipHoldable('fantasy_sword');
        } else if (opt.key.startsWith('gun:') && opt.key !== 'gun:death' && (currentGrip === 'none' || currentGrip === 'sword')) {
          const targetId = opt.defaultItemId ?? 'thompson_smg';
          holdSel.value = targetId;
          await equipHoldable(targetId);
        } else if (!overrideActive) {
          soldier.animateStudioPreview(0.016, currentAnimKey, { grip: currentGrip, flashlightOn: chkTorch.checked });
          syncSlidersFromRig();
        }
        renderAnimButtons();
      });
      animGrid.appendChild(btn);
    }
  };

  btnPlayPause.addEventListener('click', () => {
    paused = !paused;
    useScrub = false;
    btnPlayPause.textContent = paused ? 'Play [Space]' : 'Pause [Space]';
  });
  btnReplay.addEventListener('click', () => {
    useScrub = false;
    paused = false;
    btnPlayPause.textContent = 'Pause [Space]';
    soldier.animateStudioPreview(0.001, currentAnimKey, { grip: currentGrip, scrubFrac: 0, flashlightOn: chkTorch.checked });
  });
  rngSpeed.addEventListener('input', () => {
    valSpeed.textContent = `${Number(rngSpeed.value).toFixed(2)}x`;
  });
  rngScrub.addEventListener('input', () => {
    paused = true;
    useScrub = true;
    btnPlayPause.textContent = 'Play [Space]';
    valScrub.textContent = `${rngScrub.value}%`;
  });

  document.getElementById('btn-reset-grip')?.addEventListener('click', () => {
    overrideActive = false;
    soldier.setHandMountOverride(null, null, null);
    if (currentItemId !== 'none') {
      equipHoldable(currentItemId);
    }
    updateReadouts();
  });

  document.getElementById('btn-copy-json')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(jsonPreview.textContent || '');
    } catch {}
    toastEl.classList.add('show');
    setTimeout(() => toastEl.classList.remove('show'), 1600);
  });

  document.querySelectorAll('[data-cam]').forEach((el) => {
    el.addEventListener('click', () => {
      const mode = el.getAttribute('data-cam');
      if (mode === 'front34') {
        camera.position.set(1.35, 1.38, 2.35);
        controls.target.set(0, 0.96, 0);
      } else if (mode === 'front') {
        camera.position.set(0, 1.15, 2.55);
        controls.target.set(0, 0.98, 0);
      } else if (mode === 'right') {
        camera.position.set(-1.15, 1.38, 1.25);
        controls.target.set(-0.22, 1.16, 0.18);
      } else if (mode === 'left') {
        camera.position.set(1.45, 1.25, 0.35);
        controls.target.set(0, 1.0, 0);
      } else if (mode === 'back') {
        camera.position.set(0, 1.30, -2.55);
        controls.target.set(0, 0.98, 0);
      }
      controls.update();
    });
  });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'SELECT') {
      e.preventDefault();
      btnPlayPause.click();
    }
  });

  await equipHoldable('thompson_smg');
  renderAnimButtons();
  syncSlidersFromRig();

  // Expose debug handle cleanly for headless verification
  (window as unknown as { __playerStudio?: Record<string, unknown> }).__playerStudio = {
    setItem: (id: string) => { holdSel.value = id; return equipHoldable(id); },
    setAnim: (k: string) => {
      currentAnimKey = k;
      renderAnimButtons();
      if (!overrideActive) {
        soldier.animateStudioPreview(0.016, currentAnimKey, { grip: currentGrip, flashlightOn: chkTorch.checked });
        syncSlidersFromRig();
      }
    },
    setOverride: (p: [number, number, number], rDeg: [number, number, number], s: number) => {
      posX.value = String(p[0]); posY.value = String(p[1]); posZ.value = String(p[2]);
      rotX.value = String(rDeg[0]); rotY.value = String(rDeg[1]); rotZ.value = String(rDeg[2]);
      itemScale.value = String(s);
      applySlidersToRig();
    }
  };

  let lastT = performance.now();
  const loop = () => {
    requestAnimationFrame(loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastT) / 1000);
    lastT = now;

    soldier.animateStudioPreview(dt, currentAnimKey, {
      grip: currentGrip,
      paused,
      scrubFrac: useScrub ? Number(rngScrub.value) / 100 : null,
      timeScale: Number(rngSpeed.value),
      flashlightOn: chkTorch.checked
    });

    controls.update();
    renderer.render(scene, camera);
  };
  loop();
}

initPlayerStudio();
