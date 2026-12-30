/**
 * Registering a data query starts the watch for text another library changes in
 * place, for the whole page: a bound element outside the query goes back to
 * its state too.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))

describe.skipIf(!hasFeature('query'))('text another library changes, on a page with a data query', () => {
    let wildflower
    let host

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
        resetFramework()
        host = document.createElement('div')
        document.body.appendChild(host)
    })
    afterAll(() => { host.remove(); window.fetch = realFetch })
    const realFetch = window.fetch

    it('goes back to the state', async () => {
        wildflower.component('ftwq-counter', { state: { n: 1 } })
        host.innerHTML = '<div data-component="ftwq-counter"><b data-bind="n"></b></div>'
        wildflower.scan(host)
        await settle()
        const b = host.querySelector('b')
        b.firstChild.data = 'server'
        await settle()
        expect(b.textContent, 'before the query').toBe('server')
        window.fetch = () => new Promise(() => {})
        wildflower.query('ftwq-items', { from: '/api/ftwq-items', key: 'id' })
        b.firstChild.data = 'server again'
        await settle()
        expect(b.textContent, 'after the query').toBe('1')
    })
})
