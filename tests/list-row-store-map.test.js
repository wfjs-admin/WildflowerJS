/**
 * A list row that looks itself up in a store: `$cart.picked[id]`,
 * `($cart.ids).includes(id)`. The row follows an entry that is added, changed,
 * or removed in place, whichever binding does the looking up.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))
const shown = (el) => getComputedStyle(el).display !== 'none'
let seq = 0

// [the lookup, turn row 2 on, turn it off again]
const LOOKUPS = [
    ['$S.picked[id]', (s) => { s.picked[2] = true }, (s) => { delete s.picked[2] }],
    ['($S.picked || {})[id]', (s) => { s.picked[2] = true }, (s) => { s.picked[2] = false }],
    ['($S.ids).includes(id)', (s) => { s.ids.push(2) }, (s) => { s.ids.splice(0, 1) }],
    ['$S.info[id].open', (s) => { s.info[2].open = true }, (s) => { s.info[2].open = false }],
    ['$S.ui.picked[id]', (s) => { s.ui.picked[2] = true }, (s) => { s.ui.picked = {} }],
    ['$S.late && $S.late[id]', (s) => { s.late = {}; s.late[2] = true }, (s) => { s.late[2] = false }]
]

// [the binding, its markup for a lookup, whether the row is on]
const BINDINGS = [
    ['show', (e) => `<li><b data-show="${e}">x</b></li>`, (li) => shown(li.querySelector('b'))],
    ['show on the row', (e) => `<li data-show="${e}">x</li>`, (li) => shown(li)],
    ['show, negated', (e) => `<li><b data-show="!(${e})">x</b></li>`, (li) => !shown(li.querySelector('b'))],
    ['render', (e) => `<li><i><b data-render="${e}">x</b></i></li>`, (li) => !!li.querySelector('b')],
    ['class', (e) => `<li data-bind-class="{ on: ${e} }"></li>`, (li) => li.classList.contains('on')],
    ['text', (e) => `<li><b data-bind="${e} ? 'on' : 'off'"></b></li>`, (li) => li.querySelector('b').textContent === 'on'],
    ['text on the row', (e) => `<li data-bind="${e} ? 'on' : 'off'"></li>`, (li) => li.textContent === 'on'],
    ['html', (e) => `<li><b data-bind-html="${e} ? 'on' : 'off'"></b></li>`, (li) => li.querySelector('b').innerHTML === 'on'],
    ['class and show', (e) => `<li data-bind-class="{ on: ${e} }"><b data-show="${e}">x</b></li>`, (li) => li.classList.contains('on') && shown(li.querySelector('b'))],
    ['attribute', (e) => `<li data-bind-attr="{ title: ${e} ? 'on' : 'off' }"></li>`, (li) => li.title === 'on']
]

describe.skipIf(!hasFeature('lists'))('a list row that looks itself up in a store', () => {
    let wildflower
    let host

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })
    beforeEach(() => {
        resetFramework()
        host = document.createElement('div')
        document.body.appendChild(host)
    })
    afterEach(() => host.remove())

    const mount = async (markup, count) => {
        const name = `lrsm${++seq}`
        wildflower.store(name, {
            state: {
                picked: {}, ids: [], ui: { picked: {} }, late: null,
                info: Object.fromEntries(Array.from({ length: count + 1 }, (_, i) => [i + 1, { open: false }]))
            }
        })
        let ctx
        wildflower.component(`${name}-list`, {
            state: { items: Array.from({ length: count }, (_, i) => ({ id: i + 1 })) },
            init() { ctx = this }
        })
        const box = document.createElement('div')
        host.replaceChildren(box)
        box.innerHTML = `<div data-component="${name}-list"><ul data-list="items" data-key="id"><template>${markup.replaceAll('$S', '$' + name)}</template></ul></div>`
        wildflower.scan(box)
        await settle()
        return { store: wildflower.getStore(name), ctx }
    }
    const rows = () => [...host.querySelectorAll('li')]

    for (const [kind, markup, on] of BINDINGS) {
        it(`${kind}: follows an entry changed in place`, async () => {
            const wrong = []
            for (const [lookup, turnOn, turnOff] of LOOKUPS) {
                for (const count of [3, 12]) {
                    const { store, ctx } = await mount(markup(lookup), count)
                    const check = (what, want) => {
                        const got = rows().map((li, i) => (on(li) ? i + 1 : 0)).filter(Boolean).join()
                        if (got !== want) wrong.push(`${lookup}, ${count} rows, ${what}: on ${got || 'none'}, not ${want || 'none'}`)
                    }
                    check('drawn', '')
                    turnOn(store); await settle(); check('turned on', '2')
                    turnOff(store); await settle(); check('turned off', '')
                    ctx.items.push({ id: count + 1 }); await settle()
                    turnOn(store); await settle(); check('on again, with a row added', '2')
                }
            }
            expect(wrong).toEqual([])
        }, 30000)
    }

    it('lets go of the store when the list goes away', async () => {
        const { store } = await mount('<li><b data-show="$S.picked[id]">x</b></li>', 3)
        host.replaceChildren()
        await settle()
        store.picked[2] = true
        await settle()
        expect(rows()).toEqual([])
    })
})
