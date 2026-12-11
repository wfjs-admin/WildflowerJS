/**
 * beforeUpdate and onUpdate for a write the component did not make itself
 * (a store it reads) run only while the component is up: never before its
 * init() has run, and never once its teardown has begun, even when the
 * write comes from its own beforeDestroy() or destroy().
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, whenSettled, hasFeature } from './helpers/load-framework.js'

const itIfLists = hasFeature('lists') ? it : it.skip
const wait = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms))

describe('update hooks for outside writes stay inside the component\'s life', () => {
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

    // A store with a counter, and a component that shows it and logs its hooks.
    function define(extra) {
        const store = 'uhlb-cart-' + (++seq), name = 'uhlb-panel-' + seq
        const log = []
        wildflower.store(store, { state: { n: 0 } })
        wildflower.component(name, Object.assign({
            subscribe: { [store]: ['n'] },
            init() { log.push('init') },
            beforeUpdate() { log.push('beforeUpdate') },
            onUpdate() { log.push('onUpdate') },
        }, extra && extra(store, log)))
        container.innerHTML = `<div data-component="${name}"><b data-bind="$${store}.n"></b></div>`
        return { store, name, log }
    }

    it('a store written right after scan() does not reach beforeUpdate before init()', async () => {
        const { store, log } = define()
        wildflower.scan(container)
        wildflower.getStore(store).n++
        await whenSettled()
        await wait()
        expect(log[0]).toBe('init')
        expect(container.querySelector('b').textContent).toBe('1')
    })

    // A list over a store: a row's field, and the rows themselves, written
    // before and during the component's own hooks.
    function defineList(extra) {
        const store = 'uhlb-rows-' + (++seq), name = 'uhlb-list-' + seq
        const log = []
        wildflower.store(store, { state: { rows: [{ id: 1, t: 'a' }, { id: 2, t: 'b' }] } })
        wildflower.component(name, Object.assign({
            init() { log.push('init') },
            beforeUpdate() { log.push('beforeUpdate') },
        }, extra && extra(store, log)))
        container.innerHTML = `<div data-component="${name}"><ul data-list="$${store}.rows" data-key="id"><template><li data-bind="t"></li></template></ul></div>`
        return { store, name, log }
    }

    itIfLists('a field of a store row written right after scan() does not reach beforeUpdate before init()', async () => {
        const { store, log } = defineList()
        wildflower.scan(container)
        wildflower.getStore(store).rows[1].t = 'c'
        await whenSettled()
        await wait()
        expect(log[0]).toBe('init')
        expect(container.querySelector('ul').textContent.trim()).toBe('ac')
    })

    itIfLists('a field of a store row written from beforeDestroy() does not run beforeUpdate', async () => {
        const { name, log } = defineList((storeName, hookLog) => ({
            beforeDestroy() { hookLog.push('beforeDestroy'); wildflower.getStore(storeName).rows[1].t = 'c' },
        }))
        wildflower.scan(container)
        await whenSettled()
        await wait()
        log.length = 0
        wildflower.unregister(name)
        await wait()
        expect(log).toEqual(['beforeDestroy'])
    })

    it('once the component is up, a store write runs beforeUpdate and then onUpdate', async () => {
        const { store, log } = define()
        wildflower.scan(container)
        await whenSettled()
        await wait()
        log.length = 0
        wildflower.getStore(store).n++
        await whenSettled()
        await wait()
        expect(log).toEqual(['beforeUpdate', 'onUpdate'])
    })

    it('a store written from the component\'s own beforeDestroy() does not run its update hooks', async () => {
        const { store, name, log } = define((storeName, hookLog) => ({
            beforeDestroy() { hookLog.push('beforeDestroy'); wildflower.getStore(storeName).n++ },
        }))
        wildflower.scan(container)
        await whenSettled()
        await wait()
        log.length = 0
        wildflower.unregister(name)
        await wait()
        expect(log).toEqual(['beforeDestroy'])
        expect(wildflower.getStore(store).n).toBe(1)
    })

    it('a store written from the component\'s own destroy() does not run its update hooks', async () => {
        const { name, log } = define((storeName, hookLog) => ({
            destroy() { hookLog.push('destroy'); wildflower.getStore(storeName).n++ },
        }))
        wildflower.scan(container)
        await whenSettled()
        await wait()
        log.length = 0
        wildflower.unregister(name)
        await wait()
        expect(log).toEqual(['destroy'])
    })
})
