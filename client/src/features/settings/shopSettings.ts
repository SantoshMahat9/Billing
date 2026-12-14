import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import type { ShopSettings } from '../../types';

// Receipts and messages need the shop name and paper width. They are fetched
// once and reused, and fetched again after the settings are saved.
let cached: Promise<ShopSettings> | null = null;

export function loadShopSettings(): Promise<ShopSettings> {
  cached ??= api<{ settings: ShopSettings }>('/settings').then(
    ({ settings }) => settings,
    (error) => {
      cached = null;
      throw error;
    },
  );
  return cached;
}

export function setShopSettings(settings: ShopSettings) {
  cached = Promise.resolve(settings);
}

export function useShopSettings(): ShopSettings | null {
  const [settings, setSettings] = useState<ShopSettings | null>(null);
  useEffect(() => {
    let live = true;
    loadShopSettings()
      .then((s) => live && setSettings(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return settings;
}
