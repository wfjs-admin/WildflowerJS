/**
 * An input bound to a position (`marks[0]`, `lines[0].name`) shows what is
 * there and writes there, on the component, in a store, and in a slot. A name
 * that only looks like a path (`user[name]`) stays one key.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 100) => new Promise((r) => setTimeout(r, ms))
let seq = 0

describe('an input bound to a position', () => {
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
    afterEach(() => host.remove())

    const type = async (input, text) => {
        input.value = ''
        for (const letter of text) {
            input.value += letter
            input.dispatchEvent(new Event('input', { bubbles: true }))
            await settle(40)
        }
    }

    it('keeps what is typed into a store field, one letter at a time', async () => {
        const store = `ibp${++seq}`
        wildflower.store(store, { state: { lines: [{ name: 'old' }] } })
        wildflower.component(`${store}-form`, { state: {} })
        host.innerHTML = `<div data-component="${store}-form"><input data-model="${store}.lines[0].name"><b data-bind="$${store}.lines[0].name"></b></div>`
        wildflower.scan(host)
        await settle()
        const input = host.querySelector('input')
        expect(input.value).toBe('old')
        await type(input, 'abc')
        expect(input.value).toBe('abc')
        expect(host.querySelector('b').textContent).toBe('abc')
        expect(wildflower.toRaw(wildflower.getStore(store).lines)).toEqual([{ name: 'abc' }])
    })

    it.skipIf(!hasFeature('lists'))('shows and writes it in a slot', async () => {
        const name = `ibp${++seq}`
        let ctx
        wildflower.component(name, { state: { it: { marks: ['p', 'q'] } }, init() { ctx = this } })
        host.innerHTML = `<div data-component="${name}"><template data-item-template="${name}-card"><p><input data-model="marks[0]"><b data-bind="marks[0]"></b></p></template>
            <template data-use-template="${name}-card" data-with="it"></template></div>`
        wildflower.scan(host)
        await settle(150)
        const input = host.querySelector('p input')
        expect(input.value).toBe('p')
        await type(input, 'new')
        expect(host.querySelector('p b').textContent).toBe('new')
        expect(wildflower.toRaw(ctx.it)).toEqual({ marks: ['new', 'q'] })
    })

    it('leaves a name with a word in its brackets as one key', async () => {
        const name = `ibp${++seq}`
        let ctx
        wildflower.component(name, { state: {}, init() { ctx = this } })
        host.innerHTML = `<div data-component="${name}"><input data-model="user[name]"><input data-model="items[0][name]"></div>`
        wildflower.scan(host)
        await settle()
        for (const input of host.querySelectorAll('input')) await type(input, 'x')
        expect(wildflower.toRaw(ctx.state)).toEqual({ 'user[name]': 'x', 'items[0][name]': 'x' })
    })
})
