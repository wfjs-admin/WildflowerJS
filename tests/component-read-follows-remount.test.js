/**
 * A component that reads another component by name ($name.path in markup,
 * getComponent() in a computed) reads the name, and not one instance of it:
 *
 *   - while no component of that name is mounted, the reader has nothing to
 *     show, as it has before the first one mounts;
 *   - when one is mounted again, the reader shows it and follows its writes;
 *   - when the one it read is destroyed and another of that name is still
 *     mounted, the reader moves to that one.
 *
 * The initial scan is run down both mount paths.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'
import { INIT_PATHS } from './helpers/init-paths.js'

const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))
const itIfLists = hasFeature('lists') ? it : it.skip
let seq = 0

describe('a reader of $name.path follows the name when the component it read is destroyed', () => {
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

    const text = (selector) => container.querySelector(selector).textContent
    const shown = (selector) => getComputedStyle(container.querySelector(selector)).display !== 'none'

    describe.each(Object.entries(INIT_PATHS))('via %s path', (pathName, run) => {
        // A host with a data-render section around the source, and a reader
        // beside the section. Each source instance registers itself in `sources`.
        const mount = async (readerDefinition, readerMarkup) => {
            const p = `crf${++seq}`
            const sources = []
            let host
            wildflower.component(`${p}-host`, { state: { on: true }, init() { host = this } })
            wildflower.component(`${p}-source`, { state: { label: 'first', open: true, rows: [{ id: 1, name: 'a' }] }, init() { sources.push(this) } })
            wildflower.component(`${p}-reader`, readerDefinition(p))
            container.innerHTML = `<div data-component="${p}-host">
                <div data-render="on"><div data-component="${p}-source"></div></div>
                <div data-component="${p}-reader">${readerMarkup(p)}</div>
            </div>`
            run(wildflower)
            await settle(200)
            return { p, host: () => host, latest: () => sources[sources.length - 1], count: () => sources.length }
        }

        it('data-bind: empty while the component is gone, then the next one mounted', async () => {
            const m = await mount(() => ({}), (p) => `<span class="value" data-bind="$${p}-source.label"></span>`)
            expect(text('.value')).toBe('first')
            m.latest().label = 'second'
            await settle()
            expect(text('.value')).toBe('second')

            m.host().on = false
            await settle()
            expect(wildflower.getComponentsByType(`${m.p}-source`).length).toBe(0)
            expect(text('.value')).toBe('')

            m.host().on = true
            await settle()
            expect(m.count()).toBe(2)
            expect(text('.value')).toBe('first')
            m.latest().label = 'third'
            await settle()
            expect(text('.value')).toBe('third')
        })

        it('data-show: hidden while the component is gone, then follows the next one', async () => {
            const m = await mount(() => ({}), (p) => `<span class="flag" data-show="$${p}-source.open">open</span>`)
            expect(shown('.flag')).toBe(true)

            m.host().on = false
            await settle()
            expect(shown('.flag')).toBe(false)

            m.host().on = true
            await settle()
            expect(shown('.flag')).toBe(true)
            m.latest().open = false
            await settle()
            expect(shown('.flag')).toBe(false)
        })

        it('a computed that calls getComponent(): its fallback while the component is gone, then the next one', async () => {
            const m = await mount((p) => ({
                computed: {
                    label() {
                        const source = wildflower.getComponent(`${p}-source`)
                        return source ? source.state.label : 'none'
                    }
                }
            }), () => `<span class="value" data-bind="label"></span>`)
            expect(text('.value')).toBe('first')

            m.host().on = false
            await settle()
            expect(text('.value')).toBe('none')

            m.host().on = true
            await settle()
            expect(text('.value')).toBe('first')
            m.latest().label = 'third'
            await settle()
            expect(text('.value')).toBe('third')
        })

        it('a computed that calls getComponent() before any component of the name is mounted follows the first one', async () => {
            const p = `crf${++seq}`
            let host
            let source
            wildflower.component(`${p}-host`, { state: { on: false }, init() { host = this } })
            wildflower.component(`${p}-source`, { state: { label: 'first' }, init() { source = this } })
            wildflower.component(`${p}-reader`, {
                computed: {
                    label() {
                        const found = wildflower.getComponent(`${p}-source`)
                        return found ? found.state.label : 'none'
                    }
                }
            })
            container.innerHTML = `<div data-component="${p}-host">
                <div data-render="on"><div data-component="${p}-source"></div></div>
                <div data-component="${p}-reader"><span class="value" data-bind="label"></span></div>
            </div>`
            run(wildflower)
            await settle(200)
            expect(text('.value')).toBe('none')

            host.on = true
            await settle()
            expect(text('.value')).toBe('first')
            source.label = 'second'
            await settle()
            expect(text('.value')).toBe('second')
        })

        itIfLists('data-list over $name.rows: no rows while the component is gone, then the next one\'s rows', async () => {
            const m = await mount(() => ({}), (p) => `<ul class="rows" data-list="$${p}-source.rows" data-key="id"><template><li data-bind="name"></li></template></ul>`)
            const rows = () => [...container.querySelectorAll('.rows li')].map(li => li.textContent)
            expect(rows()).toEqual(['a'])
            m.latest().rows.push({ id: 2, name: 'b' })
            await settle()
            expect(rows()).toEqual(['a', 'b'])

            m.host().on = false
            await settle()
            expect(rows()).toEqual([])

            m.host().on = true
            await settle()
            expect(rows()).toEqual(['a'])
            m.latest().rows.push({ id: 3, name: 'c' })
            await settle()
            expect(rows()).toEqual(['a', 'c'])
        })

        it('two components of the name: the reader moves to the one still mounted', async () => {
            const p = `crf${++seq}`
            const byLabel = {}
            let host
            wildflower.component(`${p}-host`, { state: { on: true }, init() { host = this } })
            wildflower.component(`${p}-source`, { state: { label: '' }, init() { this.label = this.element.dataset.label; byLabel[this.label] = this } })
            wildflower.component(`${p}-reader`, {})
            container.innerHTML = `<div data-component="${p}-host">
                <div data-render="on"><div data-component="${p}-source" data-label="one"></div></div>
                <div data-component="${p}-source" data-label="two"></div>
                <div data-component="${p}-reader"><span class="value" data-bind="$${p}-source.label"></span></div>
            </div>`
            run(wildflower)
            await settle(200)
            expect(text('.value')).toBe('one')

            host.on = false
            await settle()
            expect(wildflower.getComponentsByType(`${p}-source`).length).toBe(1)
            expect(text('.value')).toBe('two')
            byLabel.two.label = 'two again'
            await settle()
            expect(text('.value')).toBe('two again')
        })
    })
})
