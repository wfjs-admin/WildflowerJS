/**
 * A list row shows what its item has now. When a field goes away, because the
 * item is replaced by one without it or the field is set to undefined, the
 * text bound to it is cleared, whatever else the row binds. Text a server
 * rendered for a field the data never had stays.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIf = hasFeature('lists') ? describe : describe.skip
const settle = (ms = 100) => new Promise(r => setTimeout(r, ms))
let seq = 0

describeIf('a list row whose item loses a field', () => {
    let wildflower
    let container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { if (container && container.parentNode) container.parentNode.removeChild(container) })

    const notes = () => [...container.querySelectorAll('.note')].map(el => ('value' in el ? el.value : el.textContent))
    const items = () => [{ id: 1, name: 'Ann', note: 'late' }, { id: 2, name: 'Bob', note: 'paid' }]

    const ROWS = {
        'text only': ['<b data-bind="name"></b>'],
        'an expression': [`<b data-bind="name + '!'"></b>`],
        'a component field': ['<b data-bind="label"></b>'],
        'an item computed': ['<b data-bind="shout"></b>', { shout(item) { return String(item.name).toUpperCase() } }],
        'data-show': ['<b data-bind="name" data-show="id > 0"></b>'],
        'data-render': ['<b data-bind="name" data-render="id > 0"></b>'],
        'a class over component state': ['<b data-bind="name" data-bind-class="{ sel: id === selected }"></b>'],
        'a store': ['<b data-bind="$rfgStore.word"></b>'],
    }
    const mount = async (extra, computed, { note = '<i class="note" data-bind="note"></i>', state = {} } = {}) => {
        const c = `rfg-${++seq}`
        wildflower.store('rfgStore', { state: { word: 'w' } })
        wildflower.component(c, { state: { items: items(), label: 'L', selected: 1, ...state }, ...(computed ? { computed } : {}) })
        container.innerHTML = `<div data-component="${c}"><ul data-list="items" data-key="id"><template><li>${note}${extra}</li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        expect(notes()).toEqual(['late', 'paid'])
        return wildflower.getComponent(c)
    }

    for (const [label, [extra, computed]] of Object.entries(ROWS)) {
        it(`the array is replaced: a row with ${label}`, async () => {
            const c = await mount(extra, computed)
            c.items = [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bob', note: 'paid' }]
            await settle()
            expect(notes()).toEqual(['', 'paid'])
            c.items = items()
            await settle()
            expect(notes()).toEqual(['late', 'paid'])
        })

        it(`the item is replaced, and the field is set to undefined: a row with ${label}`, async () => {
            const c = await mount(extra, computed)
            c.items[0] = { id: 1, name: 'Ann' }
            await settle()
            expect(notes()).toEqual(['', 'paid'])
            c.items[1].note = undefined
            await settle()
            expect(notes()).toEqual(['', ''])
            c.items[1].note = 'back'
            await settle()
            expect(notes()).toEqual(['', 'back'])
        })
    }

    it('a field of an object in the item', async () => {
        const c = await mount(`<b data-bind="name + '!'"></b>`, null, {
            note: '<i class="note" data-bind="info.note"></i>',
            state: { items: [{ id: 1, name: 'Ann', info: { note: 'late' } }, { id: 2, name: 'Bob', info: { note: 'paid' } }] }
        })
        c.items = [{ id: 1, name: 'Ann', info: {} }, { id: 2, name: 'Bob' }]
        await settle()
        expect(notes()).toEqual(['', ''])
    })

    const LONG = {
        'an expression': [`<b data-bind="name + '!'"></b>`],
        'a class over a store': [`<b data-bind="name" data-bind-class="{ on: $rfgStore.word === 'w' }"></b>`],
        'a class over an item computed': [`<b data-bind="name" data-bind-class="{ on: loud }"></b>`, { loud(item) { return !!item.name } }],
        'a style over component state': [`<b data-bind="name" data-bind-style="{ color: label === 'L' ? 'red' : 'blue' }"></b>`],
        'an attribute over component state': [`<b data-bind="name" data-bind-attr="{ title: label }"></b>`],
    }
    for (const [label, [extra, computed]] of Object.entries(LONG)) it(`a long list, assigned at once: ${label}`, async () => {
        const c = await mount(extra, computed)
        const long = (note) => Array.from({ length: 300 }, (_, i) => ({ id: i + 10, name: `n${i}`, ...(note && { note }) }))
        c.items = long('late')
        await settle()
        expect(new Set(notes())).toEqual(new Set(['late']))
        c.items = long()
        await settle()
        expect(notes().length).toBe(300)
        expect(new Set(notes())).toEqual(new Set(['']))
    })

    it('text the template came with stays while the field has never had a value', async () => {
        const c = `rfg-${++seq}`
        wildflower.component(c, { state: { items: [{ id: 1, name: 'Ann' }] } })
        container.innerHTML = `<div data-component="${c}"><ul data-list="items" data-key="id"><template><li><i class="note" data-bind="note">none</i><b data-bind="name + '!'"></b></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        expect(notes()).toEqual(['none'])
        wildflower.getComponent(c).items[0].name = 'Bea'
        await settle()
        expect(notes()).toEqual(['none'])
    })

    for (const [label, extra] of [['text only', '<b data-bind="name"></b>'], ['a store', '<b data-bind="$rfgStore.word"></b>']]) {
        it(`a field that arrived by a write, then went with the item: a row with ${label}`, async () => {
            const c = `rfg-${++seq}`
            wildflower.store('rfgStore', { state: { word: 'w' } })
            wildflower.component(c, { state: { items: [{ id: 1, name: 'Ann' }] } })
            container.innerHTML = `<div data-component="${c}"><ul data-list="items" data-key="id"><template><li><i class="note" data-bind="note"></i>${extra}</li></template></ul></div>`
            wildflower.scan(container)
            await settle()
            const inst = wildflower.getComponent(c)
            inst.items[0].note = 'late'
            await settle()
            inst.items[0].note = 'later'
            await settle()
            expect(notes()).toEqual(['later'])
            inst.items = [{ id: 1, name: 'Ann' }]
            await settle()
            expect(notes()).toEqual([''])
        })
    }

    it('an input bound to the field', async () => {
        const c = await mount(`<b data-bind="name + '!'"></b>`, null, { note: '<input class="note" data-bind="note">' })
        c.items = [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bob', note: 'paid' }]
        await settle()
        expect(notes()).toEqual(['', 'paid'])
    })

    it('a row of a list inside a row', async () => {
        const c = `rfg-${++seq}`
        wildflower.component(c, { state: { groups: [{ id: 1, items: items() }] } })
        container.innerHTML = `<div data-component="${c}"><div data-list="groups" data-key="id"><template><ul data-list="items" data-key="id"><template><li><i class="note" data-bind="note"></i><b data-bind="name + '!'"></b></li></template></ul></template></div></div>`
        wildflower.scan(container)
        await settle()
        expect(notes()).toEqual(['late', 'paid'])
        wildflower.getComponent(c).groups[0].items = [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bob', note: 'paid' }]
        await settle()
        expect(notes()).toEqual(['', 'paid'])
    })

    if (hasFeature('ssr')) {
        const adopt = async (extra, seeded) => {
            const c = `rfg-${++seq}`
            wildflower.component(c, { state: { items: [], label: 'L' } })
            const row = (id, note, name) => `<li data-key="${id}"><i class="note"${seeded ? ' data-bind="note"' : ' data-bind="note"'}>${note}</i>${extra(name)}</li>`
            container.innerHTML = `<div data-component="${c}" data-ssr="true"><ul data-list="items" data-key="id"><template><li><i class="note" data-bind="note"></i>${extra('')}</li></template>${row(1, 'late', 'Ann')}${row(2, 'paid', 'Bob')}</ul></div>`
            wildflower.scan(container)
            await settle(250)
            return wildflower.getComponent(c)
        }
        it('a server-rendered row keeps its text at startup and clears it with the field', async () => {
            const c = await adopt((name) => `<b data-bind="name">${name}</b>`, true)
            expect(notes()).toEqual(['late', 'paid'])
            c.items = items()
            await settle()
            expect(notes()).toEqual(['late', 'paid'])
            c.items = [{ id: 1, name: 'Ann' }, { id: 2, name: 'Bob', note: 'paid' }]
            await settle()
            expect(notes()).toEqual(['', 'paid'])
        })
    }
})
