import { describe, expect, it } from 'vitest'
import { mcpUrlCandidates } from './mcp-url'

const at = (url: string) => new URL(url)

describe('MCP URL candidates (stable name first, derived from window.location)', () => {
  it('with MOCKBENCH_HOSTNAME set, the stable name comes first and this address second', () => {
    expect(
      mcpUrlCandidates('legion-pc.local', at('http://192.168.1.20:8090/account/tokens')),
    ).toEqual([
      { kind: 'stable', label: 'Stable name', url: 'http://legion-pc.local:8090/api/v1/mcp' },
      {
        kind: 'current',
        label: 'This address (may change)',
        url: 'http://192.168.1.20:8090/api/v1/mcp',
      },
    ])
  })

  it('with the hostname unset, only this address', () => {
    for (const unset of [null, undefined, '', '  ']) {
      expect(mcpUrlCandidates(unset, at('http://192.168.1.20:8090/'))).toEqual([
        {
          kind: 'current',
          label: 'This address (may change)',
          url: 'http://192.168.1.20:8090/api/v1/mcp',
        },
      ])
    }
  })

  it('on port 80 the port is omitted from both URLs', () => {
    expect(mcpUrlCandidates('box.local', at('http://10.0.0.5/')).map((c) => c.url)).toEqual([
      'http://box.local/api/v1/mcp',
      'http://10.0.0.5/api/v1/mcp',
    ])
  })

  it('keeps an explicit port and the page scheme', () => {
    expect(mcpUrlCandidates('box.local', at('https://10.0.0.5:8443/')).map((c) => c.url)).toEqual([
      'https://box.local:8443/api/v1/mcp',
      'https://10.0.0.5:8443/api/v1/mcp',
    ])
  })

  it('opened at the stable name already, one URL, labelled as the stable one', () => {
    expect(mcpUrlCandidates('Legion-PC.local', at('http://legion-pc.local:8090/'))).toEqual([
      { kind: 'stable', label: 'Stable name', url: 'http://legion-pc.local:8090/api/v1/mcp' },
    ])
  })
})
