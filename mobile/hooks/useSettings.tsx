import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiClient } from '../services/api';
import { defaultSettings, getDeviceId, loadSettings, saveSettings } from '../services/storage';
import type { Settings } from '../types/app';

interface Ctx {
  settings: Settings;
  loaded: boolean;
  update: (patch: Partial<Settings>) => Promise<void>;
  api: ApiClient;
}

const SettingsContext = createContext<Ctx | null>(null);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef(settings);
  ref.current = settings;

  useEffect(() => {
    void loadSettings().then((s) => {
      setSettings(s);
      setLoaded(true);
    });
  }, []);

  const update = useCallback(async (patch: Partial<Settings>) => {
    const next = { ...ref.current, ...patch };
    setSettings(next);
    await saveSettings(next);
  }, []);

  const api = useMemo(() => new ApiClient({ getBaseUrl: () => ref.current.apiUrl, getDeviceId }), []);
  const value = useMemo(() => ({ settings, loaded, update, api }), [settings, loaded, update, api]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): Ctx {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings fora do SettingsProvider');
  return ctx;
}
