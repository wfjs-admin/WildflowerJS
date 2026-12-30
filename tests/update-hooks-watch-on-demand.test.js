/**
 * The framework looks for update hooks to run at a repaint only while
 * something on the page can hear them: a registered component that defines
 * beforeUpdate or onUpdate, or a 'component:beforeUpdate' or
 * 'component:afterUpdate' listener. A page with none pays nothing for them
 * at each repaint, and hooks that arrive after the page has rendered, on a
 * component or a listener, run from then on.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, whenSettled, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const wait = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms))
const itIfLists = hasFeature('lists') ? it : it.skip

describe('update hooks are looked for only while something can hear them', () => {
    let wildflower
    let container
    let registered
    let seq = 0

    beforeAll(async () => { await loadFramework() })
    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        registered = []
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => {
        // Each test starts from a page with no update hooks registered.
        registered.forEach((name) => wildflower.unregister(name))
        container.remove()
    })

    const settle = async () => { await whenSettled(); await wait() }
    const text = (sel) => container.querySelector(sel).textContent
    const component = (name, def) => { registered.push(name); wildflower.component(name, def) }
    async function mount(html) {
        const el = document.createElement('div')
        el.innerHTML = html
        container.appendChild(el)
        wildflower.scan(container)
        await settle()
    }

    /** Counts the looks for hooks while `work` runs. */
    async function looks(work) {
        const own = Object.prototype.hasOwnProperty.call(wildflower, '_paintStart')
        const original = wildflower._paintStart
        let count = 0
        wildflower._paintStart = function (...args) { count++; return original.apply(this, args) }
        try { await work() } finally {
            if (own) wildflower._paintStart = original
            else delete wildflower._paintStart
        }
        return count
    }

    it.skipIf(isMinifiedBuild())('a repaint from a store looks for no hooks on a page without any, and does once a component has one', async () => {
        const n = ++seq
        wildflower.store(`s${n}`, { state: { v: 1 } })
        component(`plain-${n}`, {})
        await mount(`<div data-component="plain-${n}"><b data-bind="$s${n}.v"></b></div>`)

        expect(await looks(async () => { wildflower.getStore(`s${n}`).v = 2; await settle() })).toBe(0)
        expect(text('b')).toBe('2')

        component(`hooked-${n}`, { onUpdate() {} })
        expect(await looks(async () => { wildflower.getStore(`s${n}`).v = 3; await settle() })).toBeGreaterThan(0)

        wildflower.unregister(registered.pop())
        expect(await looks(async () => { wildflower.getStore(`s${n}`).v = 4; await settle() })).toBe(0)
        expect(text('b')).toBe('4')
    })

    it('a component with hooks registered after the page has rendered runs them', async () => {
        const n = ++seq
        wildflower.store(`s${n}`, { state: { v: 1 } })
        component(`first-${n}`, {})
        await mount(`<div data-component="first-${n}"><b data-bind="$s${n}.v"></b></div>`)

        const log = []
        component(`late-${n}`, {
            beforeUpdate() { log.push(['before', text('i')]) },
            onUpdate() { log.push(['after', text('i')]) },
        })
        await mount(`<div data-component="late-${n}"><i data-bind="$s${n}.v"></i></div>`)
        log.length = 0
        wildflower.getStore(`s${n}`).v = 2
        await settle()
        expect(log).toEqual([['before', '1'], ['after', '2']])
    })

    it('one component unregistered leaves the hooks of another running', async () => {
        const n = ++seq
        wildflower.store(`s${n}`, { state: { v: 1 } })
        const log = []
        component(`stays-${n}`, { onUpdate() { log.push(text('b')) } })
        component(`goes-${n}`, { onUpdate() {} })
        await mount(`<div data-component="stays-${n}"><b data-bind="$s${n}.v"></b></div>`)
        wildflower.unregister(registered.pop())
        log.length = 0
        wildflower.getStore(`s${n}`).v = 2
        await settle()
        expect(log).toEqual(['2'])
    })

    it('a listener added after the page has rendered hears a repaint, until it is taken off', async () => {
        const n = ++seq
        const name = `heard-${n}`
        wildflower.store(`s${n}`, { state: { v: 1 } })
        component(name, {})
        await mount(`<div data-component="${name}"><b data-bind="$s${n}.v"></b></div>`)

        const log = []
        const offAfter = wildflower.hook('component:afterUpdate', (inst) => { if (inst.name === name) log.push(['after', text('b')]) })
        const offBefore = wildflower.hook('component:beforeUpdate', (inst) => { if (inst.name === name) log.push(['before', text('b')]) })
        wildflower.getStore(`s${n}`).v = 2
        await settle()
        expect(log).toEqual([['before', '1'], ['after', '2']])

        // One of the two is enough to keep them running.
        log.length = 0
        offBefore()
        wildflower.getStore(`s${n}`).v = 3
        await settle()
        expect(log).toEqual([['after', '3']])

        log.length = 0
        offAfter()
        wildflower.getStore(`s${n}`).v = 4
        await settle()
        expect(log).toEqual([])
        expect(text('b')).toBe('4')
    })

    it('a listener taken off leaves a component\'s own hooks running', async () => {
        const n = ++seq
        wildflower.store(`s${n}`, { state: { v: 1 } })
        const log = []
        component(`own-${n}`, { onUpdate() { log.push(text('b')) } })
        await mount(`<div data-component="own-${n}"><b data-bind="$s${n}.v"></b></div>`)
        wildflower.hook('component:afterUpdate', () => {})()
        log.length = 0
        wildflower.getStore(`s${n}`).v = 2
        await settle()
        expect(log).toEqual(['2'])
    })

    itIfLists('a listener added after a list has rendered hears a write to a row\'s field', async () => {
        const n = ++seq
        const name = `rows-${n}`
        component(name, {
            state: { rows: [{ id: 1, label: 'a' }, { id: 2, label: 'b' }] },
            rename(to) { this.rows[1].label = to },
        })
        await mount(`<div data-component="${name}"><ul data-list="rows" data-key="id"><template><li class="row"><span data-bind="label"></span></li></template></ul></div>`)
        const shown = () => [...container.querySelectorAll('.row span')].map((el) => el.textContent).join(',')
        expect(shown()).toBe('a,b')
        // A first write lets the row settle on its fastest path.
        wildflower.getComponent(name).rename('c')
        await settle()

        const log = []
        const offs = [
            wildflower.hook('component:beforeUpdate', (inst) => { if (inst.name === name) log.push(['before', shown()]) }),
            wildflower.hook('component:afterUpdate', (inst) => { if (inst.name === name) log.push(['after', shown()]) }),
        ]
        try {
            wildflower.getComponent(name).rename('d')
            await settle()
            expect(log).toEqual([['before', 'a,c'], ['after', 'a,d']])
        } finally { offs.forEach((off) => off()) }
    })

    itIfLists('a listener that takes itself off at its first call, for a row two lists show: both lists follow the write', async () => {
        const n = ++seq
        wildflower.store(`s${n}`, { state: { rows: [{ id: 1, label: 'a' }] } })
        component(`left-${n}`, { computed: { items() { return wildflower.getStore(`s${n}`).rows } } })
        component(`right-${n}`, { computed: { items() { return wildflower.getStore(`s${n}`).rows } } })
        const list = '<ul data-list="items" data-key="id"><template><li data-bind="label"></li></template></ul>'
        await mount(`<div data-component="left-${n}">${list}</div><div data-component="right-${n}">${list}</div>`)
        const shown = () => [...container.querySelectorAll('li')].map((el) => el.textContent).join(',')
        expect(shown()).toBe('a,a')

        let calls = 0
        const off = wildflower.hook('component:beforeUpdate', () => { calls++; off() })
        wildflower.getStore(`s${n}`).rows[0].label = 'b'
        await settle()
        expect(calls).toBe(1)
        expect(shown()).toBe('b,b')
        wildflower.getStore(`s${n}`).rows[0].label = 'c'
        await settle()
        expect(shown()).toBe('c,c')
    })
})
