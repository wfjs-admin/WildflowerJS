/**
 * In CSP-safe mode the object form of data-bind-style, data-bind-class and
 * data-bind-attr is read by the CSP expression parser: on a component's own
 * elements and in list rows, and it follows later writes.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const itIfLists = hasFeature('lists') ? it : it.skip

function ensureComponentScanning(wildflower) {
    if (wildflower._setupDynamicComponentDetection) wildflower._setupDynamicComponentDetection()
}

const settle = (ms = 200) => new Promise(r => setTimeout(r, ms))
let seq = 0

describe('object literals in CSP-safe mode', () => {
    let wildflower
    let container

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    beforeEach(() => {
        resetFramework()
        wildflower.config({ forceCSPMode: true })
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        wildflower._useCSPSafeEvaluation = false
        wildflower.options.forceCSPMode = false
        container.remove()
    })

    const mount = async (html, definition) => {
        const name = `csp-obj-${++seq}`
        let instance
        wildflower.component(name, { ...definition, init() { instance = this } })
        container.innerHTML = `<div data-component="${name}">${html}</div>`
        ensureComponentScanning(wildflower)
        await settle(300)
        return () => instance
    }

    it('data-bind-style reads an object literal and follows a write', async () => {
        const get = await mount(`<i class="t" style="position:absolute" data-bind-style="{ left: x + 'px', top: '3px' }"></i>`, { state: { x: 12 } })
        const el = container.querySelector('.t')
        expect(el.style.left).toBe('12px')
        expect(el.style.top).toBe('3px')
        get().x = 40
        await settle()
        expect(el.style.left).toBe('40px')
    })

    it('data-bind-class reads an object literal and follows a write', async () => {
        const get = await mount(`<i class="t" data-bind-class="{ warm: up, cold: !up, 'is-big': size > 2 }"></i>`, { state: { up: true, size: 3 } })
        const el = container.querySelector('.t')
        expect(el.classList.contains('warm')).toBe(true)
        expect(el.classList.contains('cold')).toBe(false)
        expect(el.classList.contains('is-big')).toBe(true)
        get().up = false
        await settle()
        expect(el.classList.contains('warm')).toBe(false)
        expect(el.classList.contains('cold')).toBe(true)
    })

    it('data-bind-attr reads an object literal with a quoted key and follows a write', async () => {
        const get = await mount(`<i class="t" data-bind-attr="{ 'aria-label': label, title: label }"></i>`, { state: { label: 'first' } })
        const el = container.querySelector('.t')
        expect(el.getAttribute('aria-label')).toBe('first')
        expect(el.getAttribute('title')).toBe('first')
        get().label = 'second'
        await settle()
        expect(el.getAttribute('aria-label')).toBe('second')
    })

    itIfLists('the three forms work in a list row, on the row\'s fields', async () => {
        const get = await mount(`<ul data-list="rows" data-key="id"><template><li>
            <i class="s" style="position:absolute" data-bind-style="{ left: x + 'px' }"></i>
            <i class="c" data-bind-class="{ warm: up }"></i>
            <i class="a" data-bind-attr="{ 'aria-label': name }"></i>
        </li></template></ul>`, { state: { rows: [{ id: 1, x: 5, up: true, name: 'one' }, { id: 2, x: 9, up: false, name: 'two' }] } })
        const all = (c) => [...container.querySelectorAll('.' + c)]
        expect(all('s').map(e => e.style.left)).toEqual(['5px', '9px'])
        expect(all('c').map(e => e.classList.contains('warm'))).toEqual([true, false])
        expect(all('a').map(e => e.getAttribute('aria-label'))).toEqual(['one', 'two'])
        get().rows[1].up = true
        get().rows[0].x = 6
        await settle()
        expect(all('s').map(e => e.style.left)).toEqual(['6px', '9px'])
        expect(all('c').map(e => e.classList.contains('warm'))).toEqual([true, true])
    })

    it('an empty object and a trailing comma are read', async () => {
        await mount(`<i class="e" data-bind-class="{}"></i><i class="t" data-bind-class="{ warm: up, }"></i>`, { state: { up: true } })
        expect(container.querySelector('.t').classList.contains('warm')).toBe(true)
        expect(container.querySelector('.e').className).toBe('e')
    })

    it('a blocked key is refused and nothing is applied', async () => {
        await mount(`<i class="t" data-bind-attr="{ title: label, __proto__: label }"></i>`, { state: { label: 'x' } })
        expect(container.querySelector('.t').hasAttribute('title')).toBe(false)
    })
})
