export interface CrazyGamesGameSettings {
  disableChat?: boolean;
  muteAudio?: boolean;
}

interface CrazyGamesSdkV3 {
  environment?: string;
  init: () => Promise<void>;
  game?: {
    settings?: CrazyGamesGameSettings;
    addSettingsChangeListener?: (listener: (newSettings: CrazyGamesGameSettings) => void) => void;
    removeSettingsChangeListener?: (listener: (newSettings: CrazyGamesGameSettings) => void) => void;
  };
}

declare global {
  interface Window {
    CrazyGames?: {
      SDK?: CrazyGamesSdkV3;
    };
  }
}

/**
 * Integrates ONLY CrazyGames HTML5 SDK v3 `muteAudio` setting + change listener (`window.CrazyGames.SDK.game`).
 * Respects `?muteAudio=true` locally and safely no-ops if running outside CrazyGames or offline.
 */
export function initCrazyGamesAudioMute(onMuteChange: (muted: boolean) => void): () => void {
  const queryForceMute =
    new URLSearchParams(window.location.search).get('muteAudio')?.toLowerCase() === 'true';

  if (queryForceMute) {
    onMuteChange(true);
  }

  const sdk = window.CrazyGames?.SDK;
  if (!sdk || typeof sdk.init !== 'function') {
    return () => {};
  }

  let disposed = false;
  let listenerAttached = false;

  const listener = (newSettings: CrazyGamesGameSettings) => {
    onMuteChange(Boolean(newSettings?.muteAudio) || queryForceMute);
  };

  void (async () => {
    try {
      await sdk.init();
      if (disposed || sdk.environment === 'disabled') return;
      onMuteChange(Boolean(sdk.game?.settings?.muteAudio) || queryForceMute);
      if (sdk.game?.addSettingsChangeListener) {
        sdk.game.addSettingsChangeListener(listener);
        listenerAttached = true;
      }
    } catch {
      // Safe fallback when SDK script cannot connect outside CrazyGames
    }
  })();

  return () => {
    disposed = true;
    if (listenerAttached && sdk.game?.removeSettingsChangeListener) {
      try {
        sdk.game.removeSettingsChangeListener(listener);
      } catch {
        // Ignore teardown errors
      }
      listenerAttached = false;
    }
  };
}
