/**
 * A write from outside a component that changes what the component shows
 * or subscribes to runs its update hooks, once for the frame: a row added to
 * a list the component's own computed supplies from a store, two writes to
 * different stores in one turn in either order (one pair), and
 * a state field whose name starts with "computed".
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, whenSettled, hasFeature, isMinifiedBuild } from './helpers/load-framework.js'

const itIfLists = hasFeature('lists') ? it : it.skip
const itIfPortals = hasFeature('portals') ? it : it.skip
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms))

describe('update hooks for writes from outside', () => {
    let wildflower
    let container
    let seq = 0

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        container.remove()
    })

    const settle = async () => { await whenSettled(); await wait() }

    itIfLists('a row added to a list that the component\'s computed supplies from a store', async () => {
        const store = 'uhpw-cart-' + (++seq), name = 'uhpw-' + seq
        const log = []
        const shown = () => container.querySelector('ul').textContent.trim()
        wildflower.store(store, { state: { rows: [{ id: 1, t: 'A' }] } })
        wildflower.component(name, {
            computed: { items() { return wildflower.getStore(store).rows } },
            beforeUpdate() { log.push(['before', shown()]) },
            onUpdate() { log.push(['after', shown()]) },
        })
        container.innerHTML = `<div data-component="${name}"><ul data-list="items" data-key="id"><template><li data-bind="t"></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        expect(shown()).toBe('A')
        log.length = 0

        wildflower.getStore(store).rows.push({ id: 2, t: 'B' })
        await settle()
        expect(shown()).toBe('AB')
        expect(log).toEqual([['before', 'A'], ['after', 'AB']])
    })

    itIfLists('a row replaced by index in a list that the component\'s computed supplies from a store', async () => {
        const store = 'uhpw-cart-' + (++seq), name = 'uhpw-' + seq
        const log = []
        const shown = () => container.querySelector('ul').textContent.trim()
        wildflower.store(store, { state: { rows: [{ id: 1, t: 'A' }] } })
        wildflower.component(name, {
            computed: { items() { return wildflower.getStore(store).rows } },
            beforeUpdate() { log.push(['before', shown()]) },
            onUpdate() { log.push(['after', shown()]) },
        })
        container.innerHTML = `<div data-component="${name}"><ul data-list="items" data-key="id"><template><li data-bind="t"></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        expect(shown()).toBe('A')
        log.length = 0

        wildflower.getStore(store).rows[0] = { id: 2, t: 'B' }
        await settle()
        expect(shown()).toBe('B')
        expect(log[0]).toEqual(['before', 'A'])
        expect(log).toContainEqual(['after', 'B'])
    })

    it('a component whose destroy() unregisters its own name: the unregister that began it returns', async () => {
        const name = 'uhpw-self-' + (++seq)
        let again = true
        wildflower.component(name, {
            beforeUpdate() {},
            destroy() { if (again) { again = false; wildflower.unregister(name) } },
        })
        container.innerHTML = `<div data-component="${name}"></div>`
        wildflower.scan(container)
        await settle()
        expect(() => wildflower.unregister(name)).not.toThrow()
        expect(wildflower.getComponent(name)).toBe(null)
    })

    itIfLists('a class on each row from a computed that takes the row and reads a store', async () => {
        const store = 'uhpw-hot-' + (++seq), name = 'uhpw-' + seq
        const log = []
        const classes = () => Array.from(container.querySelectorAll('li')).map((li) => li.className).join(' ')
        wildflower.store(store, { state: { hot: 1 } })
        wildflower.component(name, {
            state: { rows: [{ id: 1 }, { id: 2 }] },
            computed: { tone(item) { return wildflower.getStore(store).hot === item.id ? 'hot' : 'cold' } },
            beforeUpdate() { log.push(['before', classes()]) },
            onUpdate() { log.push(['after', classes()]) },
        })
        container.innerHTML = `<div data-component="${name}"><ul data-list="rows" data-key="id"><template><li data-bind-class="tone"></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        expect(classes()).toBe('hot cold')
        log.length = 0

        wildflower.getStore(store).hot = 2
        await settle()
        expect(classes()).toBe('cold hot')
        expect(log).toEqual([['before', 'hot cold'], ['after', 'cold hot']])
    })

    itIfPortals('portaled content shown by a computed over a store', async () => {
        const store = 'uhpw-modal-' + (++seq), name = 'uhpw-' + seq, target = 'uhpw-target-' + seq
        const log = []
        const visible = () => { const p = document.getElementById(target).querySelector('p'); return !!p && p.style.display !== 'none' }
        wildflower.store(store, { state: { open: false } })
        wildflower.component(name, {
            computed: { isOpen() { return wildflower.getStore(store).open } },
            beforeUpdate() { log.push(['before', visible()]) },
            onUpdate() { log.push(['after', visible()]) },
        })
        container.innerHTML = `<div id="${target}"></div><div data-component="${name}"><div data-portal="#${target}"><p data-show="isOpen">Hello</p></div></div>`
        wildflower.scan(container)
        await settle()
        expect(visible()).toBe(false)
        log.length = 0

        wildflower.getStore(store).open = true
        await settle()
        expect(visible()).toBe(true)
        expect(log).toEqual([['before', false], ['after', true]])
    })

    // A component with nothing on the page that hears of a computed on one
    // store and a field on another.
    function twoStores() {
        const prices = 'uhpw-prices-' + (++seq), flags = 'uhpw-flags-' + seq, name = 'uhpw-' + seq
        const calls = []
        wildflower.store(prices, { state: { n: 1 }, computed: { total() { return this.n + 1 } } })
        wildflower.store(flags, { state: { ready: false } })
        wildflower.component(name, {
            subscribe: { [prices]: ['total'], [flags]: ['ready'] },
            beforeUpdate() { calls.push('before') },
            onUpdate() { calls.push('after') },
        })
        container.innerHTML = `<div data-component="${name}"><i>static</i></div>`
        return { prices, flags, calls }
    }

    it('a computed\'s input written, then another store, in one turn: one pair', async () => {
        const { prices, flags, calls } = twoStores()
        wildflower.scan(container)
        await settle()
        calls.length = 0
        wildflower.getStore(prices).n++
        wildflower.getStore(flags).ready = true
        await settle()
        expect(calls).toEqual(['before', 'after'])
    })

    it('the same two writes the other way round', async () => {
        const { prices, flags, calls } = twoStores()
        wildflower.scan(container)
        await settle()
        calls.length = 0
        wildflower.getStore(flags).ready = true
        wildflower.getStore(prices).n++
        await settle()
        expect(calls).toEqual(['before', 'after'])
    })

    it('the same two writes inside batch()', async () => {
        const { prices, flags, calls } = twoStores()
        wildflower.scan(container)
        await settle()
        calls.length = 0
        wildflower.batch(() => {
            wildflower.getStore(prices).n++
            wildflower.getStore(flags).ready = true
        })
        await settle()
        expect(calls).toEqual(['before', 'after'])
    })

    it('the two writes in separate frames: a pair for each', async () => {
        const { prices, flags, calls } = twoStores()
        wildflower.scan(container)
        await settle()
        calls.length = 0
        wildflower.getStore(prices).n++
        await settle()
        wildflower.getStore(flags).ready = true
        await settle()
        expect(calls).toEqual(['before', 'after', 'before', 'after'])
    })

    // The count is the framework's own and has no public reading, so this
    // case reads the field, which a minified build renames.
    it.skipIf(isMinifiedBuild())('the count of components with an update hook goes back down when one is unregistered', async () => {
        const plain = 'uhpw-plain-' + (++seq), hooked = 'uhpw-hooked-' + seq, other = 'uhpw-other-' + seq
        const start = wildflower._updateHookDefs
        wildflower.component(plain, { state: { n: 0 } })
        expect(wildflower._updateHookDefs).toBe(start)
        wildflower.component(hooked, { beforeUpdate() {} })
        wildflower.component(other, { onUpdate() {} })
        expect(wildflower._updateHookDefs).toBe(start + 2)
        wildflower.unregister(hooked)
        expect(wildflower._updateHookDefs).toBe(start + 1)
        wildflower.unregister(plain)
        wildflower.unregister(other)
        expect(wildflower._updateHookDefs).toBe(start)
    })

    it('a field named computedPrice is a field: two writes in one turn run one pair', async () => {
        const store = 'uhpw-cart-' + (++seq), name = 'uhpw-' + seq
        const calls = []
        wildflower.store(store, { state: { n: 0, computedPrice: 0 } })
        wildflower.component(name, {
            subscribe: { [store]: ['n', 'computedPrice'] },
            beforeUpdate() { calls.push('before') },
            onUpdate() { calls.push('after') },
        })
        container.innerHTML = `<div data-component="${name}"><b id="n" data-bind="$${store}.n"></b><b id="p" data-bind="$${store}.computedPrice"></b></div>`
        wildflower.scan(container)
        await settle()
        calls.length = 0
        wildflower.getStore(store).n++
        wildflower.getStore(store).computedPrice++
        await settle()
        expect(container.querySelector('#n').textContent).toBe('1')
        expect(container.querySelector('#p').textContent).toBe('1')
        expect(calls).toEqual(['before', 'after'])
    })
})
