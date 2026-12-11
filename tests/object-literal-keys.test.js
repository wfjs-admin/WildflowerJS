/**
 * Keys of an object literal in a binding expression, read the same in the
 * default mode and in CSP-safe mode: an empty quoted key is a key, a whole
 * number is a key, and a bare key that is not a name ('1st') is refused,
 * with nothing applied.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework } from './helpers/load-framework.js'

function ensureComponentScanning(wildflower) {
    if (wildflower._setupDynamicComponentDetection) wildflower._setupDynamicComponentDetection()
}

const settle = (ms = 200) => new Promise(r => setTimeout(r, ms))
let seq = 0

describe.each([
    ['default mode', false],
    ['CSP-safe mode', true],
])('object literal keys, %s', (label, csp) => {
    let wildflower
    let container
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
        // A refused expression is reported; the report is not what is tested.
        origWarn = console.warn
        origError = console.error
        console.warn = () => {}
        console.error = () => {}
    })

    afterEach(() => {
        console.warn = origWarn
        console.error = origError
        wildflower._useCSPSafeEvaluation = false
        wildflower.options.forceCSPMode = false
        container.remove()
    })

    const mount = async (html, definition) => {
        const name = `olk-${++seq}`
        let instance
        wildflower.component(name, { ...definition, init() { instance = this } })
        container.innerHTML = `<div data-component="${name}">${html}</div>`
        ensureComponentScanning(wildflower)
        await settle(300)
        return () => instance
    }

    it('an empty quoted key is looked up like any other', async () => {
        const get = await mount(`<i class="t" data-bind-attr="{ title: ({ '': 'Unassigned', ok: 'Ready' })[status] }"></i>`, { state: { status: '' } })
        const el = container.querySelector('.t')
        expect(el.getAttribute('title')).toBe('Unassigned')
        get().status = 'ok'
        await settle()
        expect(el.getAttribute('title')).toBe('Ready')
    })

    it('an empty double-quoted key beside other keys', async () => {
        await mount(`<i class="t" data-bind-attr='{ title: ({ a: "A", "": "none" })[status] }'></i>`, { state: { status: '' } })
        expect(container.querySelector('.t').getAttribute('title')).toBe('none')
    })

    it('a whole number is a key', async () => {
        const get = await mount(`<i class="t" data-bind-attr="{ title: ({ 0: 'None', 1: 'One', 12: 'A dozen' })[count] }"></i>`, { state: { count: 0 } })
        const el = container.querySelector('.t')
        expect(el.getAttribute('title')).toBe('None')
        get().count = 12
        await settle()
        expect(el.getAttribute('title')).toBe('A dozen')
    })

    it('a bare key that starts with a digit and goes on with letters is refused, and nothing is applied', async () => {
        await mount(`<i class="t" data-bind-attr="{ title: label, 1st: label }"></i>`, { state: { label: 'x' } })
        expect(container.querySelector('.t').hasAttribute('title')).toBe(false)
        expect(container.querySelector('.t').hasAttribute('1st')).toBe(false)
    })
})
