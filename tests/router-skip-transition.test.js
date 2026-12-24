/**
 * `navigate(to, { skipTransition: true })` runs that one navigation outside a
 * view transition, in every build: a production build renames internal
 * properties, and an option the app writes has to keep its name.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { loadFramework, hasFeature } from './helpers/load-framework.js'

const canRun = hasFeature('router') && typeof document.startViewTransition === 'function'
const describeIfRouter = canRun ? describe : describe.skip
const wait = (ms = 100) => new Promise(r => setTimeout(r, ms))

describeIfRouter('Router: skipTransition', () => {
  let startHref, router, started, seen

  beforeAll(async () => { await loadFramework(); startHref = location.href })
  afterEach(async () => {
    try { router && router.destroy() } catch (e) { /* ignore */ }
    router = null
    history.replaceState(null, '', startHref)
    await wait(40)
  })

  async function start() {
    history.replaceState(null, '', location.pathname + '#/')
    started = []
    seen = []
    const page = path => ({ path, handler: () => { seen.push(path) } })
    router = wildflower.createRouter({
      mode: 'hash',
      viewTransitions: true,
      routes: [page('/'), page('/a'), page('/b'), { path: '/old', redirect: '/b' }]
    })
    router.on('viewTransitionStart', ({ to }) => { started.push(to) })
    await wait()
  }

  it('the navigation runs without a view transition, and the next one has its own', async () => {
    await start()
    await router.navigate('/a', { skipTransition: true })
    expect(seen).toEqual(['/', '/a'])
    expect(started).toEqual([])
    await router.navigate('/b')
    expect(seen).toEqual(['/', '/a', '/b'])
    expect(started).toEqual(['/b'])
  })

  it('a redirect on the way keeps it', async () => {
    await start()
    await router.navigate('/old', { skipTransition: true })
    expect(seen).toEqual(['/', '/b'])
    expect(started).toEqual([])
  })
})
