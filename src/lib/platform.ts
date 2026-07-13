// Platform detection via @tauri-apps/plugin-os.
// platform() is sync (injected at startup), safe to call at module load.
import { platform } from '@tauri-apps/plugin-os';

let cachedPlatform: string | null = null;

export function getPlatform(): string {
  if (cachedPlatform === null) {
    try {
      cachedPlatform = platform();
    } catch {
      // Outside Tauri (vite dev in plain browser) — assume desktop
      cachedPlatform = 'windows';
    }
  }
  return cachedPlatform;
}

export const isMobile = (): boolean => {
  const p = getPlatform();
  return p === 'android' || p === 'ios';
};

export const isDesktop = (): boolean => !isMobile();
