import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, skipIfNoFeature } from './helpers/load-framework.js'

/**
 * Store bindings in a component that also has a list: those on the list
 * element itself, those outside the list, and those nested deep beside it all
 * follow the store, and the rows keep their own data.
 */

async function settle(wf, ms = 50) {
    if (wf?._forceCompleteRender) await wf._forceCompleteRender()
    await new Promise((resolve) => setTimeout(resolve, ms))
}

describe('store bindings beside a list', () => {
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

    it('refreshes a list element that carries its own store binding', skipIfNoFeature('lists', async () => {
        wildflower.store('walkA', { state: { rows: [{ id: 1, t: 'a' }, { id: 2, t: 'b' }], theme: 'light' } })
        wildflower.component('walk-a', { state: {} })

        // The <ul> is both the list element and carries a store class binding.
        container.innerHTML = `
            <div data-component="walk-a">
                <ul id="lst" data-list="$walkA.rows" data-bind-class="$walkA.theme">
                    <template><li><span data-bind="t"></span></li></template>
                </ul>
            </div>
        `
        await settle(wildflower)
        const ul = container.querySelector('#lst')
        expect(ul.classList.contains('light'), 'initial class on the list element').toBe(true)

        wildflower.getStore('walkA').theme = 'dark'
        await settle(wildflower)

        expect(ul.classList.contains('dark'), 'class on the list element after the store changes').toBe(true)
        expect(ul.classList.contains('light')).toBe(false)
    }))

    it('refreshes bindings outside the list and leaves the rows alone', skipIfNoFeature('lists', async () => {
        wildflower.store('walkB', { state: { rows: [{ id: 1, t: 'x' }, { id: 2, t: 'y' }], label: 'one' } })
        wildflower.component('walk-b', { state: {} })

        container.innerHTML = `
            <div data-component="walk-b">
                <h1 id="standalone" data-bind="$walkB.label"></h1>
                <ul data-list="$walkB.rows"><template><li><span data-bind="t"></span></li></template></ul>
                <p id="deep"><em><span id="nested" data-bind="$walkB.label"></span></em></p>
            </div>
        `
        await settle(wildflower)
        expect(container.querySelectorAll('li').length).toBe(2)
        expect(container.querySelector('#standalone').textContent).toBe('one')
        expect(container.querySelector('#nested').textContent).toBe('one')

        wildflower.getStore('walkB').label = 'two'
        await settle(wildflower)

        expect(container.querySelector('#standalone').textContent, 'binding beside the list').toBe('two')
        expect(container.querySelector('#nested').textContent, 'deeply nested binding').toBe('two')
        expect(Array.from(container.querySelectorAll('li span')).map((e) => e.textContent)).toEqual(['x', 'y'])
    }))

    it('keeps store attribute and style bindings outside the list live', skipIfNoFeature('lists', async () => {
        wildflower.store('walkD', { state: { rows: [{ id: 1, t: 'q' }], w: '10px', title: 'first' } })
        wildflower.component('walk-d', { state: {} })

        container.innerHTML = `
            <div data-component="walk-d">
                <div id="styled" data-bind-style="{ width: $walkD.w }"></div>
                <div id="attred" data-bind-attr="{ title: $walkD.title }"></div>
                <ul data-list="$walkD.rows"><template><li data-bind="t"></li></template></ul>
            </div>
        `
        await settle(wildflower)
        expect(container.querySelector('#styled').style.width).toBe('10px')
        expect(container.querySelector('#attred').getAttribute('title')).toBe('first')

        const store = wildflower.getStore('walkD')
        store.w = '40px'
        store.title = 'second'
        await settle(wildflower)

        expect(container.querySelector('#styled').style.width, 'style binding').toBe('40px')
        expect(container.querySelector('#attred').getAttribute('title'), 'attribute binding').toBe('second')
    }))
})
