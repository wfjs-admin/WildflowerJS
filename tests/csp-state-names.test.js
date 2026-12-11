/**
 * In CSP-safe mode an expression reads a state field or a row field whose
 * name is also the name of a browser global (open, close, top, parent,
 * location, alert), as the default mode does. With no such field the name
 * reads undefined and the browser's own value is never read. window,
 * document, globalThis, self, frames, eval and Function are refused as names
 * whatever the data holds.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const itIfLists = hasFeature('lists') ? it : it.skip

function ensureComponentScanning(wildflower) {
    if (wildflower._setupDynamicComponentDetection) wildflower._setupDynamicComponentDetection()
}

const settle = (ms = 200) => new Promise(r => setTimeout(r, ms))
const NAMES = ['open', 'close', 'top', 'parent', 'location', 'alert']
let seq = 0

describe.each([
    ['default mode', false],
    ['CSP-safe mode', true]
])('state fields named like browser globals, %s', (label, csp) => {
    let wildflower
    let container
    let printed
    let origWarn
    let origError

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    beforeEach(() => {
        resetFramework()
        if (csp) wildflower.config({ forceCSPMode: true })
        container = document.createElement('div')
        document.body.appendChild(container)
        printed = []
        origWarn = console.warn
        origError = console.error
        console.warn = (...a) => { printed.push(a.map(String).join(' ')) }
        console.error = (...a) => { printed.push(a.map(String).join(' ')) }
    })

    afterEach(() => {
        console.warn = origWarn
        console.error = origError
        wildflower._useCSPSafeEvaluation = false
        wildflower.options.forceCSPMode = false
        container.remove()
    })

    const mount = async (html, definition) => {
        const name = `state-names-${++seq}`
        let instance
        wildflower.component(name, { ...definition, init() { instance = this } })
        container.innerHTML = `<div data-component="${name}">${html}</div>`
        ensureComponentScanning(wildflower)
        await settle(300)
        return () => instance
    }

    const q = (s) => container.querySelector(s)

    itIfLists.each(NAMES)('a row field named "%s" is read in a row\'s expressions', async (field) => {
        const get = await mount(`<ul data-list="rows" data-key="id"><template><li>
            <b class="text" data-bind="${field} ? 'y' : 'n'"></b>
            <b class="cls" data-bind-class="{ on: ${field} }"></b>
            <b class="shown" data-show="${field} && ready">x</b>
        </li></template></ul>`, { state: { ready: true, rows: [{ id: 1, [field]: true }] } })
        expect(q('.text').textContent).toBe('y')
        expect(q('.cls').classList.contains('on')).toBe(true)
        expect(q('.shown').style.display).not.toBe('none')
        get().rows[0][field] = false
        await settle()
        expect(q('.text').textContent).toBe('n')
        expect(q('.cls').classList.contains('on')).toBe(false)
        expect(q('.shown').style.display).toBe('none')
        expect(printed.filter(m => m.includes('WF-CSP-SECURITY'))).toEqual([])
    })

    itIfLists('a component field named "open" is read in a row\'s expressions', async () => {
        const get = await mount(`<ul data-list="rows" data-key="id"><template><li>
            <b class="cls" data-bind-class="{ on: open && id > 0 }"></b>
        </li></template></ul>`, { state: { open: true, rows: [{ id: 1 }] } })
        expect(q('.cls').classList.contains('on')).toBe(true)
        get().open = false
        await settle()
        expect(q('.cls').classList.contains('on')).toBe(false)
    })

    it.each(NAMES)('a state field named "%s" is read in a component\'s expressions', async (field) => {
        const get = await mount(`
            <b class="text" data-bind="${field} ? 'y' : 'n'"></b>
            <b class="cls" data-bind-class="{ on: ${field} }"></b>
            <b class="shown" data-show="${field} && ready">x</b>
        `, { state: { ready: true, [field]: true } })
        expect(q('.text').textContent).toBe('y')
        expect(q('.cls').classList.contains('on')).toBe(true)
        expect(q('.shown').style.display).not.toBe('none')
        get()[field] = false
        await settle()
        expect(q('.text').textContent).toBe('n')
        expect(q('.cls').classList.contains('on')).toBe(false)
        expect(q('.shown').style.display).toBe('none')
        expect(printed.filter(m => m.includes('WF-CSP-SECURITY'))).toEqual([])
    })

    it.each(NAMES)('with no field named "%s", the name reads undefined and not the browser\'s own', async (field) => {
        await mount(`
            <b class="text" data-bind="${field} ? 'y' : 'n'"></b>
            <b class="cls" data-bind-class="{ on: ${field} }"></b>
        `, { state: { ready: true } })
        expect(q('.text').textContent).toBe('n')
        expect(q('.cls').classList.contains('on')).toBe(false)
    })

    it.each(['window', 'document', 'globalThis', 'self', 'frames'])('a state field named "%s" is not read', async (field) => {
        await mount(`
            <b class="text" data-bind="${field} ? 'y' : 'n'"></b>
            <b class="cls" data-bind-class="{ on: ${field} }"></b>
        `, { state: { [field]: true } })
        expect(q('.text').textContent).not.toBe('y')
        expect(q('.cls').classList.contains('on')).toBe(false)
    })
})
