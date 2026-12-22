/**
 * A control whose text already reads as the state's value is not rewritten:
 * "3.50" in a number input stays while the state holds 3.5, and the spaces
 * in a data-model-trim input stay while the state holds the trimmed text. A
 * different value is written to the control.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework } from './helpers/load-framework.js'

const settle = (ms = 80) => new Promise(r => setTimeout(r, ms))
let seq = 0

describe('a data-model control keeps text that already reads as the value', () => {
    let wildflower, container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })

    it('a number input keeps "3.50" and takes a new number', async () => {
        const name = 'keep-text-' + (++seq)
        wildflower.component(name, { state: { price: 3.5, other: 0 } })
        container.innerHTML = `<div data-component="${name}"><input class="p" type="number" data-model="price"><b data-bind="other"></b></div>`
        wildflower.scan(container)
        await settle()
        const input = container.querySelector('.p')
        const inst = wildflower.getComponentsByType(name)[0]
        expect(input.value).toBe('3.5')
        input.focus()
        input.value = '3.50'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.blur()
        inst.state.other = 1
        await settle()
        expect(inst.state.price).toBe(3.5)
        expect(input.value).toBe('3.50')
        inst.state.price = 4
        await settle()
        expect(input.value).toBe('4')
    })

    it('a trimmed input keeps its spaces and takes new text', async () => {
        const name = 'keep-text-' + (++seq)
        wildflower.component(name, { state: { nick: 'ada' } })
        container.innerHTML = `<div data-component="${name}"><input class="n" data-model="nick" data-model-trim value="  ada  "></div>`
        wildflower.scan(container)
        await settle()
        const input = container.querySelector('.n')
        const inst = wildflower.getComponentsByType(name)[0]
        expect(input.value).toBe('  ada  ')
        inst.state.nick = 'bo'
        await settle()
        expect(input.value).toBe('bo')
    })
})
