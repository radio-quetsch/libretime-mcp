import { describe, it, expect, vi, beforeEach } from 'vitest'
import { register } from '../../../src/tools/playlists/add_to_playlist.js'
import { createTestClient, parseResult, jsonResponse } from '../../helpers.js'

const PREFERENCES = [
  { id: 1, key: 'default_fade_in', value: '0', user: null },
  { id: 2, key: 'default_fade_out', value: '0.1', user: null },
]

/** Answers the preferences GET and echoes the POST body back as the created content. */
function mockLibreTime() {
  return vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(init.body as string)
      return Promise.resolve(jsonResponse({
        id: 9, block: null, cue_out: null, length: null, played: null, offset: 0, ...body,
      }))
    }
    if (new URL(url).pathname === '/api/v2/preferences') return Promise.resolve(jsonResponse(PREFERENCES))
    return Promise.resolve(jsonResponse({}, false))
  })
}

beforeEach(() => {
  vi.restoreAllMocks()
})

describe('add_to_playlist', () => {
  it('sends the station default fades, never NULL', async () => {
    const mockFetch = mockLibreTime()
    vi.stubGlobal('fetch', mockFetch)
    const client = await createTestClient(register)

    const result = await client.callTool({
      name: 'add_to_playlist',
      arguments: { playlist_id: 5, file_id: 100 },
    })

    const post = mockFetch.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === 'POST')
    const body = JSON.parse((post![1] as RequestInit).body as string)
    expect(body.fade_in).toBe('00:00:00.000000')
    expect(body.fade_out).toBe('00:00:00.100000')
    expect((parseResult(result) as { status: string }).status).toBe('added')
  })
})
