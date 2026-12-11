/**
 * A keyed data-list given two items with the same key. Both render. After a
 * change, the page shows the array's items and no others: an item that is
 * still in the array keeps its own row, an item that left has its row
 * removed and what the row held torn down, and a row is never left behind
 * because another row had its key. A development build reports the shared
 * key once for the list (WF-419).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, whenSettled, isMinifiedBuild } from './helpers/load-framework.js'

describe.skipIf(!hasFeature('lists'))('a keyed list with two items under one key', () => {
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

    const lis = () => Array.from(container.querySelectorAll('li'))
    const shown = () => lis().map((li) => li.textContent)

    // Rows a and b share the key 1; c has the key 2.
    async function mount() {
        const name = 'ldk-' + (++seq)
        wildflower.component(name, { state: { rows: [{ id: 1, label: 'a' }, { id: 1, label: 'b' }, { id: 2, label: 'c' }] } })
        container.innerHTML = `<div data-component="${name}">
            <ul data-list="rows" data-key="id"><template><li data-bind="label"></li></template></ul>
        </div>`
        wildflower.scan(container)
        await whenSettled()
        expect(shown()).toEqual(['a', 'b', 'c'])
        return wildflower.getComponent(name)
    }

    it('the array replaced by just the second of the two leaves one row, its own', async () => {
        const c = await mount()
        const rowOfB = lis()[1]
        c.rows = [c.rows[1]]
        await whenSettled()
        expect(shown()).toEqual(['b'])
        expect(lis()[0]).toBe(rowOfB)
    })

    it('the array replaced by just the first of the two leaves one row, its own', async () => {
        const c = await mount()
        const rowOfA = lis()[0]
        c.rows = [c.rows[0]]
        await whenSettled()
        expect(shown()).toEqual(['a'])
        expect(lis()[0]).toBe(rowOfA)
    })

    it('one of the two removed with splice leaves the other and the rest', async () => {
        const c = await mount()
        c.rows.splice(0, 1)
        await whenSettled()
        expect(shown()).toEqual(['b', 'c'])
        c.rows.splice(0, 1)
        await whenSettled()
        expect(shown()).toEqual(['c'])
    })

    it('both stay in their rows through a change elsewhere in the array', async () => {
        const c = await mount()
        const [rowOfA, rowOfB] = lis()
        c.rows = [c.rows[0], c.rows[1], { id: 3, label: 'd' }]
        await whenSettled()
        expect(shown()).toEqual(['a', 'b', 'd'])
        expect(lis()[0]).toBe(rowOfA)
        expect(lis()[1]).toBe(rowOfB)
    })

    it('the two exchanged keep their rows, in the new order', async () => {
        const c = await mount()
        const [rowOfA, rowOfB] = lis()
        c.rows = [c.rows[1], c.rows[0], c.rows[2]]
        await whenSettled()
        expect(shown()).toEqual(['b', 'a', 'c'])
        expect(lis()[0]).toBe(rowOfB)
        expect(lis()[1]).toBe(rowOfA)
    })

    it('new objects under the shared key leave as many rows as there are objects', async () => {
        const c = await mount()
        c.rows = [{ id: 1, label: 'x' }]
        await whenSettled()
        expect(shown()).toEqual(['x'])
        c.rows = [{ id: 1, label: 'y' }, { id: 1, label: 'z' }, { id: 1, label: 'w' }]
        await whenSettled()
        expect(shown()).toEqual(['y', 'z', 'w'])
        c.rows = []
        await whenSettled()
        expect(shown()).toEqual([])
    })

    // What a list prints about its keys, through the changes a test makes.
    async function printedBy(rows, change) {
        const name = 'ldk-warn-' + (++seq)
        const printed = []
        const realWarn = console.warn
        console.warn = (...a) => { printed.push(a.map(String).join(' ')) }
        try {
            wildflower.component(name, { state: { rows } })
            container.innerHTML = `<div data-component="${name}">
                <ul data-list="rows" data-key="id"><template><li data-bind="label"></li></template></ul>
            </div>`
            wildflower.scan(container)
            await whenSettled()
            if (change) { change(wildflower.getComponent(name)); await whenSettled() }
        } finally {
            console.warn = realWarn
        }
        return printed.filter((line) => line.includes('[WF-419]'))
    }

    it('a development build reports the shared key once, with the list and the key', async () => {
        const said = await printedBy([{ id: 1, label: 'a' }, { id: 1, label: 'b' }, { id: 2, label: 'c' }], (c) => {
            c.rows.push({ id: 2, label: 'd' })
        })
        if (isMinifiedBuild()) {
            expect(said).toEqual([])
        } else {
            expect(said.length).toBe(1)
            expect(said[0]).toContain('"rows"')
            expect(said[0]).toContain('key 1')
        }
    })

    it('a list whose keys are all different is not reported, nor one that gains a shared key and is then reported once', async () => {
        expect(await printedBy([{ id: 1, label: 'a' }, { id: 2, label: 'b' }])).toEqual([])
        const later = await printedBy([{ id: 1, label: 'a' }, { id: 2, label: 'b' }], (c) => {
            c.rows.push({ id: 2, label: 'again' })
        })
        expect(later.length).toBe(isMinifiedBuild() ? 0 : 1)
    })

    it('a shared key of any kind renders both rows: a BigInt, a symbol, an object', async () => {
        const tag = Symbol('tag')
        const shared = { toString() { return 'one' } }
        for (const key of [1n, tag, shared]) {
            const name = 'ldk-kind-' + (++seq)
            wildflower.component(name, { state: { rows: [] } })
            container.innerHTML = `<div data-component="${name}">
                <ul data-list="rows" data-key="id"><template><li data-bind="label"></li></template></ul>
            </div>`
            wildflower.scan(container)
            await whenSettled()
            wildflower.getComponent(name).rows = [{ id: key, label: 'a' }, { id: key, label: 'b' }]
            await whenSettled()
            expect(shown()).toEqual(['a', 'b'])
        }
    })

    it('a component inside the row that left is destroyed, and the one that stayed is not', async () => {
        const name = 'ldk-nest-' + (++seq), child = 'ldk-child-' + seq
        const destroyed = []
        wildflower.component(child, { state: { tag: '' }, init() { this.tag = this.element.getAttribute('data-tag') }, destroy() { destroyed.push(this.tag) } })
        wildflower.component(name, { state: { rows: [{ id: 1, label: 'a' }, { id: 1, label: 'b' }] } })
        container.innerHTML = `<div data-component="${name}">
            <ul data-list="rows" data-key="id"><template><li><span data-bind="label"></span><i data-component="${child}" data-bind-attr="{ 'data-tag': label }"></i></li></template></ul>
        </div>`
        wildflower.scan(container)
        await whenSettled()
        await new Promise((r) => setTimeout(r, 60))
        const c = wildflower.getComponent(name)
        c.rows = [c.rows[1]]
        await whenSettled()
        await new Promise((r) => setTimeout(r, 60))
        expect(lis().length).toBe(1)
        expect(destroyed).toEqual(['a'])
    })
})
