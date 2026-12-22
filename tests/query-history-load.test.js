/**
 * A page loaded by Back or Forward, when the browser does not restore it from
 * the back-forward cache, is reloaded from history. Until that load ends,
 * Firefox and Chromium answer the page's requests from the HTTP cache without
 * asking the server, so a data-query read sent then would show the data from
 * before the user left as current. Those reads revalidate with the server
 * (`cache: 'no-cache'`); every other read keeps the browser's own rules.
 *
 * The navigation entry is stubbed here: a test page cannot be reloaded from
 * history.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll, vi } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suite = hasFeature('query') ? describe : describe.skip

let seq = 0
const uname = (p) => `${p}-qhl-${++seq}`

async function settle(ms = 60) {
    await new Promise(r => setTimeout(r, ms))
}

suite('data-query read on a page loaded from history', () => {
    let container
    let wildflower
    let realFetch
    let inits

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
        realFetch = window.fetch
        inits = []
        window.fetch = async (url, init) => {
            inits.push(init || {})
            return new Response(JSON.stringify([{ id: 1, name: 'v1' }]), { status: 200 })
        }
    })

    afterEach(() => {
        window.fetch = realFetch
        vi.restoreAllMocks()
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })

    function navigation(entry) {
        const real = performance.getEntriesByType.bind(performance)
        vi.spyOn(performance, 'getEntriesByType').mockImplementation(t => (t === 'navigation' ? [entry] : real(t)))
    }

    async function mountList() {
        const q = uname('q'); const c = uname('c')
        wildflower.query(q, { from: '/api/x.json' })
        container.innerHTML = `
            <div data-component="${c}">
                <ul data-query="${q}"><template><li class="row" data-bind="name"></li></template></ul>
            </div>
        `
        wildflower.component(c, { state: {} })
        wildflower.scan(container)
        await settle()
        expect(container.querySelector('.row').textContent).toBe('v1')
        return q
    }

    it('a page loaded by Back or Forward asks the server for its data while it is still loading', async () => {
        navigation({ type: 'back_forward', loadEventEnd: 0 })
        await mountList()
        expect(inits.length).toBe(1)
        expect(inits[0].cache).toBe('no-cache')
    })

    it('a read after that page has finished loading keeps the browser cache rules', async () => {
        navigation({ type: 'back_forward', loadEventEnd: 1234 })
        const q = await mountList()
        wildflower.getQuery(q).invalidate()
        await settle()
        expect(inits.length).toBe(2)
        expect(inits.map(i => i.cache)).toEqual([undefined, undefined])
    })

    it('a page loaded by a link or a reload keeps the browser cache rules', async () => {
        navigation({ type: 'navigate', loadEventEnd: 0 })
        await mountList()
        navigation({ type: 'reload', loadEventEnd: 0 })
        await mountList()
        expect(inits.map(i => i.cache)).toEqual([undefined, undefined])
    })

    // A server-rendered query with fresh:N. The markup a history load brings
    // is the browser's cached copy, so it opens no window.
    const ssrIt = hasFeature('ssr') ? it : it.skip

    async function mountServerList() {
        const q = uname('q'); const c = uname('c')
        wildflower.query(q, { from: '/api/x.json', key: 'id', refresh: ['fresh:60'] })
        container.innerHTML = `
            <div data-component="${c}" data-ssr="true">
                <ul data-query="${q}"><template><li class="row" data-bind="name"></li></template><li class="row" data-seed='{"id":1}' data-bind="name">old</li></ul>
            </div>
        `
        wildflower.component(c, { state: {} })
        wildflower.scan(container)
        await settle()
        return q
    }

    ssrIt('server markup on a page loaded by Back or Forward is not taken as fresh: one read asks the server, and its rows show', async () => {
        navigation({ type: 'back_forward', loadEventEnd: 0 })
        await mountServerList()
        await settle()
        expect(inits.length).toBe(1)
        expect(inits[0].cache).toBe('no-cache')
        expect(container.querySelector('.row').textContent).toBe('v1')
    })

    ssrIt('server markup on a page loaded by a link holds the read for its fresh window', async () => {
        navigation({ type: 'navigate', loadEventEnd: 0 })
        await mountServerList()
        await settle()
        expect(inits.length).toBe(0)
        expect(container.querySelector('.row').textContent).toBe('old')
    })
})
