import { initCrazyGamesAudioMute } from './crazyGamesAudio.ts';

export interface ControlSensitivitySettings {
  mouseSensitivity: number; // 0.2 .. 3.0 (multiplier on base 0.0021)
  touchSensitivity: number; // 0.2 .. 3.0 (multiplier on touch look radians/px)
  adsMultiplier: number; // 0.2 .. 1.2
  keyboardTurnSpeed: number; // 0.5 .. 2.5
  invertY: boolean;
  touchControlsMode: 'auto' | 'on' | 'off';
  soundVolume: number; // 0 .. 100 (%)
  isMuted: boolean;
  brightnessPct: number; // 0 .. 100 (50% = neutral 1.00x, 0% = 0.80x [-20%], 100% = 1.20x [+20%])
}

export interface TouchActionHooks {
  onFireStart: () => void;
  onFireEnd: () => void;
  onAimToggle: () => void;
  onReload: () => void;
  onJump: () => void;
  onCrouchToggle: () => void;
  onCameraToggle: () => void;
  onFlashlightToggle: () => void;
  onLookDelta: (dxRad: number, dyRad: number) => void;
  onAudioChange?: (gain: number) => void;
}

const STORAGE_KEY = 'zombie_city_controls_v1';

const DEFAULT_SETTINGS: ControlSensitivitySettings = {
  mouseSensitivity: 1.0,
  touchSensitivity: 1.2,
  adsMultiplier: 0.55,
  keyboardTurnSpeed: 1.0,
  invertY: false,
  touchControlsMode: 'off',
  soundVolume: 85,
  isMuted: false,
  brightnessPct: 50
};

/**
 * Manages Mouse, Keyboard, ADS, and Touch-screen rotation/movement sensitivity,
 * persists user preferences to localStorage, provides a collapsible Settings UI ([O]),
 * and renders responsive multi-touch virtual joystick + look-pad controls when needed.
 */
export class ControlsSettingsManager {
  settings: ControlSensitivitySettings;
  isSettingsOpen = false;
  onSettingsClosed?: () => void;

  // Virtual touch joystick output (-1..+1) & sprint threshold
  moveX = 0;
  moveZ = 0;
  touchSprint = false;

  private canvas: HTMLElement;
  private hooks: TouchActionHooks;

  private panelEl: HTMLElement | null = null;
  private syncPanelUiFn: (() => void) | null = null;
  private sdkMuteAudio = false;
  private disposeSdkMuteListener: (() => void) | null = null;

  constructor(canvas: HTMLElement, hooks: TouchActionHooks) {
    this.canvas = canvas;
    this.hooks = hooks;
    this.settings = this.loadSettings();

    this.buildSettingsUI();
    this.applyBrightness();
    this.disposeSdkMuteListener = initCrazyGamesAudioMute((muted) => this.setSdkMuteAudio(muted));
    window.addEventListener('pagehide', () => this.disposeSdkMuteListener?.(), { once: true });
    this.notifyAudioChanged();
  }

  setSdkMuteAudio(muted: boolean) {
    if (this.sdkMuteAudio === muted) return;
    this.sdkMuteAudio = muted;
    this.notifyAudioChanged();
    this.syncPanelUiFn?.();
  }

  getEffectiveMasterVolume(): number {
    if (this.sdkMuteAudio || this.settings.isMuted) return 0;
    return Math.max(0, Math.min(1, this.settings.soundVolume / 100));
  }

  toggleMute(force?: boolean) {
    if (this.sdkMuteAudio) {
      // CrazyGames SDK muteAudio takes priority over in-game audio toggle
      this.notifyAudioChanged();
      this.syncPanelUiFn?.();
      return;
    }
    this.settings.isMuted = force !== undefined ? force : !this.settings.isMuted;
    this.saveSettings();
    this.notifyAudioChanged();
    this.syncPanelUiFn?.();
  }

  private notifyAudioChanged() {
    const vol = this.getEffectiveMasterVolume();
    this.hooks.onAudioChange?.(vol);
  }

  private applyBrightness() {
    // 0% -> 0.80 (-20%), 50% -> 1.00 (baseline), 100% -> 1.20 (+20%, never full daytime)
    const clamped = Math.max(0, Math.min(100, this.settings.brightnessPct));
    const factor = 0.8 + (clamped / 100) * 0.4;
    (this.canvas as HTMLElement).style.filter = `brightness(${factor.toFixed(3)})`;
  }

