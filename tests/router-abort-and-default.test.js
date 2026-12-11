/**
 * Two ways a navigation ends somewhere other than where it was sent.
 *
 * Aborted while a guard is still deciding: the router stays on the route it
 * was on. The address, the current route and the view agree, and the route
 * can be navigated to afterwards.
 *
 * Sent to a path no route matches, with a default route configured: the
 * default route's handler runs, once.
 *
 * Hash mode, so the test page's own address is left alone.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, hasFeature } from './helpers/load-framework.js'

const wait = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms))
const describeIfRouter = hasFeature('router') ? describe : describe.skip

describeIfRouter('a navigation that is aborted, or that matches no route', () => {
  let router

  beforeAll(async () => {
    await loadFramework()
    if (typeof RouteManager === 'undefined') throw new Error('RouteManager class not found after loading framework')
  })

  beforeEach(() => {
    window.location.hash = ''
  })

  afterEach(() => {
    if (router && typeof router.destroy === 'function') router.destroy()
    router = null
    window.location.hash = ''
  })

  // A router with /before, /hold (whose guard waits until released) and /other.
  async function withHeldGuard() {
    const ran = []
    let entered, release
    const guardEntered = new Promise((resolve) => { entered = resolve })
    const held = new Promise((resolve) => { release = resolve })
    router = new RouteManager({ mode: 'hash' })
    router.onRoute('/before', { handler: () => { ran.push('/before') } })
    router.onRoute('/other', { handler: () => { ran.push('/other') } })
    router.onRoute('/hold', {
      beforeEnter: async () => { entered(); await held; return true },
      handler: () => { ran.push('/hold') },
    })
    router.init()
    await wait(100)
    await router.navigate('/before')
    await wait(60)
    ran.length = 0
    return { ran, guardEntered, release }
  }

  it('aborted during an async beforeEnter: the route, the address and the view stay where they were', async () => {
    const { ran, guardEntered, release } = await withHeldGuard()
    const going = router.navigate('/hold')
    await guardEntered
    router.abortNavigation()
    release()
    await going
    await wait(60)
    expect(ran).toEqual([])
    expect(router.getCurrentRoute().path).toBe('/before')
    expect(window.location.hash).toContain('/before')
    expect(window.location.hash).not.toContain('/hold')
  })

  it('after such an abort, the same route can be navigated to and its handler runs', async () => {
    const { ran, guardEntered, release } = await withHeldGuard()
    const going = router.navigate('/hold')
    await guardEntered
    router.abortNavigation()
    release()
    await going
    await wait(60)
    await router.navigate('/hold')
    await wait(60)
    expect(ran).toEqual(['/hold'])
    expect(router.getCurrentRoute().path).toBe('/hold')
    expect(window.location.hash).toContain('/hold')
  })

  it('a navigation that is not aborted goes through the same guard', async () => {
    const { ran, guardEntered, release } = await withHeldGuard()
    const going = router.navigate('/hold')
    await guardEntered
    release()
    await going
    await wait(60)
    expect(ran).toEqual(['/hold'])
    expect(router.getCurrentRoute().path).toBe('/hold')
  })

  it('a path no route matches goes to the default route, whose handler runs once', async () => {
    const ran = []
    router = new RouteManager({ mode: 'hash', defaultRoute: '/fallback' })
    router.onRoute('/before', { handler: () => { ran.push('/before') } })
    router.onRoute('/fallback', { handler: () => { ran.push('/fallback') } })
    router.init()
    await wait(100)
    await router.navigate('/before')
    await wait(60)
    ran.length = 0
    await router.navigate('/missing')
    await wait(100)
    expect(ran).toEqual(['/fallback'])
    expect(router.getCurrentRoute().path).toBe('/fallback')
    expect(window.location.hash).toContain('/fallback')
  })

  it('with no default route registered, an unmatched path leaves the router where it was', async () => {
    const ran = []
    router = new RouteManager({ mode: 'hash', defaultRoute: '/nowhere' })
    router.onRoute('/before', { handler: () => { ran.push('/before') } })
    router.init()
    await wait(100)
    await router.navigate('/before')
    await wait(60)
    ran.length = 0
    await router.navigate('/missing')
    await wait(100)
    expect(ran).toEqual([])
    expect(router.getCurrentRoute().path).toBe('/before')
  })
})
