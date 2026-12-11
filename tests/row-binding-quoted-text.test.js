/**
 * A class, style or attr binding in a list row whose expression holds a
 * quoted string that looks like an object key ('{font-size:12px}',
 * ', is-b: c'): the string is compared as written, in the default mode and
 * in CSP-safe mode, in a short list and in one long enough to be made in
 * bulk. A bare hyphenated key beside such a string still works.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms))
let seq = 0

describe.skipIf(!hasFeature('lists')).each([
    ['default mode', false, 2],
    ['default mode', false, 12],
    ['CSP-safe mode', true, 2],
    ['CSP-safe mode', true, 12],
])('quoted text in a row binding, %s, %i rows', (label, csp, count) => {
    let wildflower
    let container
    let printed
    let origWarn
    let origError

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    beforeEach(() => {
        resetFramework()
        if (csp) wildflower.config({ forceCSPMode: true })
        container = document.createElement('div')
        document.body.appendChild(container)
        printed = []
        origWarn = console.warn
        origError = console.error
        console.warn = (...a) => { printed.push(a.map(String).join(' ')) }
        console.error = (...a) => { printed.push(a.map(String).join(' ')) }
    })

    afterEach(() => {
        console.warn = origWarn
        console.error = origError
        wildflower._useCSPSafeEvaluation = false
        wildflower.options.forceCSPMode = false
        container.remove()
        expect(printed.filter((m) => m.includes('WF-CSP-SYNTAX') || m.includes('SyntaxError'))).toEqual([])
    })

    // `count` rows; the first carries the text each binding compares with.
    async function mount(rowMarkup, first) {
        const name = `rbqt-${++seq}`
        const rows = Array.from({ length: count }, (_, i) => Object.assign({ id: i + 1, marker: '', tone: '', note: '', on: false }, i === 0 ? first : null))
        wildflower.component(name, { state: { rows } })
        container.innerHTML = `<div data-component="${name}"><ul data-list="rows" data-key="id"><template>${rowMarkup}</template></ul></div>`
        wildflower.scan(container)
        await settle()
        return Array.from(container.querySelectorAll('li'))
    }

    it('data-bind-class compares a string that looks like a style object', async () => {
        const lis = await mount(`<li data-bind-class="marker === '{font-size:12px}' ? 'hit' : 'miss'"></li>`, { marker: '{font-size:12px}' })
        expect(lis.length).toBe(count)
        expect(lis[0].className).toBe('hit')
        expect(lis[1].className).toBe('miss')
    })

    it('data-bind-style keeps a quoted string with a comma and a hyphenated word before a colon', async () => {
        const lis = await mount(`<li data-bind-style="{ color: tone === 'a, is-b: c' ? 'red' : 'blue' }"></li>`, { tone: 'a, is-b: c' })
        expect(lis[0].style.color).toBe('red')
        expect(lis[1].style.color).toBe('blue')
    })

    it('data-bind-attr with a bare hyphenated key beside such a string', async () => {
        const lis = await mount(`<li data-bind-attr="{ data-note: note === ', data-x: y' ? 'same' : 'other', aria-pressed: on }"></li>`, { note: ', data-x: y', on: true })
        expect(lis[0].getAttribute('data-note')).toBe('same')
        expect(lis[1].getAttribute('data-note')).toBe('other')
        expect(lis[0].getAttribute('aria-pressed')).toBe('true')
    })

    it('a double-quoted string and an escaped quote are left as written', async () => {
        const lis = await mount(`<li data-bind-class="marker === &quot;{a-b:1}&quot; || marker === 'it\\'s, x-y: z' ? 'hit' : 'miss'"></li>`, { marker: "it's, x-y: z" })
        expect(lis[0].className).toBe('hit')
        expect(lis[1].className).toBe('miss')
    })
})
