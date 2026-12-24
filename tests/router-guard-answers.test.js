/**
 * What a guard's answer does, and when a guard is registered.
 *
 * A guard redirects with a path string or `{ path, query }`. An object with
 * no path, such as `{ name: 'login' }`, is an answer the router cannot act
 * on: the navigation is blocked, as for `false`, and WF-703 is logged. That
 * holds for beforeEach, beforeEnter and beforeLeave, sync or async, and for
 * every way of arriving: the first load, navigate(), a clicked link and Back.
 *
 * A beforeEach registered once the router has started did not run for the
 * page it started on, and a development build says so.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { loadFramework, hasFeature, hasConsoleWarnings } from './helpers/load-framework.js'

const describeIfRouter = hasFeature('router') ? describe : describe.skip
const wait = (ms = 120) => new Promise(r => setTimeout(r, ms))

describeIfRouter('Router: guard answers', () => {
  let startHref, router, seen, lines, spies, link
  const dev = hasConsoleWarnings()

  beforeAll(async () => { await loadFramework(); startHref = location.href })
  afterEach(async () => {
    if (spies) spies.forEach(s => s.mockRestore())
    spies = null
    try { router && router.destroy() } catch (e) { /* ignore */ }
    router = null
    if (link) link.remove()
    link = null
    history.replaceState(null, '', startHref)
    await wait(40)
  })

  const printed = () => lines.join('\n')
  const address = () => location.hash.slice(1)

  function listen() {
    lines = []
    const rec = (...args) => { lines.push(args.map(String).join(' ')) }
    spies = [vi.spyOn(console, 'error').mockImplementation(rec), vi.spyOn(console, 'warn').mockImplementation(rec)]
  }

  // A router on `path`, not started: '/admin' is the guarded route.
  function make(path = '/', admin = {}, home = {}) {
    history.replaceState(null, '', location.pathname + '#' + path)
    seen = []
    listen()
    const page = name => ({ handler: () => { seen.push(name) } })
    router = new RouteManager({ mode: 'hash', defaultRoute: null, scrollBehavior: () => null })
    router.onRoute('/', { ...page('home'), ...home })
    router.onRoute('/admin', { ...page('admin'), meta: { requiresAuth: true }, ...admin })
    router.onRoute('/login', { name: 'login', ...page('login') })
    return router
  }

  const guarded = answer => ({ to }) => { if (to.meta.requiresAuth) return answer }

  const unknown = {
    'a route name': () => ({ name: 'login' }),
    'an empty object': () => ({}),
    'an empty path': () => ({ path: '' }),
    'a promise of a route name': () => Promise.resolve({ name: 'login' })
  }
  for (const [label, answer] of Object.entries(unknown)) {
    it(`beforeEach answers ${label}: the protected page is not entered`, async () => {
      make()
      router.beforeEach(guarded(answer()))
      router.init()
      await wait()
      await router.navigate('/admin')
      expect(seen).toEqual(['home'])
      expect(router.currentRoute.path).toBe('/')
      expect(address()).toBe('/')
      expect(printed()).toContain('WF-703')
    })
  }

  it('on the first load, the protected page is not entered', async () => {
    make('/admin')
    router.beforeEach(guarded({ name: 'login' }))
    router.init()
    await wait()
    expect(seen).toEqual([])
    expect(router.currentRoute).toBe(null)
    expect(printed()).toContain('WF-703')
  })

  it('from a clicked link, the page and the address stay', async () => {
    make()
    router.beforeEach(guarded({ name: 'login' }))
    router.init()
    await wait()
    link = document.createElement('a')
    link.href = '#/admin'
    document.body.append(link)
    link.click()
    await wait(300)
    expect(seen).toEqual(['home'])
    expect(address()).toBe('/')
  })

  it('on Back, the page and the address stay', async () => {
    let signedIn = true
    make()
    router.beforeEach(({ to }) => { if (to.meta.requiresAuth && !signedIn) return { name: 'login' } })
    router.init()
    await wait()
    await router.navigate('/admin')
    await router.navigate('/login')
    signedIn = false
    history.back()
    await wait(300)
    expect(seen).toEqual(['home', 'admin', 'login'])
    expect(router.currentRoute.path).toBe('/login')
    expect(address()).toBe('/login')
  })

  it('beforeEnter answers a route name: the page is not entered', async () => {
    make('/', { beforeEnter: () => ({ name: 'login' }) })
    router.init()
    await wait()
    await router.navigate('/admin')
    expect(seen).toEqual(['home'])
    expect(printed()).toContain('WF-703')
  })

  it('beforeLeave answers a route name: the page is not left', async () => {
    make('/', {}, { beforeLeave: () => ({ name: 'login' }) })
    router.init()
    await wait()
    await router.navigate('/admin')
    expect(seen).toEqual(['home'])
    expect(router.currentRoute.path).toBe('/')
    expect(printed()).toContain('WF-703')
  })

  it('the next navigation runs after a blocked one', async () => {
    make()
    router.beforeEach(guarded({ name: 'login' }))
    router.init()
    await wait()
    await router.navigate('/admin')
    await router.navigate('/login')
    expect(seen).toEqual(['home', 'login'])
    expect(router.currentRoute.path).toBe('/login')
  })

  it('a development build says what a guard may answer', async () => {
    make()
    router.beforeEach(guarded({ name: 'login' }))
    router.init()
    await wait()
    await router.navigate('/admin')
    if (dev) expect(printed()).toContain("{ path: '/path', query }")
    else expect(printed()).not.toContain('query')
  })

  const known = {
    'nothing': [undefined, '/admin'],
    'null': [null, '/admin'],
    'true': [true, '/admin'],
    'false': [false, '/'],
    'a path': ['/login', '/login'],
    'a path and a query': [{ path: '/login', query: { next: 'admin' } }, '/login']
  }
  for (const [label, [answer, path]] of Object.entries(known)) {
    it(`a guard answers ${label}: ${path}, and nothing is logged`, async () => {
      make()
      router.beforeEach(guarded(answer))
      router.init()
      await wait()
      await router.navigate('/admin')
      expect(router.currentRoute.path).toBe(path)
      expect(printed()).toBe('')
    })
  }
})

