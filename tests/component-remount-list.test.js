/**
 * A component mounted again on the same element (destroyed while the element
 * stays in the page, then brought back by the next scan) sets its lists up
 * anew: the list follows the new instance's writes, and a row's action
 * reaches the new instance.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const describeIfLists = hasFeature('lists') ? describe : describe.skip
const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
const texts = (root, sel) => [...root.querySelectorAll(sel)].map(n => n.textContent)
let seq = 0

describeIfLists('a list after its component is mounted again on the same element', () => {
    let wildflower, container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })

    it('follows writes and reaches the new instance from a row action', async () => {
        const name = 'remount-list-' + (++seq)
        wildflower.component(name, {
            state: { items: [{ name: 'A' }, { name: 'B' }], picked: '' },
            pick(e, el, d) { this.picked = d.item.name },
        })
        container.innerHTML = `<div data-component="${name}"><ul data-list="items"><template>
            <li><span class="n" data-bind="name"></span><button class="pick" data-action="pick">x</button></li>
        </template></ul></div>`
        wildflower.scan(container)
        await settle()
        const first = wildflower.getComponentsByType(name)[0]
        first.state.items.push({ name: 'C' })
        await settle()
        wildflower.destroyComponent(first.id)
        await settle()
        wildflower.scan(container)
        await settle()

        const second = wildflower.getComponentsByType(name)[0]
        expect(second).not.toBe(first)
        expect(texts(container, '.n')).toEqual(['A', 'B'])
        second.state.items.push({ name: 'D' })
        second.state.items[0].name = 'A2'
        await settle()
        expect(texts(container, '.n')).toEqual(['A2', 'B', 'D'])
        container.querySelectorAll('.pick')[2].click()
        await settle(50)
        expect(second.state.picked).toBe('D')
        expect(first.state.picked).toBe('')
    })

    it('a button outside the list reaches the new instance', async () => {
        const name = 'remount-list-' + (++seq)
        wildflower.component(name, { state: { n: 0 }, inc() { this.n++ } })
        container.innerHTML = `<div data-component="${name}"><button class="inc" data-action="inc">+</button><b class="n" data-bind="n"></b></div>`
        wildflower.scan(container)
        await settle()
        const first = wildflower.getComponentsByType(name)[0]
        container.querySelector('.inc').click()
        await settle(50)
        wildflower.destroyComponent(first.id)
        await settle()
        wildflower.scan(container)
        await settle()
        const second = wildflower.getComponentsByType(name)[0]
        container.querySelector('.inc').click()
        await settle(50)
        expect(second.state.n).toBe(1)
        expect(first.state.n).toBe(1)
        expect(container.querySelector('.n').textContent).toBe('1')
    })

    it('every action and model element bound in the same moment reaches the new instance', async () => {
        const name = 'remount-list-' + (++seq)
        wildflower.component(name, {
            state: { n: 0, q: '' },
            inc() { this.n++ },
        })
        const buttons = Array.from({ length: 6 }, () => '<button class="inc" data-action="inc">+</button>').join('')
        container.innerHTML = `<div data-component="${name}">${buttons}
            <input class="q1" data-model="q"><input class="q2" data-model="q"></div>`
        wildflower.scan(container)
        await settle()
        const first = wildflower.getComponentsByType(name)[0]
        wildflower.destroyComponent(first.id)
        await settle()
        wildflower.scan(container)
        await settle()
        const second = wildflower.getComponentsByType(name)[0]
        container.querySelectorAll('.inc').forEach(b => b.click())
        const q1 = container.querySelector('.q1')
        q1.value = 'typed'
        q1.dispatchEvent(new Event('input', { bubbles: true }))
        await settle(50)
        expect(second.state.n).toBe(6)
        expect(second.state.q).toBe('typed')
        expect(first.state.n).toBe(0)
    })

    it('a write still queued when the component is destroyed does not take the list from the next instance', async () => {
        const name = 'remount-list-' + (++seq)
        wildflower.component(name, { state: { items: [{ name: 'A' }, { name: 'B' }] } })
        container.innerHTML = `<div data-component="${name}"><ul data-list="items"><template><li class="n" data-bind="name"></li></template></ul></div>`
        wildflower.scan(container)
        await settle()
        const first = wildflower.getComponentsByType(name)[0]
        first.state.items.push({ name: 'C' })
        first.state.items[0].name = 'A1'
        wildflower.destroyComponent(first.id)
        wildflower.scan(container)
        await settle()
        const second = wildflower.getComponentsByType(name)[0]
        second.state.items.push({ name: 'D' })
        await settle()
        expect(texts(container, '.n')).toEqual(['A', 'B', 'D'])
    })

    it('a row action in a long list reaches the new instance', async () => {
        const name = 'remount-list-' + (++seq)
        const many = Array.from({ length: 300 }, (_, i) => ({ name: 'r' + i }))
        wildflower.component(name, {
            state: { items: many.map(r => ({ ...r })), picked: '' },
            pick(e, el, d) { this.picked = d.item.name },
        })
        container.innerHTML = `<div data-component="${name}"><ul data-list="items"><template>
            <li><span class="n" data-bind="name"></span><button class="pick" data-action="pick">x</button></li>
        </template></ul></div>`
        wildflower.scan(container)
        await settle()
        const first = wildflower.getComponentsByType(name)[0]
        wildflower.destroyComponent(first.id)
        await settle()
        wildflower.scan(container)
        await settle()
        const second = wildflower.getComponentsByType(name)[0]
        container.querySelectorAll('.pick')[250].click()
        await settle(50)
        expect(second.state.picked).toBe('r250')
    })
})
