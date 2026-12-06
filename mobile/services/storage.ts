import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import type { HistoryItem, Settings } from '../types/app';

// AsyncStorage guarda apenas metadados pequenos (JSON). Os vídeos ficam em arquivos no aparelho.
const KEYS = { history: 'vd.history.v1', settings: 'vd.settings.v1', deviceId: 'vd.deviceId.v1' } as const;
const MAX_HISTORY = 200;

export const defaultSettings: Settings = {
  apiUrl: process.env.EXPO_PUBLIC_API_URL ?? '',
  autoPaste: false,
  autoSaveToGallery: false,
  syncHistory: false,
};

export async function getDeviceId(): Promise<string> {
  const existing = await AsyncStorage.getItem(KEYS.deviceId);
  if (existing && /^[A-Za-z0-9-]{16,64}$/.test(existing)) return existing;
  const id = Crypto.randomUUID();
  await AsyncStorage.setItem(KEYS.deviceId, id);
  return id;
}

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.settings);
    if (!raw) return { ...defaultSettings };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    return {
      apiUrl: typeof parsed.apiUrl === 'string' && parsed.apiUrl ? parsed.apiUrl : defaultSettings.apiUrl,
      autoPaste: parsed.autoPaste === true,
      autoSaveToGallery: parsed.autoSaveToGallery === true,
      syncHistory: parsed.syncHistory === true,
    };
  } catch {
    return { ...defaultSettings };
  }
}

export async function saveSettings(s: Settings): Promise<void> {
  await AsyncStorage.setItem(KEYS.settings, JSON.stringify(s));
}

export async function loadHistory(): Promise<HistoryItem[]> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.history);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as HistoryItem[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function saveHistory(items: HistoryItem[]): Promise<void> {
  const sorted = [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_HISTORY);
  await AsyncStorage.setItem(KEYS.history, JSON.stringify(sorted));
}
