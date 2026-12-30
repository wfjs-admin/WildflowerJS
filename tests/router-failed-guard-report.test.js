/**
 * A route guard that throws, or whose promise is rejected, is reported once:
 * one WF-703 and one route:error event, with the error passed on to the
 * caller and the current route kept.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { loadFramework, hasFeature } from './helpers/load-framework.js'

const describeIfRouter = hasFeature('router') ? describe : describe.skip
const wait = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms))

describeIfRouter('A route guard that fails', () => {
  let router, errors, events, onRouteError, ran

  beforeAll(async () => { await loadFramework() })

  beforeEach(() => {
    window.location.hash = ''
    events = []
    ran = []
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

  const reports = () => errors.mock.calls.filter(args => args.some(a => String(a).includes('WF-703'))).length
  const start = async ({ each = [], enter }) => {
    router = new RouteManager({ mode: 'hash' })
    router.onRoute('/home', { handler: () => {} })
    router.onRoute('/user/:id', { handler: () => ran.push('handler'), beforeEnter: enter })
    router.init()
    await wait()
    await router.navigate('/home')
    await wait()
    each.forEach(guard => router.beforeEach(guard))
    errors.mockClear()
    events.length = 0
  }
  const go = async () => {
    const failure = await router.navigate('/user/7?tab=a').then(() => null, (error) => error)
    await wait()
    return failure
  }

  for (const [how, fail] of [
    ['throws', () => { throw new Error('guard failed') }],
    ['is rejected', () => Promise.reject(new Error('guard failed'))],
  ]) for (const which of ['beforeEach', 'beforeEnter']) {
    it(`${which} ${how}: reported once`, async () => {
      await start(which === 'beforeEach' ? { each: [fail] } : { enter: fail })
      const failure = await go()
      expect(failure && failure.message).toBe('guard failed')
      expect(reports()).toBe(1)
      expect(events).toEqual(['guard failed'])
      expect(ran).toEqual([])
      expect(router.getCurrentRoute().path).toBe('/home')
    })
  }

  it('the guards run in order, beforeEnter with the params and the query, and a failure stops the ones after it', async () => {
    const seen = []
    await start({
      each: [() => { seen.push('one') }, () => { seen.push('two'); return true }],
      enter: ({ to, from, params, query }) => { seen.push([to.path, from.path, params.id, query.tab].join(' ')) }
    })
    expect(await go()).toBe(null)
    expect(seen).toEqual(['one', 'two', '/user/7 /home 7 a'])
    expect(ran).toEqual(['handler'])
    expect(reports()).toBe(0)
  })

  it('a failed beforeEach guard stops the next one', async () => {
    const seen = []
    await start({ each: [() => { throw new Error('guard failed') }, () => { seen.push('second') }], enter: () => { seen.push('enter') } })
    await go()
    expect(seen).toEqual([])
    expect(reports()).toBe(1)
  })
})
