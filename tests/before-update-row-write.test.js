/**
 * beforeUpdate and a write to a field of a list row.
 *
 * A row's field is written to its DOM with the write. The component that
 * renders the list has its beforeUpdate run first, so the hook sees the row
 * as it was, once for the frame, for a list over the component's own state
 * and for a list over a store.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suite = hasFeature('lists') ? describe : describe.skip
const itIfSsr = hasFeature('ssr') ? it : it.skip

function ensureComponentScanning(wildflower) {
    if (wildflower._setupDynamicComponentDetection) wildflower._setupDynamicComponentDetection()
}

const settle = (ms = 200) => new Promise(r => setTimeout(r, ms))
let seq = 0

suite('beforeUpdate and a write to a row field', () => {
    let wildflower
    let container

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        container.remove()
    })

    const text = (sel) => [...container.querySelectorAll(sel)].map(e => e.textContent.trim()).join('')
    // Everything the lists show: markup, classes, styles and attributes.
    const shown = () => [...container.querySelectorAll('.list')].map(e => e.innerHTML).join('|')

    async function mount(html) {
        container.innerHTML = html
        ensureComponentScanning(wildflower)
        await settle()
    }

    const ROWS = '<template><li data-bind-class="{ on: on }"><span class="t" data-bind="t"></span></li></template>'
    const items = () => [{ id: 1, t: 'a', on: false, c: 'red' }, { id: 2, t: 'b', on: false, c: 'red' }]

    // One row template per kind of binding, with the write that changes it.
    const KINDS = [
        ['text in a child', '<li><span data-bind="t"></span></li>', i => { i.items[1].t = 'c' }],
        ['text on the row', '<li data-bind="t"></li>', i => { i.items[1].t = 'c' }],
        ['text from an expression', '<li><span data-bind="t + \'!\'"></span></li>', i => { i.items[1].t = 'c' }],
        ['two bindings on one field', '<li><span data-bind="t"></span><b data-bind="t"></b></li>', i => { i.items[1].t = 'c' }],
        ['the object form of a class on the row', '<li data-bind-class="{ on: on }"><span data-bind="t"></span></li>', i => { i.items[1].on = true }],
        ['the ternary form of a class on a child', '<li><i data-bind-class="on ? \'yes\' : \'no\'"></i></li>', i => { i.items[1].on = true }],
        ['a style', '<li><i data-bind-style="{ color: c }"></i></li>', i => { i.items[1].c = 'green' }],
        ['an attribute', '<li><a data-bind-attr="{ title: t }"></a></li>', i => { i.items[1].t = 'c' }],
        ['an element shown by a field', '<li><em data-show="on">x</em></li>', i => { i.items[1].on = true }],
        ['an element rendered by a field', '<li><em data-render="on">x</em></li>', i => { i.items[1].on = true }],
        ['a field of a row that holds a list', '<li><b data-bind="t"></b><ol data-list="subs" data-key="id"><template><li data-bind="t"></li></template></ol></li>', i => { i.items[1].t = 'c' }],
        ['a field of a row inside a row', '<li><b data-bind="t"></b><ol data-list="subs" data-key="id"><template><li data-bind="t"></li></template></ol></li>', i => { i.items[1].subs[0].t = 'c' }]
    ]

    it.each(KINDS)('%s', async (label, row, write) => {
        const name = `bu-row-kind-${++seq}`
        const log = []
        let instance
        wildflower.component(name, {
            state: { items: items().map(item => ({ ...item, subs: [{ id: 1, t: 'x' }, { id: 2, t: 'y' }] })) },
            init() { instance = this },
            beforeUpdate() { log.push(['before', shown()]) },
            onUpdate() { log.push(['after', shown()]) }
        })
        await mount(`<div data-component="${name}"><ul class="list" data-list="items" data-key="id"><template>${row}</template></ul></div>`)
        const was = shown()
        expect(log).toEqual([])

        write(instance)
        await settle()
        const now = shown()
        expect(now).not.toBe(was)
        expect(log).toEqual([['before', was], ['after', now]])
    })

    it('a row of a list over a store', async () => {
        const n = ++seq
        const store = `buStore${n}`
        const name = `bu-row-store-${n}`
        const log = []
        wildflower.store(store, { state: { items: items() } })
        wildflower.component(name, {
            beforeUpdate() { log.push(['before', text('.t')]) },
            onUpdate() { log.push(['after', text('.t')]) }
        })
        await mount(`<div data-component="${name}"><ul data-list="$${store}.items" data-key="id">${ROWS}</ul></div>`)
        expect(text('.t')).toBe('ab')

        wildflower.getStore(store).items[1].t = 'c'
        await settle()
        expect(log).toEqual([['before', 'ab'], ['after', 'ac']])
    })

    it('two lists over the same rows run the hook once for a write', async () => {
        const name = `bu-row-two-${++seq}`
        const log = []
        let instance
        wildflower.component(name, {
            state: { items: items() },
            init() { instance = this },
            beforeUpdate() { log.push(['before', text('.t')]) }
        })
        await mount(`<div data-component="${name}"><ul data-list="items" data-key="id">${ROWS}</ul><ol data-list="items" data-key="id">${ROWS}</ol></div>`)
        expect(text('.t')).toBe('abab')

        instance.items[1].t = 'c'
        await settle()
        expect(log).toEqual([['before', 'abab']])
        expect(text('.t')).toBe('acac')
    })

    it('three writes in one turn run the hook once, with the DOM as it was before the first', async () => {
        const name = `bu-row-seq-${++seq}`
        const log = []
        let instance
        wildflower.component(name, {
            state: { items: items(), title: 'x' },
            init() { instance = this },
            beforeUpdate() { log.push(text('.t')) }
        })
        await mount(`<div data-component="${name}"><ul data-list="items" data-key="id">${ROWS}</ul></div>`)

        instance.items[0].t = 'p'
        instance.items[1].t = 'q'
        instance.title = 'y'
        await settle()
        expect(log).toEqual(['ab'])
    })

    it('a beforeUpdate that writes state on a row write', async () => {
        const name = `bu-row-writes-${++seq}`
        const log = []
        let instance
        wildflower.component(name, {
            state: { items: items(), note: '' },
            init() { instance = this },
            beforeUpdate() {
                log.push(text('.t'))
                if (this.note === '') this.note = 'was ' + text('.t')
            }
        })
        await mount(`<div data-component="${name}"><b class="note" data-bind="note"></b><ul data-list="items" data-key="id">${ROWS}</ul></div>`)

        instance.items[1].t = 'c'
        await settle()
        expect(log[0]).toBe('ab')
        expect(text('.note')).toBe('was ab')
        expect(text('.t')).toBe('ac')

        instance.items[0].t = 'z'
        await settle()
        expect(log[log.length - 1]).toBe('ac')
        expect(text('.t')).toBe('zc')
    })

    itIfSsr('a row sent by the server', async () => {
        const name = `bu-row-ssr-${++seq}`
        const log = []
        let instance
        wildflower.component(name, {
            state: { items: [] },
            init() { instance = this },
            beforeUpdate() { log.push(['before', text('.t')]) },
            onUpdate() { log.push(['after', text('.t')]) }
        })
        const row = (seed, t) => `<li${seed ? ` data-seed='${seed}'` : ''} data-bind-class="{ on: on }"><span class="t" data-bind="t">${t}</span></li>`
        container.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="items" data-key="id">
            <template>${row(null, '')}</template>
            ${row('{"id":1,"t":"a","on":false}', 'a')}${row('{"id":2,"t":"b","on":false}', 'b')}
        </ul></div>`
        wildflower.scan(container)
        await settle(300)
        expect(text('.t')).toBe('ab')
        log.length = 0

        instance.items[1].t = 'c'
        await settle()
        expect(log).toEqual([['before', 'ab'], ['after', 'ac']])
    })

    it('a component with no beforeUpdate still writes the row with the write', async () => {
        const name = `bu-row-none-${++seq}`
        let instance
        wildflower.component(name, { state: { items: items() }, init() { instance = this } })
        await mount(`<div data-component="${name}"><ul data-list="items" data-key="id">${ROWS}</ul></div>`)

        instance.items[1].t = 'c'
        expect(text('.t')).toBe('ac')
    })
})
