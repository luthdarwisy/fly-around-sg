export type QualityTierPref = 'auto' | 'high' | 'balanced' | 'lite';

export interface UserPrefsV1 {
  version: 1;
  quality: QualityTierPref;
  soundEnabled: boolean;
  soundVolume: number;
}

const PREFS_KEY = 'fly-around-sg:v1:prefs';
const LEGACY_QUALITY_KEY = 'sg-quality-tier';

const DEFAULT_PREFS: UserPrefsV1 = {
  version: 1,
  quality: 'auto',
  soundEnabled: false,
  soundVolume: 0.55,
};

function isQualityTier(val: unknown): val is QualityTierPref {
  return val === 'auto' || val === 'high' || val === 'balanced' || val === 'lite';
}

/**
 * Safely reads versioned preferences from localStorage with schema validation
 * and graceful fallback (never throws in private/incognito browsing).
 */
export function readUserPrefs(): UserPrefsV1 {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const rec = parsed as Record<string, unknown>;
        return {
          version: 1,
          quality: isQualityTier(rec.quality) ? rec.quality : DEFAULT_PREFS.quality,
          soundEnabled:
            typeof rec.soundEnabled === 'boolean' ? rec.soundEnabled : DEFAULT_PREFS.soundEnabled,
          soundVolume:
            typeof rec.soundVolume === 'number' && Number.isFinite(rec.soundVolume)
              ? Math.max(0, Math.min(1, rec.soundVolume))
              : DEFAULT_PREFS.soundVolume,
        };
      }
    }

    // One-time read migration from pre-v1 quality preference key
    const legacyQuality = localStorage.getItem(LEGACY_QUALITY_KEY);
    if (isQualityTier(legacyQuality)) {
      return { ...DEFAULT_PREFS, quality: legacyQuality };
    }
  } catch {
    return { ...DEFAULT_PREFS };
  }
  return { ...DEFAULT_PREFS };
}

/**
 * Persists a partial update into the versioned preferences record.
 */
export function writeUserPrefs(patch: Partial<Omit<UserPrefsV1, 'version'>>): UserPrefsV1 {
  const next: UserPrefsV1 = {
    ...readUserPrefs(),
    ...patch,
    version: 1,
  };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota or private-mode restrictions
  }
  return next;
}
