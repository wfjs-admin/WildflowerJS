/**
 * A response whose body arrives after a newer read has answered is dropped
 * whole: its rows, and also its validator and its address. The query must not
 * offer that validator later and take the 304 it earns as proof that the rows
 * on screen are that address's rows.
 *
 * fetch() itself rejects such a body, because the framework aborts the older
 * request. A page that wraps fetch and reads bodies its own way may not.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suite = hasFeature('query') ? describe : describe.skip
const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms))

suite('data-query: a body that arrives after a newer read', () => {
    let wildflower, container, realFetch
    let seq = 0

    beforeAll(async () => { await loadFramework() })
    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
        realFetch = window.fetch
    })
    afterEach(() => { window.fetch = realFetch; container.remove() })

    it('page 1 read late, behind page 2: going back to page 1 shows page 1', async () => {
        const q = `late-body-${++seq}`
        let page = 1
        let releaseBody = null
        window.fetch = async (url, init) => {
            const p = new URL(String(url), location.href).searchParams.get('page')
            if (init.headers['If-None-Match'] === `E${p}`) return new Response(null, { status: 304 })
            const text = JSON.stringify([{ id: Number(p), name: `page ${p}` }])
            const response = new Response(text, { headers: { ETag: `E${p}` } })
            if (p === '1' && !releaseBody) response.text = () => new Promise((resolve) => { releaseBody = () => resolve(text) })
            return response
        }
        wildflower.component(`${q}-c`, { state: {} })
        wildflower.query(q, { from: '/api/items', key: 'id', params: () => ({ page }) })
        container.innerHTML = `<div data-component="${q}-c"><ul data-query="${q}"><template><li data-bind="name"></li></template></ul></div>`
        wildflower.scan(container)
        await wait()
        const shown = () => [...container.querySelectorAll('li')].map((el) => el.textContent)

        page = 2
        wildflower.getQuery(q).refresh()
        await wait()
        expect(shown()).toEqual(['page 2'])
        releaseBody()
        await wait()
        expect(shown()).toEqual(['page 2'])

        page = 1
        await wildflower.getQuery(q).invalidate()
        await wait()
        expect(shown()).toEqual(['page 1'])
    })
})
