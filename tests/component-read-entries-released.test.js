/**
 * A component can read another component's state in markup with $name.path.
 * The framework records, for each component that is read, which components
 * read it. When either side is destroyed its part of that record goes with it:
 *
 *   - a destroyed component that was read leaves no entry behind;
 *   - a destroyed reader is no longer listed under the component it read.
 *
 * The record is counted by shape (every Map on the framework instance whose
 * values are Sets of component ids), so the count reads the same on a
 * production build. Beside each count, the visible behavior is held: a reader
 * still on the page follows the component it reads.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework } from './helpers/load-framework.js'

const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
let seq = 0

describe('entries for components read with $name.path are released on destroy', () => {
    let wildflower
    let container

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        container.remove()
    })

    // Ids the record holds whose component is no longer registered: as a key
    // (a component that was read) and as a member (a component that read).
    const staleIds = (prefix) => {
        const live = new Set()
        for (const name of [`${prefix}-source`, `${prefix}-reader`, `${prefix}-watcher`, `${prefix}-host`]) {
            for (const c of wildflower.getComponentsByType(name)) live.add(c.id)
        }
        const mine = (id) => typeof id === 'string' && id.startsWith(prefix + '-')
        let keys = 0
        let members = 0
        for (const prop of Object.getOwnPropertyNames(wildflower)) {
            let value
            try { value = wildflower[prop] } catch (e) { continue }
            if (!(value instanceof Map)) continue
            for (const [key, set] of value) {
                if (!(set instanceof Set)) continue
                if (mine(key) && !live.has(key)) keys++
                for (const id of set) if (mine(id) && !live.has(id)) members++
            }
        }
        return { keys, members }
    }

    const define = (prefix) => {
        let host
        let source
        wildflower.component(`${prefix}-host`, { state: { on: false }, init() { host = this } })
        wildflower.component(`${prefix}-source`, { state: { label: 'first' }, init() { source = this } })
        wildflower.component(`${prefix}-reader`, {})
        return { host: () => host, source: () => source }
    }

    it('a component that is read and then destroyed leaves no entry', async () => {
        const prefix = `cre${++seq}`
        const refs = define(prefix)
        container.innerHTML = `<div data-component="${prefix}-host"><div data-render="on">
            <div data-component="${prefix}-source"><div data-component="${prefix}-reader"><span class="value" data-bind="$${prefix}-source.label"></span></div></div>
        </div></div>`
        wildflower.scan()
        await settle()
        for (let i = 0; i < 5; i++) {
            refs.host().on = true
            await settle()
            expect(container.querySelector('.value').textContent).toBe('first')
            refs.host().on = false
            await settle()
        }
        expect(wildflower.getComponentsByType(`${prefix}-source`).length).toBe(0)
        expect(staleIds(prefix)).toEqual({ keys: 0, members: 0 })
    })

    it('a destroyed reader is no longer listed under the component it read', async () => {
        const prefix = `cre${++seq}`
        const refs = define(prefix)
        container.innerHTML = `<div data-component="${prefix}-host">
            <div data-component="${prefix}-source"><span class="own" data-bind="label"></span></div>
            <div data-render="on"><div data-component="${prefix}-reader"><span class="value" data-bind="$${prefix}-source.label"></span></div></div>
        </div>`
        wildflower.scan()
        await settle()
        for (let i = 0; i < 5; i++) {
            refs.host().on = true
            await settle()
            refs.host().on = false
            await settle()
        }
        expect(wildflower.getComponentsByType(`${prefix}-reader`).length).toBe(0)
        expect(staleIds(prefix)).toEqual({ keys: 0, members: 0 })

        // A reader mounted after the others were destroyed still follows the source.
        refs.host().on = true
        await settle()
        expect(container.querySelector('.value').textContent).toBe('first')
        refs.source().label = 'second'
        await settle()
        expect(container.querySelector('.value').textContent).toBe('second')
        expect(container.querySelector('.own').textContent).toBe('second')
    })

    it('a reader that stays on the page follows the component it reads while other readers come and go', async () => {
        const prefix = `cre${++seq}`
        const refs = define(prefix)
        container.innerHTML = `<div data-component="${prefix}-host">
            <div data-component="${prefix}-source"></div>
            <div class="kept" data-component="${prefix}-reader"><span class="kept-value" data-bind="$${prefix}-source.label"></span></div>
            <div data-render="on"><div data-component="${prefix}-reader"><span class="value" data-bind="$${prefix}-source.label"></span></div></div>
        </div>`
        wildflower.scan()
        await settle()
        for (let i = 0; i < 3; i++) {
            refs.host().on = true
            await settle()
            refs.host().on = false
            await settle()
        }
        refs.source().label = 'second'
        await settle()
        expect(container.querySelector('.kept-value').textContent).toBe('second')
        expect(staleIds(prefix)).toEqual({ keys: 0, members: 0 })
    })

    it('a destroyed component leaves no entry while a reader of it is still on the page', async () => {
        const prefix = `cre${++seq}`
        const refs = define(prefix)
        container.innerHTML = `<div data-component="${prefix}-host">
            <div data-render="on"><div data-component="${prefix}-source"></div></div>
            <div data-component="${prefix}-reader"><span class="value" data-bind="$${prefix}-source.label"></span></div>
        </div>`
        wildflower.scan()
        await settle()
        refs.host().on = true
        await settle()
        expect(container.querySelector('.value').textContent).toBe('first')
        refs.source().label = 'second'
        await settle()
        expect(container.querySelector('.value').textContent).toBe('second')

        refs.host().on = false
        await settle()
        expect(wildflower.getComponentsByType(`${prefix}-source`).length).toBe(0)
        expect(wildflower.getComponentsByType(`${prefix}-reader`).length).toBe(1)
        expect(staleIds(prefix)).toEqual({ keys: 0, members: 0 })
    })

    it('a component read through getComponent() in a computed leaves no entry when it is destroyed', async () => {
        const prefix = `cre${++seq}`
        const refs = define(prefix)
        wildflower.component(`${prefix}-watcher`, {
            computed: {
                label() {
                    const source = wildflower.getComponent(`${prefix}-source`)
                    return source ? source.state.label : 'none'
                }
            }
        })
        container.innerHTML = `<div data-component="${prefix}-host">
            <div data-render="on"><div data-component="${prefix}-source"></div></div>
            <div data-component="${prefix}-watcher"><span class="value" data-bind="label"></span></div>
        </div>`
        wildflower.scan()
        await settle()
        for (let i = 0; i < 3; i++) {
            refs.host().on = true
            await settle()
            expect(container.querySelector('.value').textContent).toBe('first')
            refs.host().on = false
            await settle()
        }
        expect(wildflower.getComponentsByType(`${prefix}-source`).length).toBe(0)
        expect(staleIds(prefix)).toEqual({ keys: 0, members: 0 })
    })
})
