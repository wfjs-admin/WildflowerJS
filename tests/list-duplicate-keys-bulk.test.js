/**
 * Two items under one key in a keyed data-list long enough to be made in
 * bulk (ten rows or more): at the first render, in rows appended in bulk,
 * and in an array replaced whole. Each item has its own row, a write to a
 * field of either reaches its row, and a later change leaves the array's
 * items on the page and no others.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, whenSettled } from './helpers/load-framework.js'

describe.skipIf(!hasFeature('lists'))('a long keyed list with two items under one key', () => {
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

    const shown = () => Array.from(container.querySelectorAll('li')).map((li) => li.textContent)
    // Twelve rows: the first two share the key 1, the last two the key 11.
    const twelve = (tag) => [1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 11].map((id, i) => ({ id, label: tag + i }))
    const labels = (rows) => rows.map((r) => r.label)

    async function mount(rows) {
        const name = 'ldkb-' + (++seq)
        wildflower.component(name, { state: { rows } })
        container.innerHTML = `<div data-component="${name}">
            <ul data-list="rows" data-key="id"><template><li data-bind="label"></li></template></ul>
        </div>`
        wildflower.scan(container)
        await whenSettled()
        return wildflower.getComponent(name)
    }

    it('the first render shows every item, and a field write reaches each of a pair', async () => {
        const c = await mount(twelve('r'))
        expect(shown()).toEqual(labels(twelve('r')))
        c.rows[0].label = 'first of the pair'
        c.rows[1].label = 'second of the pair'
        c.rows[10].label = 'first of the last pair'
        c.rows[11].label = 'second of the last pair'
        c.rows[5].label = 'a single'
        await whenSettled()
        const want = labels(twelve('r'))
        want[0] = 'first of the pair'; want[1] = 'second of the pair'
        want[10] = 'first of the last pair'; want[11] = 'second of the last pair'
        want[5] = 'a single'
        expect(shown()).toEqual(want)
    })

    it('one of a pair removed, and the array replaced by a part of itself', async () => {
        const c = await mount(twelve('r'))
        c.rows.splice(0, 1)
        await whenSettled()
        expect(shown()).toEqual(labels(twelve('r')).slice(1))
        c.rows = [c.rows[10], c.rows[0], c.rows[3]]
        await whenSettled()
        expect(shown()).toEqual(['r11', 'r1', 'r4'])
        c.rows[0].label = 'kept'
        await whenSettled()
        expect(shown()).toEqual(['kept', 'r1', 'r4'])
    })

    it('rows appended in bulk with a pair among them', async () => {
        const c = await mount([{ id: 100, label: 'start' }])
        const more = twelve('m')
        c.rows.push(...more)
        await whenSettled()
        expect(shown()).toEqual(['start', ...labels(more)])
        c.rows[1].label = 'm first'
        c.rows[2].label = 'm second'
        await whenSettled()
        const want = ['start', ...labels(more)]
        want[1] = 'm first'; want[2] = 'm second'
        expect(shown()).toEqual(want)
        c.rows.splice(2, 1)
        await whenSettled()
        want.splice(2, 1)
        expect(shown()).toEqual(want)
    })

    it('the array replaced whole by new items with pairs, twice', async () => {
        const c = await mount(twelve('r'))
        c.rows = twelve('s').map((r) => ({ id: r.id + 1000, label: r.label }))
        await whenSettled()
        expect(shown()).toEqual(labels(twelve('s')))
        c.rows[0].label = 's first'
        c.rows[1].label = 's second'
        await whenSettled()
        const want = labels(twelve('s'))
        want[0] = 's first'; want[1] = 's second'
        expect(shown()).toEqual(want)
        c.rows = twelve('t')
        await whenSettled()
        expect(shown()).toEqual(labels(twelve('t')))
        c.rows = []
        await whenSettled()
        expect(shown()).toEqual([])
    })

    it('the same keys again in new objects: each row shows its new item', async () => {
        const c = await mount(twelve('r'))
        c.rows = twelve('u')
        await whenSettled()
        expect(shown()).toEqual(labels(twelve('u')))
        c.rows[1].label = 'u second'
        c.rows[11].label = 'u last'
        await whenSettled()
        const want = labels(twelve('u'))
        want[1] = 'u second'; want[11] = 'u last'
        expect(shown()).toEqual(want)
    })
})