  private loadSettings(): ControlSensitivitySettings {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  private saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings));
    } catch {
      // Ignore storage quota errors
    }
  }

  getEffectiveMouseSensitivity(isAiming: boolean): number {
    const base = 0.0021 * this.settings.mouseSensitivity;
    return isAiming ? base * this.settings.adsMultiplier : base;
  }

  getEffectiveTouchSensitivity(isAiming: boolean): number {
    const base = 0.0042 * this.settings.touchSensitivity;
    return isAiming ? base * this.settings.adsMultiplier : base;
  }

  getKeyboardYawSpeed(): number {
    return 2.1 * this.settings.keyboardTurnSpeed;
  }

  getKeyboardPitchSpeed(): number {
    return 1.5 * this.settings.keyboardTurnSpeed;
  }

  getYSign(): number {
    return this.settings.invertY ? -1 : 1;
  }

  toggleSettingsPanel(force?: boolean) {
    const next = force !== undefined ? force : !this.isSettingsOpen;
    this.isSettingsOpen = next;
    if (this.panelEl) {
      this.panelEl.style.display = this.isSettingsOpen ? 'flex' : 'none';
    }
    if (this.isSettingsOpen && document.pointerLockElement === this.canvas) {
      document.exitPointerLock();
    }
    if (!this.isSettingsOpen) {
      this.onSettingsClosed?.();
    }
  }

  private buildSettingsUI() {
    const panel = document.getElementById('retro-settings-overlay');
    if (!panel) return;
    panel.addEventListener('mousedown', (e) => e.stopPropagation());
    this.panelEl = panel;

    const mutePanelBtn = document.getElementById('audioToggleBtn') as HTMLButtonElement;
    const audioIcon = document.getElementById('audioIcon') as HTMLElement;
    const audioText = document.getElementById('audioText') as HTMLElement;
    const volInp = document.getElementById('soundVolume') as HTMLInputElement;
    const brightInp = document.getElementById('nightBrightness') as HTMLInputElement;
    const mouseInp = document.getElementById('mouseSens') as HTMLInputElement | null;
    const touchInp = document.getElementById('touchSens') as HTMLInputElement | null;
    const adsInp = document.getElementById('adsMultiplier') as HTMLInputElement | null;
    const keyInp = document.getElementById('arrowSpeed') as HTMLInputElement | null;
    const invInp = document.getElementById('invertY') as HTMLInputElement | null;
    const modeSel = document.getElementById('touchControls') as HTMLSelectElement | null;

    const syncUi = () => {
      volInp.value = String(this.settings.soundVolume);
      brightInp.value = String(this.settings.brightnessPct);
      if (mouseInp) mouseInp.value = String(this.settings.mouseSensitivity);
      if (touchInp) touchInp.value = String(this.settings.touchSensitivity);
      if (adsInp) adsInp.value = String(this.settings.adsMultiplier);
      if (keyInp) keyInp.value = String(this.settings.keyboardTurnSpeed);
      if (invInp) invInp.checked = this.settings.invertY;
      if (modeSel) modeSel.value = this.settings.touchControlsMode;

      const setTxt = (id: string, txt: string) => {
        const el = document.getElementById(id);
        if (el) el.innerText = txt;
      };
      const effectivelyMuted = this.sdkMuteAudio || this.settings.isMuted;
      mutePanelBtn?.classList.toggle('muted', effectivelyMuted);
      if (mutePanelBtn) mutePanelBtn.disabled = this.sdkMuteAudio;
      if (audioIcon) audioIcon.textContent = effectivelyMuted ? '[MUTE]' : '[VOL]';
      if (audioText) {
        audioText.textContent = this.sdkMuteAudio
          ? 'Muted (CrazyGames)'
          : this.settings.isMuted
            ? 'Muted (Click to Unmute)'
            : 'Unmuted (Click to Mute)';
      }
      setTxt('soundVolumeVal', `${Math.round(this.settings.soundVolume)}%`);
      const deltaPct = Math.round((this.settings.brightnessPct - 50) * 0.4);
      setTxt('nightBrightnessVal', `${Math.round(this.settings.brightnessPct)}% (${deltaPct >= 0 ? '+' : ''}${deltaPct}%)`);
      setTxt('mouseSensVal', `${this.settings.mouseSensitivity.toFixed(2)}x`);
      setTxt('touchSensVal', `${this.settings.touchSensitivity.toFixed(2)}x`);
      setTxt('adsMultiplierVal', `${this.settings.adsMultiplier.toFixed(2)}x`);
      setTxt('arrowSpeedVal', `${this.settings.keyboardTurnSpeed.toFixed(1)}x`);
    };
    this.syncPanelUiFn = syncUi;
    syncUi();

    mutePanelBtn?.addEventListener('click', () => this.toggleMute());
    volInp?.addEventListener('input', () => {
      this.settings.soundVolume = Number(volInp.value);
      if (this.settings.soundVolume > 0 && this.settings.isMuted && !this.sdkMuteAudio) {
        this.settings.isMuted = false;
      }
      this.saveSettings();
      this.notifyAudioChanged();
      syncUi();
    });
    brightInp?.addEventListener('input', () => {
      this.settings.brightnessPct = Number(brightInp.value);
      this.saveSettings();
      this.applyBrightness();
      syncUi();
    });

    mouseInp?.addEventListener('input', () => {
      this.settings.mouseSensitivity = Number(mouseInp.value);
      this.saveSettings();
      syncUi();
    });
    touchInp?.addEventListener('input', () => {
      this.settings.touchSensitivity = Number(touchInp.value);
      this.saveSettings();
      syncUi();
    });
    adsInp?.addEventListener('input', () => {
      this.settings.adsMultiplier = Number(adsInp.value);
      this.saveSettings();
      syncUi();
    });
    keyInp?.addEventListener('input', () => {
      this.settings.keyboardTurnSpeed = Number(keyInp.value);
      this.saveSettings();
      syncUi();
    });
    invInp?.addEventListener('change', () => {
      this.settings.invertY = invInp.checked;
      this.saveSettings();
    });
    modeSel?.addEventListener('change', () => {
      this.settings.touchControlsMode = modeSel.value as ControlSensitivitySettings['touchControlsMode'];
      this.saveSettings();
    });

    document.getElementById('btn-settings-reset')?.addEventListener('click', () => {
      this.settings = { ...DEFAULT_SETTINGS };
      this.saveSettings();
      this.applyBrightness();
      this.notifyAudioChanged();
      syncUi();
    });
    document.getElementById('btn-settings-close')?.addEventListener('click', () => this.toggleSettingsPanel(false));
    document.getElementById('btn-settings-apply')?.addEventListener('click', () => this.toggleSettingsPanel(false));
  }
}
