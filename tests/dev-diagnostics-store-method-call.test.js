/**
 * WF-522 for stores: a binding that calls a method on a store's field,
 * `$cart.ids.includes(id)`, or a store's own method, `$cart.total()`, renders
 * nothing, so development builds say so and name what works in every mode.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms))
let seq = 0

describe.skipIf(isMinifiedBuild())('a method called on a store in a binding', () => {
    let wildflower
    let host
    let warn

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })
    beforeEach(() => {
        resetFramework()
        host = document.createElement('div')
        document.body.appendChild(host)
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    })
    afterEach(() => {
        warn.mockRestore()
        host.remove()
    })

    const mount = async (markup, inList = false) => {
        const name = `smc${++seq}`
        wildflower.store(name, {
            state: { ids: [2], who: 'Ann', picked: { 2: 'yes' }, tools: { double: (n) => n * 2 } },
            computed: { price() { return (n) => `$${n}` }, count() { return this.ids.length } },
            total() { return 5 }
        })
        wildflower.component(`${name}-c`, { state: { id: 2, items: [{ id: 2 }, { id: 3 }] } })
        const inner = markup.replaceAll('$S', '$' + name)
        host.innerHTML = `<div data-component="${name}-c">${inList
            ? `<ul data-list="items" data-key="id"><template><li>${inner}</li></template></ul>` : inner}</div>`
        wildflower.scan(host)
        await settle()
        return warn.mock.calls.map((c) => c.join(' ')).filter((t) => t.includes('[WF-522]'))
    }
    const allSaid = () => warn.mock.calls.map((c) => c.join(' ')).join('\n')

    for (const [what, markup, called] of [
        ['a built-in method on a field', '<b data-bind="$S.ids.includes(id)"></b>', 'ids.includes()'],
        ['one inside a longer expression', `<b data-bind-class="{ on: id > 1 && $S.who.startsWith('A') }"></b>`, 'who.startsWith()'],
        ['one in a condition', '<b data-show="$S.ids.includes(id)">x</b>', 'ids.includes()'],
        ['a method of the store', '<b data-bind="$S.total()"></b>', 'total()']
    ]) {
        it(`names ${what}`, async () => {
            const said = await mount(markup)
            expect(said.length).toBe(1)
            expect(said[0]).toContain(called)
            expect(allSaid()).toContain('Declare a computed')
        })
    }

    it.skipIf(!hasFeature('lists'))('says it once for a list, whatever the number of rows', async () => {
        expect((await mount('<b data-bind="$S.ids.includes(id)"></b>', true)).length).toBe(1)
    })

    for (const [what, markup] of [
        ['text', '<b data-bind="$S.total(id)"></b>'],
        ['a class', `<b data-bind-class="{ on: $S.total(id) }"></b>`],
        ['a style', `<b data-bind-style="{ order: $S.total(id) }"></b>`],
        ['an attribute', `<b data-bind-attr="{ title: $S.total(id) }"></b>`],
        ['a condition', '<b data-show="$S.total(id)"></b>']
    ]) {
        it.skipIf(!hasFeature('lists'))(`names a method of the store in ${what} of a row`, async () => {
            const said = await mount(markup, true)
            expect(said.length).toBe(1)
            expect(said[0]).toContain('total()')
        })
    }

    it.skipIf(!hasFeature('lists'))("says nothing about a method of the row's own value", async () => {
        expect(await mount(`<b data-bind="$item.id.toFixed(1)"></b><b data-bind-class="{ on: $this.id.toString() === '2' }"></b>`, true)).toEqual([])
        expect(host.querySelector('b').textContent).toBe('2.0')
    })

    it('says nothing about what works', async () => {
        const said = await mount([
            '$S.picked[id]', '($S.ids).includes(id)', '$S.count', '$S.count + 1', '$S.ids.length > 0', '$S.price(3)', '$S.tools.double(id)'
        ].map((e) => `<b data-bind="${e}"></b>`).join(''))
        expect(said).toEqual([])
        expect([...host.querySelectorAll('b')].map((b) => b.textContent)).toEqual(['yes', 'true', '1', '2', 'true', '$3', '4'])
    })
})
