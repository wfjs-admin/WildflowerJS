/**
 * Text another library changes in place is put back once the page has a
 * server-rendered component or a data query. A page with neither does not
 * watch text: a bound element shows the other library's text until the state
 * behind it next changes. The steps run in order in one page, since watching
 * starts once and stays on.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))

describe('text another library changes in a bound element', () => {
    let wildflower
    let host
    let ssrHost
    let comp

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
        resetFramework()
        host = document.createElement('div')
        ssrHost = document.createElement('div')
        document.body.append(host, ssrHost)
        wildflower.component('ftws-counter', { state: { n: 1 }, init() { comp = this } })
        host.innerHTML = '<div data-component="ftws-counter"><b data-bind="n"></b></div>'
        wildflower.scan(host)
        await settle()
    })
    afterAll(() => { host.remove(); ssrHost.remove() })

    const shown = () => host.querySelector('b').textContent
    const overwrite = async (text) => {
        host.querySelector('b').firstChild.data = text
        await settle()
    }

    it('stays until the next change to the state, on a page with no server markup and no query', async () => {
        expect(shown()).toBe('1')
        await overwrite('server')
        expect(shown()).toBe('server')
        comp.n = 2
        await settle()
        expect(shown()).toBe('2')
    })

    const ssrIt = hasFeature('ssr') ? it : it.skip

    ssrIt('goes back to the state once a server-rendered component is on the page', async () => {
        // Written before the watch starts, and in the same turn as it starts.
        comp.n = 3
        await settle()
        wildflower.component('ftws-server', { state: {} })
        ssrHost.innerHTML = '<div data-component="ftws-server" data-ssr="true"><i data-bind="label">from the server</i></div>'
        wildflower.scan(ssrHost)
        comp.n = 4
        await settle()
        expect(shown()).toBe('4')
        await overwrite('server')
        expect(shown()).toBe('4')
        expect(ssrHost.querySelector('i').textContent).toBe('from the server')
        comp.n = 5
        await settle()
        expect(shown()).toBe('5')
    })

    ssrIt('still goes back after that component has left the page', async () => {
        ssrHost.innerHTML = ''
        await settle()
        await overwrite('server')
        expect(shown()).toBe('5')
    })
})
