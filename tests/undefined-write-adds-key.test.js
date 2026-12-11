/**
 * Writing undefined to a key an object in state does not have adds the key,
 * as it does on a plain object: the key is there for `in`, Object.keys() and
 * hasOwnProperty, and what reads the object's keys reads again.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, whenSettled } from './helpers/load-framework.js'

describe('writing undefined to a key that is not there', () => {
    let wildflower
    let container
    let seq = 0

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })

    it('adds the key to an object inside a store', () => {
        const name = 'uwak-store-' + (++seq)
        wildflower.store(name, { state: { flags: { a: 1 } } })
        const s = wildflower.getStore(name)
        s.flags.ready = undefined
        expect('ready' in s.flags).toBe(true)
        expect(Object.keys(s.flags)).toEqual(['a', 'ready'])
        expect(Object.prototype.hasOwnProperty.call(s.flags, 'ready')).toBe(true)
        expect(s.flags.ready).toBe(undefined)
    })

    it('a page that lists the keys shows the new one', async () => {
        const name = 'uwak-' + (++seq)
        wildflower.component(name, {
            state: { flags: { a: 1 } },
            computed: {
                names() { return Object.keys(this.flags).join(',') },
                status() { return 'ready' in this.flags ? 'asked' : 'not asked' },
            },
        })
        container.innerHTML = `<div data-component="${name}"><b id="names" data-bind="names"></b><b id="status" data-bind="status"></b></div>`
        wildflower.scan(container)
        await whenSettled()
        const shown = () => [container.querySelector('#names').textContent, container.querySelector('#status').textContent]
        const c = wildflower.getComponent(name)
        expect(shown()).toEqual(['a', 'not asked'])
        c.flags.ready = undefined
        await whenSettled()
        expect(shown()).toEqual(['a,ready', 'asked'])
    })

    it('an entry written as undefined past the end of an array lengthens it', async () => {
        const name = 'uwak-array-' + (++seq)
        wildflower.component(name, {
            state: { rows: ['a'] },
            computed: { count() { return this.rows.length } },
        })
        container.innerHTML = `<div data-component="${name}"><b data-bind="count"></b></div>`
        wildflower.scan(container)
        await whenSettled()
        const c = wildflower.getComponent(name)
        c.rows[2] = undefined
        await whenSettled()
        expect(c.rows.length).toBe(3)
        expect(container.querySelector('b').textContent).toBe('3')
    })

    it('a hole in an array filled with undefined, or with a value, updates a page that lists the array\'s keys', async () => {
        const name = 'uwak-hole-' + (++seq)
        wildflower.component(name, {
            state: { rows: [] },
            computed: { keys() { return Object.keys(this.rows).join(',') } },
        })
        container.innerHTML = `<div data-component="${name}"><b data-bind="keys"></b></div>`
        wildflower.scan(container)
        await whenSettled()
        const shownKeys = () => container.querySelector('b').textContent
        const c = wildflower.getComponent(name)
        c.rows.length = 3
        await whenSettled()
        expect(shownKeys()).toBe('')
        c.rows[1] = undefined
        await whenSettled()
        expect(shownKeys()).toBe('1')
        c.rows[2] = 'x'
        await whenSettled()
        expect(shownKeys()).toBe('1,2')
        expect(c.rows.length).toBe(3)
    })

    it('writing undefined to a key that already holds undefined changes nothing and wakes nothing', async () => {
        const name = 'uwak-same-' + (++seq)
        let runs = 0
        wildflower.component(name, {
            state: { flags: { ready: undefined } },
            computed: { names() { runs++; return Object.keys(this.flags).join(',') } },
        })
        container.innerHTML = `<div data-component="${name}"><b data-bind="names"></b></div>`
        wildflower.scan(container)
        await whenSettled()
        const before = runs
        wildflower.getComponent(name).flags.ready = undefined
        await whenSettled()
        expect(runs).toBe(before)
        expect(container.querySelector('b').textContent).toBe('ready')
    })
})