describeIfRouter('Router: a guard registered after the router started', () => {
  let startHref, router, warned, spy
  const dev = hasConsoleWarnings()

  beforeAll(async () => { await loadFramework(); startHref = location.href })
  afterEach(async () => {
    if (spy) spy.mockRestore()
    try { router && router.destroy() } catch (e) { /* ignore */ }
    router = null
    history.replaceState(null, '', startHref)
    await wait(40)
  })

  function watch(path) {
    history.replaceState(null, '', location.pathname + '#' + path)
    warned = []
    spy = vi.spyOn(console, 'warn').mockImplementation((...args) => { warned.push(args.map(String).join(' ')) })
  }
  const routes = ran => [
    { path: '/', handler: () => { ran.push('home') } },
    { path: '/admin', handler: () => { ran.push('admin') } }
  ]

  it('after createRouter({ routes }): a development build warns, and the guard runs from the next navigation', async () => {
    watch('/')
    const ran = []
    router = wildflower.createRouter({ mode: 'hash', routes: routes(ran) })
    router.beforeEach(({ to }) => to.path !== '/admin')
    await wait()
    await router.navigate('/admin')
    expect(ran).toEqual(['home'])
    expect(warned.join('\n').includes('beforeEach')).toBe(dev)
  })

  it('before init(): no warning, and the guard runs for the first page', async () => {
    watch('/admin')
    const ran = []
    router = wildflower.createRouter({ mode: 'hash' })
    router.beforeEach(({ to }) => (to.path === '/admin' ? '/' : true))
    router.loadRoutes(routes(ran))
    router.init()
    await wait()
    expect(ran).toEqual(['home'])
    expect(warned).toEqual([])
  })
})
