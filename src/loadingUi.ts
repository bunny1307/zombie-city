export function nextAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

export function showLoadingScreen(title: string, pct: number, assetText: string) {
  const screen = document.getElementById('game-loading-screen');
  const titleEl = document.getElementById('loading-title');
  if (screen) {
    screen.style.display = 'flex';
    screen.style.opacity = '1';
  }
  if (titleEl && title) {
    titleEl.textContent = title.toUpperCase();
  }
  updateLoadingProgress(pct, assetText);
}

export function updateLoadingProgress(pct: number, assetText: string) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const bar = document.getElementById('loading-bar-fill');
  const pctEl = document.getElementById('loading-pct');
  const txtEl = document.getElementById('loading-asset-text');
  if (bar) bar.style.width = `${clamped}%`;
  if (pctEl) pctEl.innerText = `${clamped}%`;
  if (txtEl) txtEl.innerText = assetText;
}

export async function hideLoadingScreen() {
  const screen = document.getElementById('game-loading-screen');
  if (!screen) return;
  updateLoadingProgress(100, 'Deployment ready!');
  await new Promise((r) => setTimeout(r, 150));
  screen.style.opacity = '0';
  await new Promise((r) => setTimeout(r, 320));
  screen.style.display = 'none';
}
