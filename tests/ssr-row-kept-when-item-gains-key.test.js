/**
 * Server markup need not show the field a list is keyed by. When an item is
 * replaced by one that carries its key, the row the server sent for it stays
 * the same element, with the focus and the text typed into it. A row never
 * passes to another record.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('ssr') ? describe : describe.skip
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('a server-rendered row whose item gains its key', () => {
    let wildflower
    let container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { if (container && container.parentNode) container.parentNode.removeChild(container) })

    const rows = () => [...container.querySelectorAll('ul > li')]
    const names = () => rows().map(r => r.querySelector('b').textContent)
    const typed = () => rows().map(r => r.querySelector('input').value)
    const mount = async (count, keyed) => {
        const c = `gk-${++seq}`
        wildflower.component(c, { state: { items: [] } })
        const li = (i) => `<li${keyed ? ` data-key="${i}"` : ''}><b data-bind="name">n${i}</b><input></li>`
        container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul data-list="items" data-key="id"><template><li><b data-bind="name"></b><input></li></template>${Array.from({ length: count }, (_, i) => li(i + 1)).join('')}</ul></div>`
        wildflower.scan(container)
        await settle(250)
        const row = rows()[1]
        const input = row.querySelector('input')
        input.value = 'half a wo'
        input.focus()
        return { c: wildflower.getComponent(c), row, input }
    }

    for (const count of [3, 6, 40]) for (const keyed of [true, false]) {
        it(`${count} rows${keyed ? ' that show their keys' : ''}: one item is replaced`, async () => {
            const { c, row, input } = await mount(count, keyed)
            c.items[1] = { id: 2, name: 'B2' }
            await settle()
            expect(names().slice(0, 3)).toEqual(['n1', 'B2', 'n3'])
            expect(rows().length).toBe(count)
            expect(rows()[1]).toBe(row)
            expect(document.activeElement).toBe(input)
            expect(input.value).toBe('half a wo')
            // The row follows its item from here on.
            c.items[1].name = 'B3'
            await settle()
            expect(names()[1]).toBe('B3')
            c.items[1] = { id: 2, name: 'B4' }
            await settle()
            expect(names()[1]).toBe('B4')
            expect(rows()[1]).toBe(row)
            expect(input.value).toBe('half a wo')
        })
    }

    it('rows that show their keys stay when every item is replaced', async () => {
        const { c, row, input } = await mount(6, true)
        c.items = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, name: `N${i + 1}` }))
        await settle()
        expect(names()).toEqual(['N1', 'N2', 'N3', 'N4', 'N5', 'N6'])
        expect(rows()[1]).toBe(row)
        expect(document.activeElement).toBe(input)
        expect(typed()[1]).toBe('half a wo')
    })

    it('typed text does not pass to a record with another key', async () => {
        const { c } = await mount(6, true)
        c.items[1] = { id: 77, name: 'other' }
        await settle()
        expect(names()).toEqual(['n1', 'other', 'n3', 'n4', 'n5', 'n6'])
        expect(typed()[1]).toBe('')
    })

    for (const keyed of [true, false]) it(`typed text does not pass to another record when the items come back in another order${keyed ? ', the rows showing their keys' : ''}`, async () => {
        const { c } = await mount(6, keyed)
        c.items = [6, 5, 4, 3, 2, 1].map(id => ({ id, name: `N${id}` }))
        await settle()
        expect(names()).toEqual(['N6', 'N5', 'N4', 'N3', 'N2', 'N1'])
        expect(typed().filter((t, i) => t !== '' && names()[i] !== 'N2')).toEqual([])
    })

    it('a new first record starts empty', async () => {
        const { c } = await mount(6, false)
        rows()[0].querySelector('input').value = 'for n1'
        c.items.unshift({ id: 9, name: 'new' })
        await settle()
        expect(names()).toEqual(['new', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6'])
        expect(typed()[0]).toBe('')
    })
})
