/**
 * Rows whose items do not all have the same fields. Each row's bindings read
 * that row's item: a field only some items have is absent on the others, in a
 * short list and in a long one, however the rows arrive.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 120) => new Promise((r) => setTimeout(r, ms))
let seq = 0

const has = (li) => li.classList.contains('hot')
const shown = (el) => getComputedStyle(el).display !== 'none'

// [what it is, the row's markup, whether a row reads as having the field]
const GRID = [
    ['class object on the row', '<li data-bind-class="{ hot: hot }"><b data-bind="id"></b></li>', has],
    ['class that compares', `<li data-bind-class="{ hot: kind === 'x' }"><b data-bind="id"></b></li>`, has],
    ['class expression', `<li data-bind-class="hot ? 'hot' : ''"><b data-bind="id"></b></li>`, has],
    ['class with component state', '<li data-bind-class="{ hot: hot && open }"><b data-bind="id"></b></li>', has],
    ['class from the position and a field', '<li data-bind-class="{ hot: hot && _index < _length }"><b data-bind="id"></b></li>', has],
    ['class named by the field', '<li data-bind-class="hot"><b data-bind="id"></b></li>', has],
    ['class from a computed', '<li data-bind-class="{ hot: isHot }"><b data-bind="id"></b></li>', has],
    ['class from a method call', `<li data-bind-class="{ hot: (kind || '').startsWith('x') }"><b data-bind="id"></b></li>`, has, true],
    ['class inside the row', '<li><i data-bind-class="{ hot: hot }"></i><b data-bind="id"></b></li>', (li) => has(li.querySelector('i'))],
    ['text', `<li><i data-bind="hot ? 'yes' : 'no'"></i><b data-bind="id"></b></li>`, (li) => li.querySelector('i').textContent === 'yes'],
    ['attribute', `<li data-bind-attr="{ title: hot ? 'yes' : 'no' }"><b data-bind="id"></b></li>`, (li) => li.title === 'yes'],
    ['show', '<li><i data-show="hot">x</i><b data-bind="id"></b></li>', (li) => shown(li.querySelector('i'))]
]

describe.skipIf(!hasFeature('lists'))('rows whose items have different fields', () => {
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
    afterEach(() => {
        host.remove()
        wildflower._useCSPSafeEvaluation = false
        wildflower.options.forceCSPMode = false
    })

    const items = (from, count) => Array.from({ length: count }, (_, i) =>
        ((from + i) % 4 === 1 ? { id: from + i, hot: 'hot', kind: 'x' } : { id: from + i }))

    async function mount(row, state) {
        const name = `lof-${++seq}`
        let ctx
        wildflower.component(name, {
            state: { open: true, ...state },
            computed: { isHot(item) { return item.hot === 'hot' } },
            init() { ctx = this }
        })
        host.innerHTML = `<div data-component="${name}"><ul data-list="items"><template>${row}</template></ul></div>`
        wildflower.scan(host)
        await settle()
        return ctx
    }

    for (const csp of [false, true]) {
        for (const [what, row, read, needsEval] of GRID) {
            if (csp && needsEval) continue
            for (const count of [9, 12]) {
                it(`${what}, ${count} rows${csp ? ', without eval' : ''}`, async () => {
                    if (csp) wildflower.config({ forceCSPMode: true })
                    const ctx = await mount(row, { items: items(0, count) })
                    const check = () => expect([...host.querySelectorAll('li')].filter(read).map((li) => +li.querySelector('b').textContent))
                        .toEqual(ctx.items.filter((it) => it.hot).map((it) => it.id))
                    check()

                    ctx.items.push(...items(100, 12))
                    await settle()
                    check()

                    ctx.items = items(201, 12)
                    await settle()
                    check()

                    ctx.items[0].hot = ctx.items[0].kind = undefined
                    await settle()
                    check()
                })
            }
        }
    }

    it("a field a row lacks reads the component's value of that name", async () => {
        const ctx = await mount('<li data-bind-class="{ hot: hot }"><b data-bind="id"></b></li>',
            { hot: true, items: Array.from({ length: 12 }, (_, id) => (id % 3 ? { id } : { id, hot: false })) })
        const lit = () => [...host.querySelectorAll('li')].filter(has).map((li) => +li.querySelector('b').textContent)
        expect(lit()).toEqual(ctx.items.filter((it) => it.id % 3).map((it) => it.id))
    })
})
