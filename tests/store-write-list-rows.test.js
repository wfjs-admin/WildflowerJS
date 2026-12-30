import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework } from './helpers/load-framework.js'

/**
 * A component that has a list and no binding of its own, whose rows read a
 * store. Each row's bindings follow the store, and a store write leaves
 * everything the write does not concern as it is. Rows repaint in the
 * microtask after the write, as every other binding does.
 */

async function settle(wf, ms = 50) {
    if (wf?._forceCompleteRender) await wf._forceCompleteRender()
    await new Promise((resolve) => setTimeout(resolve, ms))
}

describe('store write: rows of a component that has only a list', () => {
    let container
    let wildflower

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
        if (container?.parentNode) container.parentNode.removeChild(container)
        container = null
    })

    const texts = (selector) => Array.from(container.querySelectorAll(selector)).map((el) => el.textContent)

    it('repaints a row computed when the store it reads changes', async () => {
        wildflower.store('rowsA', {
            state: {
                rows: [{ id: 1, name: 'one' }, { id: 2, name: 'two' }],
                suffix: '!'
            }
        })
        wildflower.component('rows-a', {
            state: {},
            computed: {
                label(item) {
                    return item.name + wildflower.getStore('rowsA').suffix
                }
            }
        })
        container.innerHTML = `
            <div data-component="rows-a">
                <ul data-list="$rowsA.rows"><template><li><span class="lbl" data-bind="computed:label"></span></li></template></ul>
            </div>
        `
        await settle(wildflower)
        expect(texts('.lbl')).toEqual(['one!', 'two!'])

        wildflower.getStore('rowsA').suffix = '?'
        await settle(wildflower)
        expect(texts('.lbl')).toEqual(['one?', 'two?'])
    })

    it('repaints text, class, style, and attribute bindings by the end of the microtask', async () => {
        wildflower.store('rowsB', { state: { sel: 1, unit: 'kg', w: '10px', tip: 'first' } })
        wildflower.component('rows-b', { state: { rows: [{ id: 1, n: 5 }, { id: 2, n: 6 }] } })
        container.innerHTML = `
            <div data-component="rows-b">
                <ul data-list="rows"><template>
                    <li data-bind-class="{ on: id === $rowsB.sel }" data-bind-style="{ width: $rowsB.w }" data-bind-attr="{ title: $rowsB.tip }"><span class="t" data-bind="n + ' ' + $rowsB.unit"></span></li>
                </template></ul>
            </div>
        `
        await settle(wildflower)
        const on = () => Array.from(container.querySelectorAll('li')).map((li) => li.classList.contains('on'))
        expect(texts('.t')).toEqual(['5 kg', '6 kg'])
        expect(on()).toEqual([true, false])

        const store = wildflower.getStore('rowsB')
        store.sel = 2
        store.unit = 'lb'
        store.w = '40px'
        store.tip = 'second'
        await Promise.resolve()
        await Promise.resolve()

        expect(texts('.t')).toEqual(['5 lb', '6 lb'])
        expect(on()).toEqual([false, true])
        const li = container.querySelector('li')
        expect(li.style.width).toBe('40px')
        expect(li.getAttribute('title')).toBe('second')
    })

    it('a store-driven class follows the record after rows are reordered', async () => {
        wildflower.store('rowsC', { state: { sel: 1 } })
        wildflower.component('rows-c', {
            state: { rows: [{ id: 1 }, { id: 2 }, { id: 3 }] },
            flip() { this.rows = [...this.rows].reverse() }
        })
        container.innerHTML = `
            <div data-component="rows-c">
                <ul data-list="rows" data-key="id"><template>
                    <li data-bind-class="{ on: id === $rowsC.sel }"><span data-bind="id"></span></li>
                </template></ul>
                <button data-action="flip">flip</button>
            </div>
        `
        await settle(wildflower)
        container.querySelector('button').click()
        await settle(wildflower)
        expect(texts('li').map((t) => t.trim())).toEqual(['3', '2', '1'])

        for (const sel of [3, 1, 2]) {
            wildflower.getStore('rowsC').sel = sel
            await settle(wildflower)
            expect(texts('li.on').map((t) => t.trim()), `selected ${sel}`).toEqual([String(sel)])
        }
    })

    it('a nested list of plain strings keeps its text when the store changes', async () => {
        wildflower.store('rowsD', { state: { theme: 'light' } })
        wildflower.component('rows-d', {
            state: { rows: [{ id: 1, tags: ['red', 'blue'] }, { id: 2, tags: ['green'] }] }
        })
        container.innerHTML = `
            <div data-component="rows-d">
                <ul data-list="rows"><template>
                    <li data-bind-class="$rowsD.theme"><i data-list="tags"><template><b data-bind="$item"></b></template></i></li>
                </template></ul>
            </div>
        `
        await settle(wildflower)
        expect(texts('b')).toEqual(['red', 'blue', 'green'])

        wildflower.getStore('rowsD').theme = 'dark'
        await settle(wildflower)
        expect(texts('b')).toEqual(['red', 'blue', 'green'])
        expect(Array.from(container.querySelectorAll('li')).every((li) => li.classList.contains('dark'))).toBe(true)
    })
})
