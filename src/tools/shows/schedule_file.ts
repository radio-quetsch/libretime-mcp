import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { libreGet, librePost } from '../../libretime.js'
import { toolText } from '../../tool-response.js'
import { ScheduleItemSchema, ShowInstanceSchema } from './types.js'
import { LibreFileSchema } from '../files/types.js'

// Fallback used by the LibreTime legacy UI when the preference is unset
// (Application_Model_Preference::GetDefaultFadeIn / GetDefaultFadeOut).
const LEGACY_DEFAULT_FADE_SECONDS = 0.5

// LibreTime position_status values (see PositionStatusEnum in schema.yml)
const POSITION_STATUS_INSIDE = 1
const POSITION_STATUS_BOUNDARY = 2

const PreferenceSchema = z.object({
  key: z.string().nullable(),
  value: z.string().nullable(),
  user: z.number().nullable(),
}).passthrough()

// LibreTime duration format: "H:MM:SS.ffffff" → milliseconds
function parseDurationMs(length: string | null): number | null {
  if (!length) return null
  const match = length.match(/^(\d+):(\d{2}):(\d{2})\.(\d+)$/)
  if (!match) return null
  const [, h, m, s, frac] = match
  const ms = Math.round(parseInt(frac.padEnd(3, '0').slice(0, 3)))
  return (parseInt(h) * 3600 + parseInt(m) * 60 + parseInt(s)) * 1000 + ms
}

/**
 * Converts a fade duration in seconds to the "HH:MM:SS.ffffff" time format
 * expected by the schedule fade_in / fade_out fields.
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
 * preferences, in seconds), the same values the LibreTime UI applies when
 * scheduling. The API leaves fades NULL when they are omitted, and NULL fades
 * make LibreTime playout fail to load the whole schedule.
 */
async function getDefaultFades(): Promise<{ fade_in: string, fade_out: string }> {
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

export function register(server: McpServer) {
  server.tool(
    'schedule_file',
    'Schedule an uploaded file into a show instance at a specific time. ' +
    'Fetches the file duration automatically to calculate the end time, and applies ' +
    'the station default fades like the LibreTime UI does. ' +
    'Use get_show_instances to find the instance ID for the show slot you want to fill.',
    {
      instance_id: z.number().describe('Show instance ID to schedule into'),
      file_id: z.number().describe('ID of the uploaded file to schedule'),
      starts_at: z.string().describe('ISO 8601 datetime for when the file should start playing'),
      position: z.number().optional().describe('Position in the show queue (defaults to 0)'),
    },
    async ({ instance_id, file_id, starts_at, position = 0 }) => {
      const [fileRaw, instanceRaw, fades] = await Promise.all([
        libreGet(`/api/v2/files/${file_id}`),
        libreGet(`/api/v2/show-instances/${instance_id}`),
        getDefaultFades(),
      ])

      // File duration gives ends_at and cue_out
      const file = LibreFileSchema.passthrough().parse(fileRaw)
      const length = (file as Record<string, unknown>).length as string | null

      const durationMs = parseDurationMs(length)
      if (!durationMs) {
        return toolText({
          status: 'error',
          reason: `Could not determine file duration (length: ${length ?? 'null'}). ` +
            'The file may still be processing — check import_status and try again.',
        })
      }

      const startsDate = new Date(starts_at)
      const endsDate = new Date(startsDate.getTime() + durationMs)
      const ends_at = endsDate.toISOString()
      const cue_out = length!

      // The item must start inside the show; it may overrun the show end
      const instance = ShowInstanceSchema.parse(instanceRaw)
      const showStart = new Date(instance.starts_at)
      const showEnd = new Date(instance.ends_at)
      if (startsDate < showStart || startsDate >= showEnd) {
        return toolText({
          status: 'error',
          reason: `starts_at ${starts_at} is outside show instance ${instance_id} ` +
            `(${instance.starts_at} → ${instance.ends_at}).`,
        })
      }
      const position_status = endsDate <= showEnd ? POSITION_STATUS_INSIDE : POSITION_STATUS_BOUNDARY

      const raw = await librePost('/api/v2/schedule', {
        instance: instance_id,
        file: file_id,
        starts_at,
        ends_at,
        cue_in: '0:00:00.000000',
        cue_out,
        fade_in: fades.fade_in,
        fade_out: fades.fade_out,
        position,
        position_status,
        broadcasted: 0,
      })

      const item = ScheduleItemSchema.parse(raw)
      return toolText({ status: 'scheduled', item })
    }
  )
}
