/**
 * Which bindings in server-rendered markup give a component its starting
 * state. A plain path to the component's own state does (`title`,
 * `user.name`, `rows.1.label`, `items[0].name`). An expression does not: it
 * shows a derived value (`items.length`, `price.toFixed(2)`,
 * `count + ' items'`, `!archived`), so the declared value stays. Neither do a
 * store's or plugin's path (`$cart.count`), the parent's props (`props.title`,
 * `props:title`), or a path through `__proto__`.
 *
 * When one path is bound more than once, a form control's value wins over
 * text, then an element with data-type over one without, then the first in
 * the document.
 *
 * Development builds warn (WF-804) when an expression reads a state field
 * that nothing on the page fills: no plain binding and no data-seed.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip
const describeIfLists = hasFeature('ssr') && hasFeature('lists') ? describe : describe.skip
const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
const plain = (v) => JSON.parse(JSON.stringify(v))
let seq = 0
const uname = (p) => `ssr-paths-${p}-${++seq}`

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

describeIfSSR('SSR: an expression binding leaves the declared value', () => {
    setup()

    it('items.length keeps the declared array', async () => {
        const inst = await adopt(uname('len'), {
            state: { items: [] },
            add() { this.items.push('x') },
        }, '<p>You have <span class="c" data-bind="items.length">3</span> items</p><button class="add" data-action="add">+</button>')
        expect(Array.isArray(inst.state.items)).toBe(true)
        container.querySelector('.add').click()
        await settle(50)
        expect(inst.state.items.length).toBe(1)
        expect(container.querySelector('.c').textContent).toBe('1')
    })

    it('price.toFixed(2) keeps the declared number', async () => {
        const inst = await adopt(uname('fixed'), { state: { price: 12.5, qty: 2 } },
            '<span data-bind="price.toFixed(2)">12.50</span><span class="t" data-bind="price * qty">25</span>')
        expect(inst.state.price).toBe(12.5)
        inst.state.qty = 3
        await settle(50)
        expect(container.querySelector('.t').textContent).toBe('37.5')
    })

    it('a method call on a nested field keeps the field', async () => {
        const inst = await adopt(uname('upper'), { state: { user: { name: 'Ada', id: 1 } } },
            '<h2 data-bind="user.name.toUpperCase()">ADA</h2>')
        expect(plain(inst.state.user)).toEqual({ name: 'Ada', id: 1 })
    })

    it('operators, a ternary, and a negation add no keys to state', async () => {
        const inst = await adopt(uname('ops'), { state: { count: 2, isOnline: true, archived: false } }, `
            <span data-bind="count + ' items'">2 items</span>
            <span data-bind="isOnline ? 'Online' : 'Offline'">Online</span>
            <span data-bind="!archived">true</span>`)
        expect(Object.keys(plain(inst.state)).sort()).toEqual(['archived', 'count', 'isOnline'])
    })

    it('a path through __proto__ leaves the object and its prototype alone', async () => {
        const inst = await adopt(uname('proto'), { state: { user: { name: 'Ada' } } },
            '<span data-bind="user.__proto__" data-type="json">{"isAdmin":true}</span>')
        expect(plain(inst.state.user)).toEqual({ name: 'Ada' })
        expect(inst.state.user.isAdmin).toBeUndefined()
    })
})

describeIfSSR('SSR: paths that belong to something else', () => {
    setup()

    it('a store path adds nothing to the component', async () => {
        const store = uname('store')
        wildflower.store(store, { state: { count: 1 } })
        const inst = await adopt(uname('st'), { state: { title: '' } },
            `<h1 data-bind="title">Hi</h1><span data-bind="$${store}.count">1</span>`)
        expect(Object.keys(plain(inst.state))).toEqual(['title'])
    })

    it("a child's props binding gives it no props field", async () => {
        const child = uname('child')
        wildflower.component(child, { state: { n: 0 } })
        const parent = await adopt(uname('parent'), { state: { heading: 'Hello' } },
            `<div data-component="${child}" data-ssr="true" data-prop-title="heading">
               <b data-bind="props.title">Hello</b><i data-bind="props:title">Hello</i></div>`)
        const inst = wildflower.getComponentsByType(child)[0]
        expect(parent).toBeTruthy()
        expect(Object.keys(plain(inst.state))).toEqual(['n'])
    })
})

describeIfSSR('SSR: names beyond ASCII and a field named length', () => {
    setup()

    it('a name with an accent is a plain path', async () => {
        const inst = await adopt(uname('accent'), { state: { café: 'declared' } }, '<span data-bind="café">Paris</span>')
        expect(inst.state.café).toBe('Paris')
    })

    it('a field named length on an object is kept whatever the binding order', async () => {
        const a = await adopt(uname('len-first'), { state: {} },
            '<b data-bind="size.length">3</b><b data-bind="size.width">4</b>')
        expect(plain(a.state.size)).toEqual({ length: '3', width: '4' })
        const b = await adopt(uname('len-seed'), { state: {} },
            '<b data-bind="size.length">7</b>', `data-seed='{"size":{"w":1}}'`)
        expect(plain(b.state.size)).toEqual({ w: 1, length: '7' })
    })
})

describeIfSSR('SSR: a bracket index is the same path as a dotted one', () => {
    setup()

    it('items[0].name adopts into the declared array', async () => {
        const inst = await adopt(uname('bracket'), { state: { items: [{ id: 1, name: 'Declared' }] } },
            '<span data-bind="items[0].name">Ada</span>')
        expect(plain(inst.state)).toEqual({ items: [{ id: 1, name: 'Ada' }] })
    })
})

describeIfLists('SSR: an expression binding beside a server list', () => {
    setup()

    const list = '<ul data-list="items"><template><li data-bind="t"></li></template><li data-bind="t">a</li><li data-bind="t">b</li></ul>'

    it('an empty count element leaves the server rows', async () => {
        const inst = await adopt(uname('empty'), { state: { items: [] } }, `<b data-bind="items.length"></b>${list}`)
        expect(plain(inst.state.items)).toEqual([{ t: 'a' }, { t: 'b' }])
        expect(container.querySelectorAll('li').length).toBe(2)
    })

    it('a formatted count does not stop the scan and leaves the server rows', async () => {
        const name = uname('formatted')
        wildflower.component(name, { state: { items: [] } })
        container.innerHTML = `<div data-component="${name}" data-ssr="true"><b data-bind="items.length">1,024</b>${list}</div>`
        expect(() => wildflower.scan(container)).not.toThrow()
        await settle()
        const inst = wildflower.getComponentsByType(name)[0]
        expect(plain(inst.state.items)).toEqual([{ t: 'a' }, { t: 'b' }])
    })

    it('a row expression leaves no field in the row', async () => {
        const inst = await adopt(uname('row'), { state: { orders: [] } }, `
            <ul data-list="orders"><template><li><span data-bind="total.toFixed(2)"></span><i data-bind="tags.length"></i></li></template>
              <li data-seed='{"id":1,"total":12.5}'><span data-bind="total.toFixed(2)">12.50</span><i data-bind="tags.length">2</i></li></ul>`)
        expect(plain(inst.state.orders)).toEqual([{ id: 1, total: 12.5 }])
    })
})

describeIfSSR('SSR: one path bound more than once', () => {
    setup()

    it('a form control wins over text that comes after it', async () => {
        const inst = await adopt(uname('control'), { state: { email: '' } },
            '<input data-model="email" value="ada@example.com"><span data-bind="email"></span>')
        expect(inst.state.email).toBe('ada@example.com')
    })

    it('an element with data-type wins over one without, in either order', async () => {
        const a = await adopt(uname('typed-first'), { state: { count: 0 } },
            '<span data-bind="count" data-type="number">3</span><span data-bind="count">3</span>')
        expect(a.state.count).toBe(3)
        const b = await adopt(uname('typed-last'), { state: { count: 0 } },
            '<span data-bind="count">3</span><span data-bind="count" data-type="number">3</span>')
        expect(b.state.count).toBe(3)
    })

    it('between two text elements the first wins', async () => {
        const inst = await adopt(uname('first'), { state: { title: '' } },
            '<h1 data-bind="title">Server title</h1><footer data-bind="title"></footer>')
        expect(inst.state.title).toBe('Server title')
    })
})

describe.skipIf(isMinifiedBuild() || !hasFeature('ssr'))('WF-804: an expression reads a field nothing on the page fills', () => {
    setup()
    let lines, origWarn
    beforeEach(() => {
        lines = []
        origWarn = console.warn
        console.warn = (...a) => { lines.push(a.map(String).join(' ')) }
    })
    afterEach(() => { console.warn = origWarn })
    const hits = () => lines.filter(l => l.includes('WF-804') && !l.includes('Docs:'))

    it('warns once, naming the field', async () => {
        await adopt(uname('warn'), { state: { name: '' } },
            `<span data-bind="name + '!'">Ada!</span><span data-bind="name + '?'">Ada?</span>`)
        expect(hits().length).toBe(1)
        expect(hits()[0]).toContain('name')
        expect(hits()[0]).toContain('data-seed')
    })

    it('is quiet when the field is bound plainly elsewhere, seeded, or a list', async () => {
        await adopt(uname('quiet'), { state: { count: 0, total: 0, items: [] } }, `
            <span data-bind="count">2</span><span data-bind="count + ' items'">2 items</span>
            <span data-bind="total.toFixed(2)">9.00</span>
            <b data-bind="items.length">1</b>
            <ul data-list="items"><template><li data-bind="t"></li></template><li data-bind="t">a</li></ul>`,
            `data-seed='{"total":9}'`)
        expect(hits().length).toBe(0)
    })

    it('is quiet for a prop, a negated computed, and a computed that shares a state name', async () => {
        await adopt(uname('quiet2'), {
            state: { title: '', flag: false, total: 0 },
            computed: { total() { return 5 } },
        }, `<b data-bind="props:title">T</b><b data-bind="!computed:flag">true</b><b data-bind="total + '!'">5!</b>`)
        expect(hits().length).toBe(0)
    })

    it('reads what a template literal interpolates', async () => {
        await adopt(uname('tpl'), { state: { who: '' } }, '<span data-bind="`Hi ${who}`">Hi Ada</span>')
        expect(hits().length).toBe(1)
        expect(hits()[0]).toContain('who')
    })
})
