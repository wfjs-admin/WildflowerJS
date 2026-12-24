/**
 * The address's hash fragment, in both router modes.
 *
 * A route handler receives it as `hash`: the fragment with its '#', or ''
 * when the address has none, the same value guards and hooks read from
 * `to.hash`. It arrives the same way for a call to navigate(), a direct
 * load, Back, a clicked link, and a route's redirect, and each arrival runs
 * the handler once.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest'
import { loadFramework, hasFeature } from './helpers/load-framework.js'

const wait = (ms = 60) => new Promise(r => setTimeout(r, ms))
const describeIfRouter = hasFeature('router') ? describe : describe.skip

describeIfRouter('Router: the hash fragment', () => {
  let startHref, router, seen, added

  beforeAll(async () => { await loadFramework(); startHref = location.href })
  afterEach(async () => {
    try { router && router.destroy() } catch (e) { /* ignore */ }
    router = null
    if (added) added.remove()
    added = null
    history.replaceState(null, '', startHref)
    await wait()
  })

  const at = (mode, path) => (mode === 'hash' ? location.pathname + '#' + path : path)
  const address = (mode) => (mode === 'hash'
    ? location.hash.slice(1)
    : location.pathname + location.search + location.hash)

  // Starts a router on `path`. Each handler call is noted in `seen`.
  async function start(mode, path = '/') {
    history.replaceState(null, '', at(mode, path))
    seen = []
    const note = ({ path, query, hash }) => { seen.push({ path, query, hash }) }
    router = new RouteManager({ mode, defaultRoute: null, scrollBehavior: () => null })
    router.onRoute('/', { handler: () => {} })
    router.onRoute('/docs/:section', { name: 'docs', handler: note })
    router.onRoute('/old/:section', { redirect: '/docs/:section' })
    router.onRoute('/fixed', { redirect: '/docs/api#own' })
    router.init()
    await wait()
  }

  // Waits for the handler to have run `count` times, then long enough to
  // see a call too many.
  async function calls(count) {
    const until = performance.now() + 5000
    while (seen.length < count && performance.now() < until) await wait(10)
    await wait(150)
    return seen
  }

  for (const mode of ['history', 'hash']) {
    describe(`${mode} mode`, () => {
      it('a handler receives the fragment of the path it was sent to', async () => {
        await start(mode)
        await router.navigate('/docs/api#methods')
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: {}, hash: '#methods' }])
        expect(address(mode)).toBe('/docs/api#methods')
      })

      it('a handler receives an empty string when there is no fragment', async () => {
        await start(mode)
        await router.navigate('/docs/api')
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: {}, hash: '' }])
      })

      it('the hash option arrives with or without its #', async () => {
        for (const hash of ['#methods', 'methods']) {
          await start(mode)
          await router.navigate('/docs/api', { hash })
          expect(await calls(1), hash).toEqual([{ path: '/docs/api', query: {}, hash: '#methods' }])
          expect(router.currentRoute.hash).toBe('#methods')
          expect(address(mode)).toBe('/docs/api#methods')
          router.destroy()
        }
      })

      it('the hash option without its # scrolls to the element', async () => {
        await start(mode)
        router.options.scrollBehavior = null
        added = document.createElement('div')
        added.id = 'methods'
        let scrolled = 0
        added.scrollIntoView = () => { scrolled++ }
        document.body.appendChild(added)
        await router.navigate('/docs/api', { hash: 'methods' })
        await calls(1)
        expect(scrolled).toBe(1)
      })

      it('a named route takes the hash option', async () => {
        await start(mode)
        await router.navigate({ name: 'docs', params: { section: 'api' } }, { hash: '#methods' })
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: {}, hash: '#methods' }])
      })

      it('a query and a fragment arrive apart, from navigate()', async () => {
        await start(mode)
        await router.navigate('/docs/api?tab=one#methods')
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: { tab: 'one' }, hash: '#methods' }])
        expect(address(mode)).toBe('/docs/api?tab=one#methods')
      })

      it('a query and a fragment arrive apart, on a direct load', async () => {
        await start(mode, '/docs/api?tab=one#methods')
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: { tab: 'one' }, hash: '#methods' }])
      })

      it('a query and a fragment arrive apart, on Back', async () => {
        await start(mode, '/docs/api?tab=one#methods')
        await router.navigate('/docs/other')
        await calls(2)
        history.back()
        expect((await calls(3))[2]).toEqual({ path: '/docs/api', query: { tab: 'one' }, hash: '#methods' })
        expect(seen.length).toBe(3)
      })

      it('a question mark inside the fragment stays in the fragment', async () => {
        await start(mode, '/docs/api#what?')
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: {}, hash: '#what?' }])
      })

      it('a question mark inside a query value stays in the value', async () => {
        await start(mode, '/docs/api?q=why?#methods')
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: { q: 'why?' }, hash: '#methods' }])
      })

      it('a link with a query and a fragment', async () => {
        await start(mode)
        added = document.createElement('a')
        added.setAttribute('href', mode === 'hash' ? '#/docs/api?tab=one#methods' : '/docs/api?tab=one#methods')
        document.body.appendChild(added)
        added.click()
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: { tab: 'one' }, hash: '#methods' }])
      })

      it('a new fragment on the same path runs the handler with it', async () => {
        await start(mode, '/docs/api#one')
        await router.navigate('/docs/api#two')
        expect((await calls(2)).map(c => c.hash)).toEqual(['#one', '#two'])
      })

      it("a route's redirect keeps the fragment beside the query", async () => {
        await start(mode)
        await router.navigate('/old/api?tab=one#methods')
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: { tab: 'one' }, hash: '#methods' }])
        expect(address(mode)).toBe('/docs/api?tab=one#methods')
      })

      it("a route's redirect keeps the fragment on a direct load", async () => {
        await start(mode, '/old/api#methods')
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: {}, hash: '#methods' }])
        expect(address(mode)).toBe('/docs/api#methods')
      })

      it('a fragment written in the redirect wins', async () => {
        await start(mode)
        await router.navigate('/fixed#methods')
        expect(await calls(1)).toEqual([{ path: '/docs/api', query: {}, hash: '#own' }])
      })

      it('parent and child handlers receive the same fragment', async () => {
        history.replaceState(null, '', at(mode, '/'))
        const got = []
        router = new RouteManager({
          mode,
          defaultRoute: null,
          scrollBehavior: () => null,
          routes: [
            { path: '/', handler: () => {} },
            {
              path: '/guide',
              handler: ({ hash }) => { got.push('parent ' + hash) },
              children: [{ path: 'intro', handler: ({ hash }) => { got.push('child ' + hash) } }]
            }
          ]
        })
        await wait()
        await router.navigate('/guide/intro#start')
        await wait(150)
        expect(got).toEqual(['parent #start', 'child #start'])
      })

      it("a lazy component's init receives the fragment", async () => {
        await start(mode)
        const got = []
        router.onRoute('/lazy', {
          component: async () => ({ default: { init: ({ hash }) => { got.push(hash) } } })
        })
        await router.navigate('/lazy#start')
        await wait(150)
        expect(got).toEqual(['#start'])
      })
    })
  }
})
