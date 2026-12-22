/**
 * A data-ssr component that binds into a declared array by position
 * (`rows.1.label`), outside a list: the page supplies the fields it shows, and
 * every row and field it does not show keeps its declared value, as a nested
 * object's fields do. A server-rendered list and a data-seed array are the
 * whole array, so each still replaces the declared one.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip
const describeIfLists = hasFeature('ssr') && hasFeature('lists') ? describe : describe.skip

const settle = (ms = 80) => new Promise(r => setTimeout(r, ms))
const plain = (v) => JSON.parse(JSON.stringify(v))
let seq = 0
const uname = (p) => `ssr-idx-${p}-${++seq}`

let wildflower
let container

const setup = () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => {
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })
}

const mount = async (name, def, inner, attrs = '') => {
    wildflower.component(name, def)
    container.innerHTML = `<div data-component="${name}" data-ssr="true" ${attrs}>${inner}</div>`
    wildflower.scan(container)
    await settle()
    return wildflower.getComponentsByType(name)[0]
}

const declaredRows = () => ({ rows: [{ label: 'a', n: 1 }, { label: 'b', n: 2 }] })

describeIfSSR('SSR: an indexed path into a declared array keeps the declared rows and fields', () => {
    setup()

    it('two rows bound by position keep the fields the page does not show', async () => {
        const inst = await mount(uname('both'), { state: declaredRows() },
            '<span data-bind="rows.0.label">A</span><span data-bind="rows.1.label">B</span>')
        expect(Array.isArray(inst.state.rows)).toBe(true)
        expect(plain(inst.state.rows)).toEqual([{ label: 'A', n: 1 }, { label: 'B', n: 2 }])
    })

    it('a row the page does not show keeps its declared value', async () => {
        const inst = await mount(uname('one'), { state: declaredRows() },
            '<span data-bind="rows.1.label">B</span>')
        expect(plain(inst.state.rows)).toEqual([{ label: 'a', n: 1 }, { label: 'B', n: 2 }])
    })

    it('an array inside a declared object, the same', async () => {
        const inst = await mount(uname('inobj'), { state: { data: { rows: declaredRows().rows, total: 2 } } },
            '<span data-bind="data.rows.1.label">B</span>')
        expect(plain(inst.state.data)).toEqual({ rows: [{ label: 'a', n: 1 }, { label: 'B', n: 2 }], total: 2 })
    })

    it('an array of values bound by position keeps the values the page does not show', async () => {
        const inst = await mount(uname('values'), { state: { scores: [10, 20, 30] } },
            '<span data-bind="scores.1" data-type="number">25</span>')
        expect(plain(inst.state.scores)).toEqual([10, 25, 30])
    })

    it('a position past the declared rows is added', async () => {
        const inst = await mount(uname('past'), { state: declaredRows() },
            '<span data-bind="rows.2.label">C</span>')
        expect(plain(inst.state.rows)).toEqual([{ label: 'a', n: 1 }, { label: 'b', n: 2 }, { label: 'C' }])
    })

    it('the page repaints a later write to a row it did not show', async () => {
        const name = uname('write')
        const inst = await mount(name, {
            state: declaredRows(),
            rename() { this.rows[0].label = 'z' },
        }, '<span class="r0" data-bind="rows.0.label">a</span><span data-bind="rows.1.label">B</span>' +
            '<button class="go" data-action="rename">go</button>')
        container.querySelector('.go').click()
        await settle()
        expect(container.querySelector('.r0').textContent).toBe('z')
        expect(plain(inst.state.rows)).toEqual([{ label: 'z', n: 1 }, { label: 'B', n: 2 }])
    })

    it('the declared array is not changed for the next instance', async () => {
        const name = uname('shared')
        await mount(name, { state: declaredRows() }, '<span data-bind="rows.1.label">B</span>')
        const plainEl = document.createElement('div')
        plainEl.setAttribute('data-component', name)
        plainEl.innerHTML = '<span data-bind="rows.1.label"></span>'
        container.appendChild(plainEl)
        wildflower.scan(container)
        await settle()
        const second = wildflower.getComponentsByType(name)[1]
        expect(plain(second.state.rows)).toEqual([{ label: 'a', n: 1 }, { label: 'b', n: 2 }])
    })

    it('a data-seed array replaces the declared array', async () => {
        const inst = await mount(uname('seed'), { state: { tags: ['a', 'b', 'c'] } },
            '<p>Tags</p>', `data-seed='{"tags":["x"]}'`)
        expect(plain(inst.state.tags)).toEqual(['x'])
    })
})

describeIfLists('SSR: a server-rendered list is the whole array', () => {
    setup()

    it('a list of two rows replaces three declared rows', async () => {
        const name = uname('list')
        const inst = await mount(name, { state: { items: [{ t: 'x' }, { t: 'y' }, { t: 'z' }] } },
            '<ul data-list="items"><template><li data-bind="t"></li></template><li data-bind="t">one</li><li data-bind="t">two</li></ul>')
        expect(plain(inst.state.items)).toEqual([{ t: 'one' }, { t: 'two' }])
    })
})
