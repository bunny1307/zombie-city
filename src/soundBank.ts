const SOUND_PATHS = {
  gun_shoot: '/sounds/gun_shoot.mp3',
  sword_slash: '/sounds/sword_slash.mp3',
  zombie_death: '/sounds/zombie_death.mp3',
  zombie_scream: '/sounds/zombie_scream.mp3',
  zombie_sound: '/sounds/zombie_sound.mp3'
} as const;

export type SoundEffectKey = keyof typeof SOUND_PATHS;

/** Loads and plays the user's real MP3 sound effects cleanly through the game's AudioContext & masterGain. */
export class GameSoundBank {
  private buffers = new Map<SoundEffectKey, AudioBuffer>();
  private loadingPromise: Promise<void> | null = null;
  private lastPlayedMs: Record<SoundEffectKey, number> = {
    gun_shoot: 0,
    sword_slash: 0,
    zombie_death: 0,
    zombie_scream: 0,
    zombie_sound: 0
  };

  preload(ctx: AudioContext) {
    if (this.loadingPromise) return this.loadingPromise;
    this.loadingPromise = Promise.all(
      (Object.keys(SOUND_PATHS) as SoundEffectKey[]).map(async (key) => {
        try {
          const res = await fetch(SOUND_PATHS[key]);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(arr);
          this.buffers.set(key, decoded);
        } catch {
          // Non-fatal fallback if browser blocks or offline
        }
      })
    ).then(() => {});
    return this.loadingPromise;
  }

  play(
    ctx: AudioContext,
    dest: AudioNode,
    key: SoundEffectKey,
    opts?: { gain?: number; rate?: number; minIntervalMs?: number; maxDurationSec?: number }
  ): boolean {
    if (!this.loadingPromise) {
      this.preload(ctx);
    }
    const buf = this.buffers.get(key);
    if (!buf) return false;

    const nowMs = performance.now();
    const cooldown = opts?.minIntervalMs ?? 0;
    if (cooldown > 0 && nowMs - this.lastPlayedMs[key] < cooldown) {
      return true;
    }
    this.lastPlayedMs[key] = nowMs;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts?.rate ?? 1;

    const g = ctx.createGain();
    g.gain.value = opts?.gain ?? 0.6;
    src.connect(g);
    g.connect(dest);

    const startTime = ctx.currentTime;
    src.start(startTime);
    if (opts?.maxDurationSec && opts.maxDurationSec > 0) {
      src.stop(startTime + opts.maxDurationSec);
    }
    return true;
  }
}

export const gameSoundBank = new GameSoundBank();
