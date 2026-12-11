/**
 * An unquoted hyphenated key in the object form of data-bind-class,
 * data-bind-style and data-bind-attr (is-big, background-color, aria-label
 * with no quotes) is read the same as its quoted form: on a component's own
 * elements, in list rows however they arrive, in pool rows and in portal
 * content, in the default mode and in CSP-safe mode. Every case runs with
 * the key quoted and unquoted.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const itIfLists = hasFeature('lists') ? it : it.skip
const itIfSsrLists = hasFeature('lists') && hasFeature('ssr') ? it : it.skip
const itIfPools = hasFeature('pools') ? it : it.skip
const itIfPortals = hasFeature('portals') ? it : it.skip

function ensureComponentScanning(wildflower) {
    if (wildflower._setupDynamicComponentDetection) wildflower._setupDynamicComponentDetection()
}

const settle = (ms = 200) => new Promise(r => setTimeout(r, ms))
let seq = 0

describe.each([
    ['default mode', 'quoted', false, true],
    ['default mode', 'unquoted', false, false],
    ['CSP-safe mode', 'quoted', true, true],
    ['CSP-safe mode', 'unquoted', true, false]
])('hyphenated keys in object-form bindings, %s, %s', (label, form, csp, quoted) => {
    let wildflower
    let container
    const k = (name) => quoted ? `'${name}'` : name

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    // What the build printed during a case. A development build reports an
    // expression it cannot parse (WF-CSP-SYNTAX), so no case may print one.
    let printed
    let origWarn
    let origError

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
        expect(printed.filter(m => m.includes('WF-CSP-SYNTAX'))).toEqual([])
    })

    const mount = async (html, definition) => {
        const name = `hyphen-keys-${++seq}`
        let instance
        wildflower.component(name, { ...definition, init() { instance = this } })
        container.innerHTML = `<div data-component="${name}">${html}</div>`
        ensureComponentScanning(wildflower)
        await settle(300)
        return () => instance
    }

    const all = (c) => [...container.querySelectorAll('.' + c)]

    itIfLists('on an element inside a list row: class, style and attr', async () => {
        const get = await mount(`<ul data-list="rows" data-key="id"><template><li>
            <i class="c" data-bind-class="{ ${k('is-big')}: up, plain: up }"></i>
            <i class="s" data-bind-style="{ ${k('background-color')}: c }"></i>
            <i class="a" data-bind-attr="{ ${k('aria-label')}: name }"></i>
        </li></template></ul>`, { state: { rows: [{ id: 1, up: true, c: 'red', name: 'one' }, { id: 2, up: false, c: 'green', name: 'two' }] } })
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([true, false])
        expect(all('c').map(e => e.classList.contains('plain'))).toEqual([true, false])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['red', 'green'])
        expect(all('a').map(e => e.getAttribute('aria-label'))).toEqual(['one', 'two'])
        get().rows[1].up = true
        get().rows[0].c = 'blue'
        await settle()
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([true, true])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['blue', 'green'])
    })

    itIfLists('on a list row\'s root element: class, style and attr', async () => {
        const get = await mount(`<ul data-list="rows" data-key="id"><template>
            <li class="r" data-bind-class="{ ${k('is-big')}: up }" data-bind-style="{ ${k('background-color')}: c }" data-bind-attr="{ ${k('aria-label')}: name }"></li>
        </template></ul>`, { state: { rows: [{ id: 1, up: true, c: 'red', name: 'one' }, { id: 2, up: false, c: 'green', name: 'two' }] } })
        expect(all('r').map(e => e.classList.contains('is-big'))).toEqual([true, false])
        expect(all('r').map(e => e.style.backgroundColor)).toEqual(['red', 'green'])
        expect(all('r').map(e => e.getAttribute('aria-label'))).toEqual(['one', 'two'])
        get().rows[1].up = true
        get().rows[0].c = 'blue'
        await settle()
        expect(all('r').map(e => e.classList.contains('is-big'))).toEqual([true, true])
        expect(all('r').map(e => e.style.backgroundColor)).toEqual(['blue', 'green'])
    })

    itIfLists('in a list row, with a value that also reads the component\'s state', async () => {
        const get = await mount(`<ul data-list="rows" data-key="id"><template><li>
            <i class="c" data-bind-class="{ ${k('is-big')}: up && on }"></i>
            <i class="s" data-bind-style="{ ${k('background-color')}: on ? c : 'black' }"></i>
        </li></template></ul>`, { state: { on: true, rows: [{ id: 1, up: true, c: 'red' }, { id: 2, up: false, c: 'green' }] } })
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([true, false])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['red', 'green'])
        get().on = false
        await settle()
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([false, false])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['black', 'black'])
    })

    itIfLists('in a list row, with a value read from a store', async () => {
        const s = `hyphenstore${++seq}`
        wildflower.store(s, { state: { on: true, c: 'red' } })
        await mount(`<ul data-list="rows" data-key="id"><template><li class="r" data-bind-class="{ ${k('is-row')}: $${s}.on }">
            <i class="c" data-bind-class="{ ${k('is-big')}: $${s}.on }"></i>
            <i class="s" data-bind-style="{ ${k('background-color')}: $${s}.c }"></i>
        </li></template></ul>`, { state: { rows: [{ id: 1 }, { id: 2 }] } })
        expect(all('r').map(e => e.classList.contains('is-row'))).toEqual([true, true])
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([true, true])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['red', 'red'])
        const store = wildflower.getStore(s)
        store.on = false
        store.c = 'blue'
        await settle()
        expect(all('r').map(e => e.classList.contains('is-row'))).toEqual([false, false])
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([false, false])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['blue', 'blue'])
    })

    itIfLists('in a list row, with a value that reads the row\'s position, across a removal and a push', async () => {
        const get = await mount(`<ul data-list="rows" data-key="id"><template><li class="r" data-bind-class="{ ${k('is-first')}: _first }">
            <i class="c" data-bind-class="{ ${k('is-last')}: _last }"></i>
            <i class="s" data-bind-style="{ ${k('background-color')}: _first ? 'red' : 'green' }"></i>
        </li></template></ul>`, { state: { rows: [{ id: 1 }, { id: 2 }, { id: 3 }] } })
        expect(all('r').map(e => e.classList.contains('is-first'))).toEqual([true, false, false])
        expect(all('c').map(e => e.classList.contains('is-last'))).toEqual([false, false, true])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['red', 'green', 'green'])
        get().rows.splice(0, 1)
        await settle()
        expect(all('r').map(e => e.classList.contains('is-first'))).toEqual([true, false])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['red', 'green'])
        get().rows.push({ id: 4 })
        await settle()
        expect(all('c').map(e => e.classList.contains('is-last'))).toEqual([false, false, true])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['red', 'green', 'green'])
    })

    itIfLists('in the rows of a nested list', async () => {
        const get = await mount(`<ul data-list="groups" data-key="id"><template><li class="g" data-bind-class="{ ${k('is-wide')}: wide }">
            <ol data-list="kids" data-key="id"><template><li>
                <i class="c" data-bind-class="{ ${k('is-big')}: up }"></i>
                <i class="s" data-bind-style="{ ${k('background-color')}: c }"></i>
            </li></template></ol>
        </li></template></ul>`, { state: { groups: [
            { id: 1, wide: true, kids: [{ id: 11, up: true, c: 'red' }, { id: 12, up: false, c: 'green' }] },
            { id: 2, wide: false, kids: [{ id: 21, up: true, c: 'blue' }] }
        ] } })
        expect(all('g').map(e => e.classList.contains('is-wide'))).toEqual([true, false])
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([true, false, true])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['red', 'green', 'blue'])
        get().groups[0].kids[1].up = true
        get().groups[1].kids[0].c = 'black'
        get().groups[1].wide = true
        await settle()
        expect(all('g').map(e => e.classList.contains('is-wide'))).toEqual([true, true])
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([true, true, true])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['red', 'green', 'black'])
    })

    itIfSsrLists('in server-rendered list rows, after a write', async () => {
        const name = `hyphen-keys-ssr-${++seq}`
        let instance
        wildflower.component(name, { state: { rows: [] }, init() { instance = this } })
        // One row as the server sends it: `up` and `c` are what it rendered,
        // or null for the template.
        const row = (seed, up, c) => `<li class="r${up ? ' is-row' : ''}"${seed ? ` data-seed='${seed}'` : ''} data-bind-class="{ ${k('is-row')}: up }">` +
            `<i class="c${up ? ' is-big' : ''}" data-bind-class="{ ${k('is-big')}: up }"></i>` +
            `<i class="s"${c ? ` style="background-color: ${c};"` : ''} data-bind-style="{ ${k('background-color')}: c }"></i></li>`
        container.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="rows" data-key="id">
            <template>${row(null, false, null)}</template>
            ${row('{"id":1,"up":true,"c":"red"}', true, 'red')}
            ${row('{"id":2,"up":false,"c":"green"}', false, 'green')}
        </ul></div>`
        wildflower.scan(container)
        await settle(300)
        expect(all('r').map(e => e.classList.contains('is-row'))).toEqual([true, false])
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([true, false])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['red', 'green'])
        instance.rows[1].up = true
        instance.rows[0].c = 'blue'
        await settle()
        expect(all('r').map(e => e.classList.contains('is-row'))).toEqual([true, true])
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([true, true])
        expect(all('s').map(e => e.style.backgroundColor)).toEqual(['blue', 'green'])
    })

    itIfPools('in a pool\'s rows', async () => {
        const get = await mount(`<div data-pool="things" data-key="id"><template>
            <div class="r" data-bind-class="{ ${k('is-big')}: up }" data-bind-style="{ ${k('background-color')}: c }">
                <i class="c" data-bind-class="{ ${k('is-big')}: up }"></i>
            </div>
        </template></div>`, { state: {} })
        const pool = get().getPool('things')
        pool.add({ id: 1, up: true, c: 'red' })
        pool.add({ id: 2, up: false, c: 'green' })
        await settle()
        expect(all('r').map(e => e.classList.contains('is-big'))).toEqual([true, false])
        expect(all('c').map(e => e.classList.contains('is-big'))).toEqual([true, false])
        expect(all('r').map(e => e.style.backgroundColor)).toEqual(['red', 'green'])
    })

    itIfPortals('in portal content', async () => {
        const get = await mount(`<div data-show="shown" data-portal="body">
            <i class="hyphen-pc" data-bind-class="{ ${k('is-big')}: up }"></i>
            <i class="hyphen-ps" data-bind-style="{ ${k('background-color')}: c }"></i>
        </div>`, { state: { shown: true, up: true, c: 'red' } })
        // The portal's children are moved out of the component, so they are
        // looked up in the document.
        const pc = document.querySelector('.hyphen-pc')
        const ps = document.querySelector('.hyphen-ps')
        try {
            expect(pc.classList.contains('is-big')).toBe(true)
            expect(ps.style.backgroundColor).toBe('red')
            get().up = false
            get().c = 'blue'
            await settle()
            expect(pc.classList.contains('is-big')).toBe(false)
            expect(ps.style.backgroundColor).toBe('blue')
        } finally {
            document.querySelectorAll('.hyphen-pc, .hyphen-ps').forEach(el => el.remove())
        }
    })

    it('on a component\'s element: class, style and attr', async () => {
        const get = await mount(`
            <i class="c" data-bind-class="{ ${k('is-big')}: up, plain: up }"></i>
            <i class="s" data-bind-style="{ ${k('background-color')}: c }"></i>
            <i class="a" data-bind-attr="{ ${k('aria-label')}: name }"></i>
        `, { state: { up: true, c: 'red', name: 'one' } })
        expect(all('c')[0].classList.contains('is-big')).toBe(true)
        expect(all('c')[0].classList.contains('plain')).toBe(true)
        expect(all('s')[0].style.backgroundColor).toBe('red')
        expect(all('a')[0].getAttribute('aria-label')).toBe('one')
        get().up = false
        get().c = 'blue'
        await settle()
        expect(all('c')[0].classList.contains('is-big')).toBe(false)
        expect(all('s')[0].style.backgroundColor).toBe('blue')
    })
})
