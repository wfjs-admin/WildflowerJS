/**
 * Typing in a row while the list changes around it: the cursor stays in the
 * input the reader is typing in, and never lands in another item's.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework } from './helpers/load-framework.js'

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms))

let seq = 0

describe('focus in a list row', () => {
    let host, wildflower, me

    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(async () => {
        const name = `row-focus-${++seq}`
        wildflower.component(name, {
            state: {
                saving: false,
                people: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Grace' }, { id: 3, name: 'Mary' }]
            },
            init() { me = this }
        })
        host = document.createElement('div')
        host.innerHTML = `<div data-component="${name}">
            <ul data-list="people" data-key="id"><template><li><input data-model="name"></li></template></ul>
        </div>`
        document.body.appendChild(host)
        wildflower.scan()
        await settle()
    })
    afterEach(() => host.remove())

    const inputs = () => [...host.querySelectorAll('li input')]

    it('stays on the same item when a row is added above it', async () => {
        const grace = inputs()[1]
        grace.focus()
        me.saving = true
        me.people.unshift({ id: 4, name: 'Joan' })
        await settle()

        expect(inputs().map((i) => i.value)).toEqual(['Joan', 'Ada', 'Grace', 'Mary'])
        expect(inputs()[2]).toBe(grace)
        expect(document.activeElement).toBe(grace)
    })

    it('stays on the same item when a row above it is removed', async () => {
        const grace = inputs()[1]
        grace.focus()
        me.saving = true
        me.people.shift()
        await settle()

        expect(inputs().map((i) => i.value)).toEqual(['Grace', 'Mary'])
        expect(document.activeElement).toBe(grace)
    })
})
