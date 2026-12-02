// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseRegQuery, proxyEnvFromSettings, systemProxyEnv } from './system-proxy.mjs'

const REG_OUTPUT = [
  '',
  'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings',
  '    ProxyEnable    REG_DWORD    0x1',
  '    ProxyServer    REG_SZ    127.0.0.1:7890',
  '    ProxyOverride    REG_SZ    *zhihu.com;localhost;*.local;127.*;192.168.*;<local>',
  '',
].join('\r\n')

describe('parseRegQuery', () => {
  it('reads value names and data from reg query output', () => {
    expect(parseRegQuery(REG_OUTPUT)).toEqual({
      ProxyEnable: '0x1',
      ProxyServer: '127.0.0.1:7890',
      ProxyOverride: '*zhihu.com;localhost;*.local;127.*;192.168.*;<local>',
    })
  })
})

describe('proxyEnvFromSettings', () => {
  it('turns one proxy for all protocols into HTTPS_PROXY / HTTP_PROXY, and the bypass list into NO_PROXY', () => {
    expect(proxyEnvFromSettings(parseRegQuery(REG_OUTPUT))).toEqual({
      HTTPS_PROXY: 'http://127.0.0.1:7890',
      HTTP_PROXY: 'http://127.0.0.1:7890',
      NO_PROXY: 'localhost,127.0.0.1,::1,zhihu.com,.local',
    })
  })

  it('reads per-protocol proxies, falling back to the http one for https', () => {
    expect(proxyEnvFromSettings({ ProxyEnable: '0x1', ProxyServer: 'http=10.0.0.2:8080;https=10.0.0.2:8443;socks=10.0.0.2:1080' }))
      .toMatchObject({ HTTPS_PROXY: 'http://10.0.0.2:8443', HTTP_PROXY: 'http://10.0.0.2:8080' })
    expect(proxyEnvFromSettings({ ProxyEnable: '0x1', ProxyServer: 'http=10.0.0.2:8080' }))
      .toMatchObject({ HTTPS_PROXY: 'http://10.0.0.2:8080', HTTP_PROXY: 'http://10.0.0.2:8080' })
  })

  it('returns nothing when the proxy is off, empty, or socks only', () => {
    expect(proxyEnvFromSettings({ ProxyEnable: '0x0', ProxyServer: '127.0.0.1:7890' })).toEqual({})
    expect(proxyEnvFromSettings({ ProxyEnable: '0x1', ProxyServer: '' })).toEqual({})
    expect(proxyEnvFromSettings({ ProxyEnable: '0x1', ProxyServer: 'socks=127.0.0.1:7891' })).toEqual({})
    expect(proxyEnvFromSettings({})).toEqual({})
  })
})

describe('systemProxyEnv', () => {
  const read = () => parseRegQuery(REG_OUTPUT)

  it('reads the system proxy on Windows', () => {
    expect(systemProxyEnv({ env: {}, platform: 'win32', readSettings: read }))
      .toMatchObject({ HTTPS_PROXY: 'http://127.0.0.1:7890' })
  })

  it('leaves proxy variables the user set alone', () => {
    expect(systemProxyEnv({ env: { https_proxy: 'http://corp:3128' }, platform: 'win32', readSettings: read })).toEqual({})
    expect(systemProxyEnv({ env: { ALL_PROXY: 'http://corp:3128' }, platform: 'win32', readSettings: read })).toEqual({})
  })

  it('returns nothing off Windows or when the registry cannot be read', () => {
    expect(systemProxyEnv({ env: {}, platform: 'darwin', readSettings: read })).toEqual({})
    expect(systemProxyEnv({ env: {}, platform: 'win32', readSettings: () => { throw new Error('reg failed') } })).toEqual({})
  })
})
