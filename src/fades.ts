import { z } from 'zod'
import { libreGet } from './libretime.js'

// Fallback used by the LibreTime legacy UI when the preference is unset
// (Application_Model_Preference::GetDefaultFadeIn / GetDefaultFadeOut).
const LEGACY_DEFAULT_FADE_SECONDS = 0.5

const PreferenceSchema = z.object({
  key: z.string().nullable(),
  value: z.string().nullable(),
  user: z.number().nullable(),
}).passthrough()

/**
 * Converts a fade duration in seconds to the "HH:MM:SS.ffffff" time format
 * expected by the fade_in / fade_out fields of schedule and playlist items.
 */
export function secondsToTime(seconds: number): string {
  const micros = Math.round(seconds * 1_000_000)
  const h = Math.floor(micros / 3_600_000_000)
  const m = Math.floor((micros % 3_600_000_000) / 60_000_000)
  const s = Math.floor((micros % 60_000_000) / 1_000_000)
  const frac = micros % 1_000_000
  const pad = (n: number, len = 2) => String(n).padStart(len, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(frac, 6)}`
}

/**
 * Reads the station default track fades (default_fade_in / default_fade_out
 * preferences, in seconds), the same values the LibreTime UI applies.
 *
 * Never send NULL fades to the API: it stores them as-is, the legacy
 * scheduler copies playlist fades into the schedule unchanged, and a single
 * NULL fade in the schedule makes LibreTime playout fail to load the whole
 * schedule (dead air).
 */
export async function getDefaultFades(): Promise<{ fade_in: string, fade_out: string }> {
  const prefs = z.array(PreferenceSchema).parse(await libreGet('/api/v2/preferences'))

  const read = (key: string): number => {
    const raw = prefs.find((p) => p.key === key && p.user === null)?.value
    const value = raw ? parseFloat(raw) : NaN
    return Number.isFinite(value) && value >= 0 ? value : LEGACY_DEFAULT_FADE_SECONDS
  }

  return {
    fade_in: secondsToTime(read('default_fade_in')),
    fade_out: secondsToTime(read('default_fade_out')),
  }
}
