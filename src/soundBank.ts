const SOUND_PATHS = {
  gun_shoot_light: './sounds/gun_shoot_light.mp3',
  gun_shoot_heavy: './sounds/gun_shoot_heavy.mp3',
  sword_slash: './sounds/sword_slash.mp3',
  zombie_death: './sounds/zombie_death.mp3',
  zombie_scream: './sounds/zombie_scream.mp3',
  zombie_sound: './sounds/zombie_sound.mp3'
} as const;

export type SoundEffectKey = keyof typeof SOUND_PATHS;

/** Loads and plays the user's real MP3 sound effects cleanly through the game's AudioContext & masterGain. */
export class GameSoundBank {
  private buffers = new Map<SoundEffectKey, AudioBuffer>();
  private loadingPromise: Promise<void> | null = null;
  private lastPlayedMs: Record<SoundEffectKey, number> = {
    gun_shoot_light: 0,
    gun_shoot_heavy: 0,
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
          const res = await fetch(SOUND_PATHS[key], { cache: 'no-store' });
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
    opts?: { gain?: number; rate?: number; minIntervalMs?: number; offsetSec?: number; maxDurationSec?: number }
  ): boolean {
    if (!this.loadingPromise) {
      this.preload(ctx);
    }
    const buf = this.buffers.get(key);
    if (!buf) {
      void this.preload(ctx).then(() => {
        const loaded = this.buffers.get(key);
        if (loaded) this.play(ctx, dest, key, opts);
      });
      return true;
    }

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
    const offsetSec = Math.max(0, Math.min(buf.duration - 0.02, opts?.offsetSec ?? 0));
    const targetGain = opts?.gain ?? 0.6;
    if (opts?.maxDurationSec && opts.maxDurationSec > 0) {
      const dur = Math.min(opts.maxDurationSec, Math.max(0.03, (buf.duration - offsetSec) / (opts?.rate ?? 1)));
      const fadeStart = startTime + Math.max(0.015, dur - 0.022);
      g.gain.setValueAtTime(targetGain, startTime);
      g.gain.setValueAtTime(targetGain, fadeStart);
      g.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
      src.start(startTime, offsetSec);
      src.stop(startTime + dur + 0.005);
    } else {
      src.start(startTime, offsetSec);
    }
    return true;
  }
}

export const gameSoundBank = new GameSoundBank();
