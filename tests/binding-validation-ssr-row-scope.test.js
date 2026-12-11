/**
 * WF-509 and the rows of a list.
 *
 * A binding inside a list row reads the row, so the component's state cannot
 * judge it. The development check of a component's bindings leaves a row's
 * data-bind-class and data-bind-style alone, whether the row was rendered in
 * the page or sent by the server.
 *
 * Each "prints nothing" case sits beside a binding outside the list that
 * reads an undefined name, in the same component, so a check that is off or
 * a warning that is not captured cannot pass the case.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const suite = hasFeature('validation') && hasFeature('lists') ? describe : describe.skip
const itIfSsr = hasFeature('ssr') ? it : it.skip

const settle = (ms = 300) => new Promise(r => setTimeout(r, ms))
let seq = 0

suite('WF-509 and list rows', () => {
    let wildflower
    let container
    let printed
    let origWarn

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    beforeEach(() => {
        resetFramework()
        wildflower.options.debug = true
        wildflower.debug = true
        container = document.createElement('div')
        document.body.appendChild(container)
        printed = []
        origWarn = console.warn
        console.warn = (...a) => { printed.push(a.map(String).join(' ')) }
    })

    afterEach(() => {
        console.warn = origWarn
        container.remove()
    })

    const wf509 = (token) => printed.filter(m => m.includes('WF-509') && m.includes(`"${token}"`))
    const all = (c) => [...container.querySelectorAll('.' + c)]

    // One row: the object form of a class on the row and of a style on a
    // child, the ternary form of a class, and a text, a show and a render
    // binding. Every name they read is a field of the row only.
    const ROW_FIELDS = ['up', 'c', 'label', 'shown', 'kept']
    const row = (seed, up, c) =>
        `<li class="r${up ? ' is-row' : ''}"${seed ? ` data-seed='${seed}'` : ''} data-bind-class="{ 'is-row': up }">` +
        `<i class="s"${c ? ` style="color: ${c};"` : ''} data-bind-style="{ color: c }"></i>` +
        `<i class="t${seed ? (up ? ' on' : ' off') : ''}" data-bind-class="up ? 'on' : 'off'"></i>` +
        `<b class="b" data-bind="label">${seed ? JSON.parse(seed).label : ''}</b>` +
        `<u class="u" data-show="shown"></u><em class="e" data-render="kept"></em></li>`

    // A binding of the component's own that reads a name it does not have,
    // and the same on the list's element, which is not a row.
    const stray = '<p class="stray" data-bind-class="{ lost: missingName }"></p>'
    const list = '<ul data-list="rows" data-key="id" data-bind-class="{ wide: missingOnList }">'

    itIfSsr('rows sent by the server print nothing for a row field', async () => {
        const name = `wf509-ssr-rows-${++seq}`
        wildflower.component(name, { state: { rows: [] } })
        container.innerHTML = `<div data-component="${name}" data-ssr="true">${stray}${list}
            <template>${row(null, false, null)}</template>
            ${row('{"id":1,"up":true,"c":"red","label":"one","shown":true,"kept":true}', true, 'red')}
            ${row('{"id":2,"up":false,"c":"green","label":"two","shown":true,"kept":true}', false, 'green')}
        </ul></div>`
        wildflower.scan(container)
        await settle()

        expect(all('r').map(e => e.classList.contains('is-row'))).toEqual([true, false])
        expect(all('s').map(e => e.style.color)).toEqual(['red', 'green'])
        expect(all('b').map(e => e.textContent)).toEqual(['one', 'two'])
        expect(wf509('missingName').length).toBe(1)
        expect(wf509('missingOnList').length).toBe(1)
        for (const field of ROW_FIELDS) expect(wf509(field), field).toEqual([])
    })

    it('rows rendered in the page print nothing for a row field', async () => {
        const name = `wf509-page-rows-${++seq}`
        wildflower.component(name, {
            state: {
                rows: [
                    { id: 1, up: true, c: 'red', label: 'one', shown: true, kept: true },
                    { id: 2, up: false, c: 'green', label: 'two', shown: true, kept: true }
                ]
            }
        })
        container.innerHTML = `<div data-component="${name}">${stray}${list}
            <template>${row(null, false, null)}</template>
        </ul></div>`
        wildflower.scan(container)
        await settle()

        expect(all('r').map(e => e.classList.contains('is-row'))).toEqual([true, false])
        expect(all('s').map(e => e.style.color)).toEqual(['red', 'green'])
        expect(all('b').map(e => e.textContent)).toEqual(['one', 'two'])
        expect(wf509('missingName').length).toBe(1)
        expect(wf509('missingOnList').length).toBe(1)
        for (const field of ROW_FIELDS) expect(wf509(field), field).toEqual([])
    })
})
