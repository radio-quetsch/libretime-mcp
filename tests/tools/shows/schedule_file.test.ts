import { describe, it, expect, vi, beforeEach } from 'vitest'
import { register } from '../../../src/tools/shows/schedule_file.js'
import { secondsToTime } from '../../../src/fades.js'
import { createTestClient, parseResult, jsonResponse } from '../../helpers.js'

const FILE = {
  id: 100, name: 'track.mp3', track_title: 'Track', artist_name: null, album_title: null,
  genre: null, length: '0:03:00.500000', mime: 'audio/mp3', import_status: 0,
  created_at: null, last_played_at: null,
}

const INSTANCE = {
  id: 7, starts_at: '2026-12-07T22:00:00Z', ends_at: '2026-12-07T23:00:00Z',
  filled_time: null, description: null, modified: false, auto_playlist_built: false,
  show: 3, instance: null,
}

const PREFERENCES = [
  { id: 1, key: 'default_fade_in', value: '0', user: null },
  { id: 2, key: 'default_fade_out', value: '0.1', user: null },
  { id: 3, key: 'default_fade_out', value: '9', user: 4 },
]

/** Routes mocked GET requests by path and echoes the POST body back as the created item. */
function mockLibreTime(preferences: unknown[] = PREFERENCES) {
  return vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    const path = new URL(url).pathname
    if (init?.method === 'POST') {
      return Promise.resolve(jsonResponse({ id: 1, played: null, ...JSON.parse(init.body as string) }))
    }
    if (path === '/api/v2/files/100') return Promise.resolve(jsonResponse(FILE))
    if (path === '/api/v2/show-instances/7') return Promise.resolve(jsonResponse(INSTANCE))
    if (path === '/api/v2/preferences') return Promise.resolve(jsonResponse(preferences))
    return Promise.resolve(jsonResponse({}, false))
  })
}

function postedBody(mockFetch: ReturnType<typeof vi.fn>) {
  const call = mockFetch.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
  return JSON.parse((call![1] as RequestInit).body as string)
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('secondsToTime', () => {
  it('formats seconds as HH:MM:SS.ffffff', () => {
    expect(secondsToTime(0)).toBe('00:00:00.000000')
    expect(secondsToTime(0.1)).toBe('00:00:00.100000')
    expect(secondsToTime(2.5)).toBe('00:00:02.500000')
    expect(secondsToTime(61.25)).toBe('00:01:01.250000')
  })
})

describe('schedule_file', () => {
  it('applies the station default fades and marks the item inside the show', async () => {
    const mockFetch = mockLibreTime()
    vi.stubGlobal('fetch', mockFetch)
    const client = await createTestClient(register)

    const result = await client.callTool({
      name: 'schedule_file',
      arguments: { instance_id: 7, file_id: 100, starts_at: '2026-12-07T22:00:00Z' },
    })

    expect((parseResult(result) as { status: string }).status).toBe('scheduled')
    const body = postedBody(mockFetch)
    expect(body.fade_in).toBe('00:00:00.000000')
    expect(body.fade_out).toBe('00:00:00.100000')
    expect(body.position_status).toBe(1)
    expect(body.cue_out).toBe('0:03:00.500000')
    expect(body.ends_at).toBe('2026-12-07T22:03:00.500Z')
  })

  it('falls back to the LibreTime UI default fade when the preference is missing', async () => {
    const mockFetch = mockLibreTime([])
    vi.stubGlobal('fetch', mockFetch)
    const client = await createTestClient(register)

    await client.callTool({
      name: 'schedule_file',
      arguments: { instance_id: 7, file_id: 100, starts_at: '2026-12-07T22:10:00Z' },
    })

    const body = postedBody(mockFetch)
    expect(body.fade_in).toBe('00:00:00.500000')
    expect(body.fade_out).toBe('00:00:00.500000')
  })

  it('marks an item that overruns the show end as boundary', async () => {
    const mockFetch = mockLibreTime()
    vi.stubGlobal('fetch', mockFetch)
    const client = await createTestClient(register)

    await client.callTool({
      name: 'schedule_file',
      arguments: { instance_id: 7, file_id: 100, starts_at: '2026-12-07T22:59:00Z' },
    })

    expect(postedBody(mockFetch).position_status).toBe(2)
  })

  it('refuses a start time outside the show instance', async () => {
    const mockFetch = mockLibreTime()
    vi.stubGlobal('fetch', mockFetch)
    const client = await createTestClient(register)

    const result = await client.callTool({
      name: 'schedule_file',
      arguments: { instance_id: 7, file_id: 100, starts_at: '2026-12-07T23:00:00Z' },
    })

    expect((parseResult(result) as { status: string }).status).toBe('error')
    expect(mockFetch.mock.calls.some(([, init]) => (init as RequestInit | undefined)?.method === 'POST')).toBe(false)
  })
})
