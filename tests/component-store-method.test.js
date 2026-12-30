/**
 * this.store() inside a component: each documented form, and what each one
 * gives back when the store, or the thing asked for, is not there.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework } from './helpers/load-framework.js'

const settle = (ms = 60) => new Promise((r) => setTimeout(r, ms))

// No resetFramework() here: it would drop the default store, which a page
// makes once, at startup. Every test registers its own names instead.
let seq = 0

describe('this.store() in a component', () => {
    let host, wildflower, me, cart, dotted, realError, errors

    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(async () => {
        errors = []
        realError = console.error
        console.error = (...a) => { errors.push(a.map(String).join(' ')) }
        cart = `csm-cart-${++seq}`
        dotted = `csm.dotted.${seq}`
        wildflower.store(cart, {
            state: { total: 5, lines: [{ name: 'tea' }], shipping: { cost: 7 } },
            computed: { doubled() { return this.total * 2 } },
            describe() { return 'total ' + this.total }
        })
        wildflower.store(dotted, { state: { count: 9 } })
        wildflower.component(`csm-page-${seq}`, { state: { own: 1 }, init() { me = this } })
        host = document.createElement('div')
        host.innerHTML = `<div data-component="csm-page-${seq}"></div>`
        document.body.appendChild(host)
        wildflower.scan()
        await settle()
    })
    afterEach(() => { console.error = realError; host.remove() })

    it('reads state, nested state, a row, and a computed value of a named store', () => {
        expect(me.store(cart, 'total')).toBe(5)
        expect(me.store(cart, 'shipping.cost')).toBe(7)
        expect(me.store(cart, 'lines.0.name')).toBe('tea')
        expect(me.store(cart, 'doubled')).toBe(10)
        expect(me.store(cart, 'computed:doubled')).toBe(10)
        expect(me.store(cart, 'computed:nothing')).toBe(null)
    })

    it('hands back a store method that keeps its own this', () => {
        const describeCart = me.store(cart, 'describe')
        expect(describeCart()).toBe('total 5')
    })

    it('writes a named store, plain and nested, and can be chained', () => {
        me.store(cart, 'total', 6).store(cart, 'shipping.cost', 8)
        expect(wildflower.getStore(cart).total).toBe(6)
        expect(wildflower.getStore(cart).shipping.cost).toBe(8)
    })

    it('a store whose name has a dot is read, not taken for a path', () => {
        expect(me.store(dotted, 'count')).toBe(9)
        me.store(dotted, 'count', 10)
        expect(wildflower.getStore(dotted).count).toBe(10)
    })

    it('a store that does not exist gives undefined and says so once', () => {
        expect(me.store('csm-nope', 'total')).toBe(undefined)
        expect(errors.filter((e) => e.includes('csm-nope')).length).toBe(1)
    })

    it('a dotted path and a value write the default store, and one argument reads it back', () => {
        me.store(`visitor${seq}.name`, 'Ada')
        expect(me.store(`visitor${seq}.name`)).toBe('Ada')
    })

    it('update() takes a path or an object, and can be chained', () => {
        me.update('own', 4).update({ own: me.own + 1 })
        expect(me.own).toBe(5)
    })
})
