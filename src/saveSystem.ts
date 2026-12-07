export const GAME_SAVE_KEY = 'zombie_city_game_state_v1';

export interface SavedInventorySlot {
  templateId: string;
  count: number;
  clip: number;
  maxClip: number;
  infiniteAmmo?: boolean;
}

export interface SavedLevelCompleteBreakdown {
  completedLevel: number;
  nextLevel: number;
  earned: number;
  timeBonus: number;
  pacifistBonus: number;
  coinReward: number;
  isVictory: boolean;
}

export interface SavedCoinSpot {
  x: number;
  y: number;
  z: number;
  amount: number;
}

export interface SavedGameState {
  v: 1;
  savedAt: number;
  player: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    isFirstPerson: boolean;
    isCrouching: boolean;
    flashlightOn: boolean;
    isDead: boolean;
  };
  inventory: {
    activeSlot: number;
    slots: (SavedInventorySlot | null)[];
    health: number;
    maxHealth: number;
    stamina: number;
    energy: number;
    maxEnergy: number;
    zeroEnergyTimer: number;
    coins: number;
    ammoCapacityMultiplier: number;
    upgradeLevels: { health: number; energy: number; ammo: number };
  };
  horror: {
    hasLensEquipped: boolean;
    lensRemainingSec: number;
  };
  zombie: {
    currentDemonLevel: number;
    allDemonsDefeated: boolean;
    awaitingNextLevelConfirm: boolean;
    lastCompleteBreakdown: SavedLevelCompleteBreakdown | null;
    score: number;
    levelStartScore: number;
    levelScores: number[];
    citizenKillCount: number;
    levelCitizenKills: number;
    levelCitizenPenalty: number;
    levelElapsedSec: number;
    killedProtectorsThisLevel: number;
    protectorBonusAwarded: boolean;
    ruinPos: { x: number; y: number; z: number } | null;
    activeDemonHp: number | null;
    remainingCoins: SavedCoinSpot[] | null;
  };
}

export function loadSavedGameState(): SavedGameState | null {
  try {
    const raw = window.localStorage.getItem(GAME_SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedGameState> | null;
    if (!parsed || parsed.v !== 1 || !parsed.player || !parsed.inventory || !parsed.zombie) {
      return null;
    }
    if (
      !Number.isFinite(parsed.player.x) ||
      !Number.isFinite(parsed.player.y) ||
      !Number.isFinite(parsed.player.z) ||
      !Number.isFinite(parsed.zombie.currentDemonLevel)
    ) {
      return null;
    }
    return parsed as SavedGameState;
  } catch {
    return null;
  }
}

export function saveGameState(state: SavedGameState): void {
  try {
    window.localStorage.setItem(GAME_SAVE_KEY, JSON.stringify(state));
  } catch {
    // Gracefully ignore storage quota / restricted iframe storage errors
  }
}

export function clearSavedGameState(): void {
  try {
    window.localStorage.removeItem(GAME_SAVE_KEY);
  } catch {
    // Ignore
  }
}
