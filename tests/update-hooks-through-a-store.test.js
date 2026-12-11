/**
 * beforeUpdate and onUpdate for a component that shows a value one store
 * derives from another: a write to the store underneath runs the hooks,
 * with beforeUpdate seeing the page as it was. Where two stores derive
 * from one and the component hears of both, the first beforeUpdate still
 * sees the page as it was and an onUpdate sees it changed.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, whenSettled } from './helpers/load-framework.js'

const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms))

describe('update hooks for a value one store derives from another', () => {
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
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })

    const settle = async () => { await whenSettled(); await wait() }
    const text = () => container.querySelector('b').textContent

    // prices holds a number; cart derives a total from it.
    function stores() {
        const prices = 'uhts-prices-' + (++seq), cart = 'uhts-cart-' + seq
        wildflower.store(prices, { state: { n: 1 } })
        wildflower.store(cart, {
            state: { label: 'cart' },
            computed: { total() { return wildflower.getStore(prices).n + 1 } },
        })
        return { prices, cart }
    }

    // A component that logs what the page shows when each hook runs.
    function logging(extra) {
        const log = []
        return { log, def: Object.assign({
            beforeUpdate() { log.push(['before', text()]) },
            onUpdate() { log.push(['after', text()]) },
        }, extra) }
    }

    it('shown through the component\'s own computed', async () => {
        const { prices, cart } = stores()
        const name = 'uhts-' + seq
        const { log, def } = logging({ computed: { shown() { return wildflower.getStore(cart).total } } })
        wildflower.component(name, def)
        container.innerHTML = `<div data-component="${name}"><b data-bind="shown"></b></div>`
        wildflower.scan(container)
        await settle()
        expect(text()).toBe('2')
        log.length = 0

        wildflower.getStore(prices).n = 7
        await settle()
        expect(text()).toBe('8')
        expect(log).toEqual([['before', '2'], ['after', '8']])
    })

    it('shown with $store.path', async () => {
        const { prices, cart } = stores()
        const name = 'uhts-' + seq
        const { log, def } = logging()
        wildflower.component(name, def)
        container.innerHTML = `<div data-component="${name}"><b data-bind="$${cart}.total"></b></div>`
        wildflower.scan(container)
        await settle()
        expect(text()).toBe('2')
        log.length = 0

        wildflower.getStore(prices).n = 7
        await settle()
        expect(text()).toBe('8')
        expect(log).toEqual([['before', '2'], ['after', '8']])
    })

    it('through three stores', async () => {
        const { prices, cart } = stores()
        const order = 'uhts-order-' + seq, name = 'uhts-' + seq
        wildflower.store(order, { computed: { due() { return wildflower.getStore(cart).total * 10 } } })
        const { log, def } = logging({ computed: { shown() { return wildflower.getStore(order).due } } })
        wildflower.component(name, def)
        container.innerHTML = `<div data-component="${name}"><b data-bind="shown"></b></div>`
        wildflower.scan(container)
        await settle()
        expect(text()).toBe('20')
        log.length = 0

        wildflower.getStore(prices).n = 2
        await settle()
        expect(text()).toBe('30')
        expect(log).toEqual([['before', '20'], ['after', '30']])
    })

    it('two writes underneath in one turn run the hooks for each', async () => {
        const { prices, cart } = stores()
        const name = 'uhts-' + seq
        const { log, def } = logging({ computed: { shown() { return wildflower.getStore(cart).total } } })
        wildflower.component(name, def)
        container.innerHTML = `<div data-component="${name}"><b data-bind="shown"></b></div>`
        wildflower.scan(container)
        await settle()
        log.length = 0

        wildflower.getStore(prices).n = 3
        wildflower.getStore(prices).n = 4
        await settle()
        expect(text()).toBe('5')
        expect(log.filter((entry) => entry[0] === 'before')).toEqual([['before', '2'], ['before', '2']])
    })

    it('two stores derived from one, both subscribed to and their sum shown: the first beforeUpdate sees the old page and an onUpdate sees the new', async () => {
        const rates = 'uhts-rates-' + (++seq), left = 'uhts-left-' + seq, right = 'uhts-right-' + seq, name = 'uhts-' + seq
        wildflower.store(rates, { state: { n: 1 } })
        wildflower.store(left, { computed: { v() { return wildflower.getStore(rates).n * 2 } } })
        wildflower.store(right, { computed: { v() { return wildflower.getStore(rates).n * 2 } } })
        const { log, def } = logging({
            subscribe: { [left]: ['v'], [right]: ['v'] },
            computed: { shown() { return wildflower.getStore(left).v + wildflower.getStore(right).v } },
        })
        wildflower.component(name, def)
        container.innerHTML = `<div data-component="${name}"><b data-bind="shown"></b></div>`
        wildflower.scan(container)
        await settle()
        expect(text()).toBe('4')
        log.length = 0

        wildflower.getStore(rates).n = 2
        await settle()
        expect(text()).toBe('8')
        expect(log[0]).toEqual(['before', '4'])
        expect(log).toContainEqual(['after', '8'])
    })

    it('through another component\'s computed', async () => {
        const prices = 'uhts-prices-' + (++seq), source = 'uhts-source-' + seq, name = 'uhts-' + seq
        wildflower.store(prices, { state: { n: 1 } })
        wildflower.component(source, { computed: { doubled() { return wildflower.getStore(prices).n * 2 } } })
        const { log, def } = logging({ computed: { shown() { const s = wildflower.getComponent(source); return s ? s.doubled : '' } } })
        wildflower.component(name, def)
        container.innerHTML = `<div data-component="${source}"><i data-bind="doubled"></i></div><div data-component="${name}"><b data-bind="shown"></b></div>`
        wildflower.scan(container)
        await settle()
        expect(text()).toBe('2')
        log.length = 0

        wildflower.getStore(prices).n = 5
        await settle()
        expect(text()).toBe('10')
        expect(log).toEqual([['before', '2'], ['after', '10']])
    })
})
