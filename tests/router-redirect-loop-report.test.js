/**
 * A redirect loop that starts in a beforeLeave guard is reported once: one
 * WF-202 naming the loop, and no guard error or route:error event on top of
 * it, since the guard itself did not fail. A beforeLeave guard that throws is
 * reported as a guard error.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { loadFramework, hasFeature } from './helpers/load-framework.js'

const describeIfRouter = hasFeature('router') ? describe : describe.skip
const wait = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms))

describeIfRouter('A redirect loop from beforeLeave', () => {
  let router, errors, events, onRouteError

  beforeAll(async () => { await loadFramework() })

  beforeEach(() => {
    window.location.hash = ''
    events = []
    onRouteError = (e) => events.push(e.detail.error.message)
    document.addEventListener('route:error', onRouteError)
    errors = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    router.destroy()
    errors.mockRestore()
    document.removeEventListener('route:error', onRouteError)
    window.location.hash = ''
  })

  const reported = (code) => errors.mock.calls.filter(args => args.some(a => String(a).includes(code))).length

  const start = async (beforeLeave) => {
    router = new RouteManager({ mode: 'hash' })
    router.onRoute('/draft', { handler: () => {}, beforeLeave })
    router.onRoute('/list', { handler: () => {} })
    router.onRoute('/confirm', { handler: () => {} })
    router.init()
    await wait()
    await router.navigate('/draft')
    await wait()
    errors.mockClear()
    events.length = 0
  }

  it('is reported once', async () => {
    await start(() => '/confirm')
    const failure = await router.navigate('/list').then(() => null, (error) => error)
    await wait()

    expect(failure && failure.message).toContain('Circular redirect')
    expect(reported('WF-202')).toBe(1)
    expect(reported('WF-703')).toBe(0)
    expect(events).toEqual([])
    expect(router.getCurrentRoute().path).toBe('/draft')
  })

  it('a guard that throws is a guard error', async () => {
    await start(() => { throw new Error('guard failed') })
    const failure = await router.navigate('/list').then(() => null, (error) => error)
    await wait()

    expect(failure && failure.message).toBe('guard failed')
    expect(reported('WF-703')).toBe(1)
    expect(events).toEqual(['guard failed'])
  })
})
