/**
 * beforeUpdate and onUpdate run once for a frame in which the component
 * repaints, or its own state or a path it subscribes to is written: one
 * pair, beforeUpdate seeing the page as it was and onUpdate seeing it
 * changed, and no pair when nothing the component shows or hears of
 * changed. The 'component:beforeUpdate' and 'component:afterUpdate'
 * listeners run at the same two points, and 'component:onStateChange'
 * runs for each write to the component's own state.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, whenSettled, hasFeature } from './helpers/load-framework.js'

const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms))
const itIfLists = hasFeature('lists') ? it : it.skip
const itIfPools = hasFeature('pools') && hasFeature('lists') ? it : it.skip
const itIfHooks = hasFeature('hooks') ? it : it.skip

describe('update hooks once per frame', () => {
    let wildflower
    let container
    let seq = 0

    beforeAll(async () => { await loadFramework() })
    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { if (container && container.parentNode) container.parentNode.removeChild(container) })

    const settle = async () => { await whenSettled(); await wait(80) }
    const text = (sel = 'b') => container.querySelector(sel).textContent
    function logging(sel, extra) {
        const log = []
        return { log, def: Object.assign({
            beforeUpdate() { log.push(['before', text(sel)]) },
            onUpdate() { log.push(['after', text(sel)]) },
        }, extra) }
    }
    async function mount(html) {
        container.innerHTML = html
        wildflower.scan(container)
        await settle()
    }

    it('a store a computed has stopped reading runs no hooks', async () => {
        const n = ++seq
        wildflower.store(`L${n}`, { state: { n: 1 } })
        wildflower.store(`R${n}`, { state: { n: 10 } })
        const { log, def } = logging('b', {
            state: { left: true },
            computed: { shown() { return wildflower.getStore(this.left ? `L${n}` : `R${n}`).n } },
        })
        wildflower.component(`left-store-${n}`, def)
        await mount(`<div data-component="left-store-${n}"><b data-bind="shown"></b></div>`)
        expect(text()).toBe('1')
        wildflower.getComponent(`left-store-${n}`).left = false
        await settle()
        expect(text()).toBe('10')
        log.length = 0
        wildflower.getStore(`L${n}`).n = 2
        await settle()
        expect(log).toEqual([])
        wildflower.getStore(`R${n}`).n = 11
        await settle()
        expect(log).toEqual([['before', '10'], ['after', '11']])
    })

    it('a store computed the component subscribes to and shows: one pair', async () => {
        const n = ++seq
        wildflower.store(`p${n}`, { state: { a: 1 }, computed: { total() { return this.a * 2 } } })
        const { log, def } = logging('b', { subscribe: { [`p${n}`]: ['total'] } })
        wildflower.component(`store-total-${n}`, def)
        await mount(`<div data-component="store-total-${n}"><b data-bind="$p${n}.total"></b></div>`)
        expect(text()).toBe('2')
        wildflower.getStore(`p${n}`).a = 5
        await settle()
        expect(log).toEqual([['before', '2'], ['after', '10']])
    })

    it('a diamond of derived stores: one pair, before the page changes', async () => {
        const n = ++seq
        wildflower.store(`rates${n}`, { state: { n: 2 } })
        wildflower.store(`left${n}`, { state: {}, computed: { v() { return wildflower.getStore(`rates${n}`).n * 2 } } })
        wildflower.store(`right${n}`, { state: {}, computed: { v() { return wildflower.getStore(`rates${n}`).n * 2 } } })
        const { log, def } = logging('b', {
            subscribe: { [`left${n}`]: ['v'], [`right${n}`]: ['v'] },
            computed: { sum() { return this.stores[`left${n}`].v + this.stores[`right${n}`].v } },
        })
        wildflower.component(`diamond-${n}`, def)
        await mount(`<div data-component="diamond-${n}"><b data-bind="sum"></b></div>`)
        expect(text()).toBe('8')
        wildflower.getStore(`rates${n}`).n = 4
        await settle()
        expect(text()).toBe('16')
        expect(log).toEqual([['before', '8'], ['after', '16']])
    })

    it('an async store computed that settles runs one pair', async () => {
        const n = ++seq
        let resolve = null
        wildflower.store(`cart${n}`, {
            state: { q: 1 },
            computed: { total() { const q = this.q; return new Promise(r => { resolve = () => r(q * 10) }) } },
        })
        const { log, def } = logging('b')
        wildflower.component(`async-total-${n}`, def)
        await mount(`<div data-component="async-total-${n}"><b data-bind="$cart${n}.total"></b></div>`)
        resolve()
        await settle()
        expect(text()).toBe('10')
        log.length = 0
        wildflower.getStore(`cart${n}`).q = 2
        await settle()
        log.length = 0
        resolve()
        await settle()
        expect(text()).toBe('20')
        expect(log).toEqual([['before', '10'], ['after', '20']])
    })

    itIfPools('a list a computed derives from a store\'s pool runs one pair per frame', async () => {
        const n = ++seq
        wildflower.store(`api${n}`, { state: {}, pools: { bees: {} } })
        const { log, def } = logging('ul', {
            computed: { items() { const p = wildflower.getStore(`api${n}`).pools.bees; return p.items.slice(0, p.length) } },
        })
        wildflower.component(`pool-list-${n}`, def)
        await mount(`<div data-component="pool-list-${n}"><ul data-list="items" data-key="id"><template><li data-bind="name"></li></template></ul></div>`)
        const bees = wildflower.getStore(`api${n}`).pools.bees
        bees.add({ id: 1, name: 'A' })
        await settle()
        expect(text('ul')).toBe('A')
        expect(log).toEqual([['before', ''], ['after', 'A']])
        log.length = 0
        bees.add({ id: 2, name: 'B' })
        await settle()
        expect(text('ul')).toBe('AB')
        expect(log).toEqual([['before', 'A'], ['after', 'AB']])
    })

    itIfLists('a child prop from a parent computed over store rows, the row written twice in a turn: one pair', async () => {
        const n = ++seq
        wildflower.store(`rows${n}`, { state: { rows: [{ id: 1, t: 'a' }] } })
        wildflower.component(`prop-parent-${n}`, {
            computed: { first() { return wildflower.getStore(`rows${n}`).rows[0].t } },
        })
        const { log, def } = logging('b', { props: { label: { type: String, default: '' } } })
        wildflower.component(`prop-child-${n}`, def)
        await mount(`<div data-component="prop-parent-${n}"><div data-component="prop-child-${n}" data-prop-label="first"><b data-bind="props.label"></b></div></div>`)
        expect(text()).toBe('a')
        const rows = wildflower.getStore(`rows${n}`).rows
        rows[0].t = 'b'
        rows[0].t = 'c'
        await settle()
        expect(text()).toBe('c')
        expect(log).toEqual([['before', 'a'], ['after', 'c']])
    })

    it('two writes in a handler: one pair, beforeUpdate before both', async () => {
        const n = ++seq
        const { log, def } = logging('b', {
            state: { a: 1, b: 1 },
            computed: { sum() { return this.a + this.b } },
            bump() { this.a = 5; this.b = 5 },
        })
        wildflower.component(`c2w-${n}`, def)
        await mount(`<div data-component="c2w-${n}"><b data-bind="sum"></b></div>`)
        wildflower.getComponent(`c2w-${n}`).bump()
        await settle()
        expect(log).toEqual([['before', '2'], ['after', '10']])
    })

    it('a write to own state the page does not show still runs one pair', async () => {
        const n = ++seq
        const log = []
        wildflower.component(`cos-${n}`, {
            state: { hidden: 1 },
            beforeUpdate() { log.push('before') },
            onUpdate() { log.push('after') },
        })
        await mount(`<div data-component="cos-${n}"><b>static</b></div>`)
        wildflower.getComponent(`cos-${n}`).hidden = 2
        await settle()
        expect(log).toEqual(['before', 'after'])
    })

    it('a store field the component does not show runs no hooks', async () => {
        const n = ++seq
        wildflower.store(`s${n}`, { state: { shown: 1, other: 1 } })
        const { log, def } = logging('b')
        wildflower.component(`cns-${n}`, def)
        await mount(`<div data-component="cns-${n}"><b data-bind="$s${n}.shown"></b></div>`)
        wildflower.getStore(`s${n}`).other = 2
        await settle()
        expect(log).toEqual([])
        wildflower.getStore(`s${n}`).shown = 2
        await settle()
        expect(log).toEqual([['before', '1'], ['after', '2']])
    })

    itIfHooks('component:beforeUpdate and afterUpdate run once per frame, with the frame\'s writes; component:onStateChange runs per write', async () => {
        const n = ++seq
        const name = `cph-${n}`
        const seen = []
        const offs = [
            wildflower.hook('component:onStateChange', (inst, c) => { if (inst.name === name) seen.push(['write', c.path, c.newValue]) }),
            wildflower.hook('component:beforeUpdate', (inst, c) => { if (inst.name === name) seen.push(['before', c.path, c.changes.length, text()]) }),
            wildflower.hook('component:afterUpdate', (inst, c) => { if (inst.name === name) seen.push(['after', c.path, c.changes.map(x => x.path).join(','), text()]) }),
        ]
        try {
            wildflower.component(name, {
                state: { a: 1, b: 1 },
                computed: { sum() { return this.a + this.b } },
                bump() { this.a = 5; this.b = 5 },
            })
            await mount(`<div data-component="${name}"><b data-bind="sum"></b></div>`)
            wildflower.getComponent(name).bump()
            await settle()
            expect(seen).toEqual([
                ['write', 'a', 5],
                ['before', 'a', 1, '2'],
                ['write', 'b', 5],
                ['after', 'a', 'a,b', '10'],
            ])
        } finally { offs.forEach(off => off()) }
    })

    itIfHooks('a repaint from a store runs the component:* pair with path null and no changes', async () => {
        const n = ++seq
        const name = `cps-${n}`
        wildflower.store(`st${n}`, { state: { v: 1 } })
        const seen = []
        const offs = [
            wildflower.hook('component:onStateChange', (inst) => { if (inst.name === name) seen.push('write') }),
            wildflower.hook('component:beforeUpdate', (inst, c) => { if (inst.name === name) seen.push(['before', c.path, c.changes.length, text()]) }),
            wildflower.hook('component:afterUpdate', (inst, c) => { if (inst.name === name) seen.push(['after', c.path, c.changes.length, text()]) }),
        ]
        try {
            wildflower.component(name, {})
            await mount(`<div data-component="${name}"><b data-bind="$st${n}.v"></b></div>`)
            wildflower.getStore(`st${n}`).v = 2
            await settle()
            expect(seen).toEqual([['before', null, 0, '1'], ['after', null, 0, '2']])
        } finally { offs.forEach(off => off()) }
    })

    it('writes in two separate frames run two pairs', async () => {
        const n = ++seq
        const { log, def } = logging('b', { state: { v: 1 } })
        wildflower.component(`c2f-${n}`, def)
        await mount(`<div data-component="c2f-${n}"><b data-bind="v"></b></div>`)
        const c = wildflower.getComponent(`c2f-${n}`)
        c.v = 2
        await settle()
        c.v = 3
        await settle()
        expect(log).toEqual([['before', '1'], ['after', '2'], ['before', '2'], ['after', '3']])
    })
})
