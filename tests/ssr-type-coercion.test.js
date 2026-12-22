/**
 * What a data-type gives a server-rendered component when the page's text is
 * not what the type expects. A number or JSON that does not parse gives no
 * value, so the declared value stays; an empty number element still gives 0.
 * A boolean reads true for "true" in any case and for "1". Development builds
 * warn (WF-806) when a data-type="number" element's text is not a number.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
const plain = (v) => JSON.parse(JSON.stringify(v))
let seq = 0
const uname = (p) => `ssr-tc-${p}-${++seq}`

let wildflower
let container

const setup = () => {
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })
}

const adopt = async (name, def, inner, attrs = '') => {
    wildflower.component(name, def)
    container.innerHTML = `<div data-component="${name}" data-ssr="true" ${attrs}>${inner}</div>`
    wildflower.scan(container)
    await settle()
    return wildflower.getComponentsByType(name)[0]
}

describeIfSSR('SSR data-type: a value that does not parse', () => {
    setup()

    it('a number element whose text is not a number keeps the declared value', async () => {
        const inst = await adopt(uname('nan'), { state: { price: 5 } },
            '<span data-bind="price" data-type="number">$1,299.00</span>')
        expect(inst.state.price).toBe(5)
    })

    it('an empty number element still adopts 0', async () => {
        const inst = await adopt(uname('empty'), { state: { n: 5 } },
            '<span data-bind="n" data-type="number"></span>')
        expect(inst.state.n).toBe(0)
    })

    it('a number element that parses adopts the number', async () => {
        const inst = await adopt(uname('num'), { state: { n: 0 } },
            '<span data-bind="n" data-type="number"> -12.5 </span>')
        expect(inst.state.n).toBe(-12.5)
    })

    it('a row shows a formatted price and carries the number in data-seed', async () => {
        const inst = await adopt(uname('row'), { state: { products: [] } }, `
            <div data-list="products">
                <template><div class="p"><b data-bind="name"></b> $<span class="pr" data-bind="price.toFixed(2)"></span></div></template>
                <div class="p" data-seed='{"price":1299}'><b data-bind="name">Desk</b> $<span class="pr" data-bind="price.toFixed(2)">1299.00</span></div>
            </div>`)
        expect(plain(inst.state.products)).toEqual([{ name: 'Desk', price: 1299 }])
        expect(container.querySelector('.pr').textContent).toBe('1299.00')
        inst.state.products[0].price = 5
        await settle()
        expect(container.querySelector('.pr').textContent).toBe('5.00')
    })

    it('in a list row, a number that does not parse leaves the field out', async () => {
        const inst = await adopt(uname('rownan'), { state: { products: [] } }, `
            <div data-list="products">
                <template><div><b data-bind="name"></b><span data-bind="price" data-type="number"></span></div></template>
                <div><b data-bind="name">Desk</b><span data-bind="price" data-type="number">$1,299.00</span></div>
            </div>`)
        expect(plain(inst.state.products)).toEqual([{ name: 'Desk' }])
    })

    it('a json element that does not parse keeps the declared value', async () => {
        const inst = await adopt(uname('json'), { state: { tags: ['x'] } },
            '<span data-bind="tags" data-type="json">{not json</span>')
        expect(plain(inst.state.tags)).toEqual(['x'])
    })
})

describeIfSSR('SSR data-type="boolean"', () => {
    setup()

    it('reads true for "true" in any case and for "1"', async () => {
        const inst = await adopt(uname('bt'), { state: { a: false, b: false, c: false } }, `
            <span data-bind="a" data-type="boolean">TRUE</span>
            <span data-bind="b" data-type="boolean">True</span>
            <span data-bind="c" data-type="boolean"> 1 </span>`)
        expect([inst.state.a, inst.state.b, inst.state.c]).toEqual([true, true, true])
    })

    it('reads false for anything else, an empty element included', async () => {
        const inst = await adopt(uname('bf'), { state: { a: true, b: true, c: true, d: true } }, `
            <span data-bind="a" data-type="boolean">false</span>
            <span data-bind="b" data-type="boolean"></span>
            <span data-bind="c" data-type="boolean">0</span>
            <span data-bind="d" data-type="boolean">yes</span>`)
        expect([inst.state.a, inst.state.b, inst.state.c, inst.state.d]).toEqual([false, false, false, false])
    })

    it('a checkbox still reads its checked state', async () => {
        const inst = await adopt(uname('cb'), { state: { on: false, off: true } }, `
            <input type="checkbox" data-bind="on" data-type="boolean" value="0" checked>
            <input type="checkbox" data-bind="off" data-type="boolean" value="1">`)
        expect([inst.state.on, inst.state.off]).toEqual([true, false])
    })
})

describe.skipIf(isMinifiedBuild() || !hasFeature('ssr'))('WF-806: a data-type="number" element whose text is not a number', () => {
    setup()
    let lines, origWarn
    beforeEach(() => {
        lines = []
        origWarn = console.warn
        console.warn = (...a) => { lines.push(a.map(String).join(' ')) }
    })
    afterEach(() => { console.warn = origWarn })
    const hits = () => lines.filter(l => l.includes('WF-806') && !l.includes('Docs:'))

    it('warns, naming the field, the text, and data-seed', async () => {
        await adopt(uname('w1'), { state: { price: 0 } },
            '<span data-bind="price" data-type="number">$1,299.00</span>')
        expect(hits().length).toBe(1)
        expect(hits()[0]).toContain('price')
        expect(hits()[0]).toContain('$1,299.00')
        expect(lines.join('\n')).toContain('data-seed')
        expect(lines.join('\n')).toContain('without data-type')
    })

    it('is quiet for an empty element and for a number', async () => {
        await adopt(uname('w2'), { state: { a: 0, b: 0 } }, `
            <span data-bind="a" data-type="number"></span>
            <span data-bind="b" data-type="number">42</span>`)
        expect(hits().length).toBe(0)
    })
})
