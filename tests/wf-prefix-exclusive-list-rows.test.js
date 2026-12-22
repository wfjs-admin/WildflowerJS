/**
 * Exclusive prefix mode inside list rows.
 *
 * With data-wf-prefix="true", WildflowerJS reads only data-wf-* attributes.
 * Each case puts a plain data-* binding and its data-wf-* twin side by side
 * in a data-wf-list row: the twin must be bound, the plain one left alone,
 * on first render, after a row's fields change, and on a row added later.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, waitForUpdate } from './helpers/load-framework.js'

const ROW = () => ({ name: 'A', on: true, off: false, size: 5, html: '<b>x</b>', tags: [{ t: 't1' }] })

const TEMPLATE = `
    <li class="row">
        <span class="p-text" data-bind="name"></span>
        <span class="w-text" data-wf-bind="name"></span>
        <span class="p-class" data-bind-class="on ? 'hot' : ''"></span>
        <span class="w-class" data-wf-bind-class="on ? 'hot' : ''"></span>
        <span class="p-style" data-bind-style="{ width: size + 'px' }"></span>
        <span class="w-style" data-wf-bind-style="{ width: size + 'px' }"></span>
        <span class="p-attr" data-bind-attr="{ title: name }"></span>
        <span class="w-attr" data-wf-bind-attr="{ title: name }"></span>
        <span class="p-html" data-bind-html="html"></span>
        <span class="w-html" data-wf-bind-html="html"></span>
        <span class="p-show" data-show="off">shown</span>
        <span class="w-show" data-wf-show="off">shown</span>
        <ul class="p-nested" data-list="tags"><template><li class="tag" data-wf-bind="t"></li></template></ul>
        <ul class="w-nested" data-wf-list="tags"><template><li class="tag" data-wf-bind="t"></li></template></ul>
    </li>`

// What a bound element shows, per binding type: [plain selector, wf selector, read]
const CASES = [
    ['data-bind', '.p-text', '.w-text', (el) => el.textContent],
    ['data-bind-class', '.p-class', '.w-class', (el) => el.classList.contains('hot')],
    ['data-bind-style', '.p-style', '.w-style', (el) => el.style.width],
    ['data-bind-attr', '.p-attr', '.w-attr', (el) => el.getAttribute('title')],
    ['data-bind-html', '.p-html', '.w-html', (el) => el.innerHTML],
    ['data-show', '.p-show', '.w-show', (el) => el.style.display === 'none'],
    ['data-list (nested)', '.p-nested', '.w-nested', (el) => el.querySelectorAll('.tag').length],
]

const UNBOUND = {
    'data-bind': '',
    'data-bind-class': false,
    'data-bind-style': '',
    'data-bind-attr': null,
    'data-bind-html': '',
    'data-show': false,
    'data-list (nested)': 0,
}

describe('Exclusive prefix mode inside list rows', () => {
    let container
    let wf

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(async () => {
        wf = window.wildflower
        resetFramework()
        wf.setWfPrefixMode(true)
        wf.component('prefix-rows-probe', {
            state: { items: [ROW(), { ...ROW(), name: 'B' }] },
            init() { window.__prefixRowsProbe = this },
        })
        container = document.createElement('div')
        container.innerHTML = `
            <div data-wf-component="prefix-rows-probe">
                <ul id="rows" data-wf-list="items"><template>${TEMPLATE}</template></ul>
            </div>`
        document.body.appendChild(container)
        wf.scan()
        await waitForUpdate(100)
    })

    afterEach(() => {
        wf.setWfPrefixMode(false)
        container.remove()
        delete window.__prefixRowsProbe
    })

    const rows = () => [...document.querySelectorAll('#rows > .row')]

    it('renders the rows', () => {
        expect(rows().length).toBe(2)
    })

    for (const [name, plainSel, wfSel, read] of CASES) {
        it(`${name}: first render binds the data-wf- twin and leaves the plain one alone`, () => {
            for (const row of rows()) {
                expect(read(row.querySelector(plainSel)), `plain ${name}`).toEqual(UNBOUND[name])
                expect(read(row.querySelector(wfSel)), `data-wf- ${name}`).not.toEqual(UNBOUND[name])
            }
        })

        it(`${name}: after a row's fields change and a row is added, the plain one is still unbound`, async () => {
            const probe = window.__prefixRowsProbe
            probe.items[0].name = 'Z'
            probe.items[0].size = 9
            probe.items[0].html = '<i>y</i>'
            probe.items.push({ ...ROW(), name: 'C' })
            await waitForUpdate(100)
            expect(rows().length).toBe(3)
            for (const row of rows()) {
                expect(read(row.querySelector(plainSel)), `plain ${name}`).toEqual(UNBOUND[name])
                expect(read(row.querySelector(wfSel)), `data-wf- ${name}`).not.toEqual(UNBOUND[name])
            }
        })
    }
})
