/**
 * A copy of a mounted component's markup put back into the page, as a
 * history restore (htmx, an innerHTML snapshot) or a page cache (Turbo,
 * cloneNode) does, comes alive. The copy carries the data-component-id of an
 * instance that still exists until the old node is collected; it is not that
 * instance's element, so the scan mounts it. A moved root keeps its instance.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 200) => new Promise(r => setTimeout(r, ms))
let seq = 0
// After one click the page shows 4. A server-rendered copy adopts the 4 it
// shows, so the next click gives 5; a client component's copy mounts from
// its declared state (3), so the next click gives 4.
const afterClick = (ssr) => (ssr ? '5' : '4')

describe('A restored copy of a mounted component', () => {
    let wildflower, container
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })

    const cases = hasFeature('ssr') ? [false, true] : [false]
    for (const ssr of cases) {
        const mount = async () => {
            const name = 'snap-' + (++seq)
            wildflower.component(name, { state: { count: 3 }, inc() { this.count++ } })
            container.innerHTML = `<div data-component="${name}" ${ssr ? 'data-ssr="true"' : ''}><span class="v" data-bind="count" data-type="number">3</span><button class="b" data-action="inc">+</button></div>`
            wildflower.scan(container)
            await settle()
            container.querySelector('.b').click()
            await settle(50)
            expect(container.querySelector('.v').textContent).toBe('4')
            return name
        }

        it(`comes alive after an innerHTML snapshot is put back (ssr=${ssr})`, async () => {
            await mount()
            container.innerHTML = container.innerHTML
            await settle(400)
            const root = container.querySelector('[data-component]')
            expect(!!wildflower.getComponentInstance(root.dataset.componentId)).toBe(true)
            container.querySelector('.b').click()
            await settle(50)
            expect(container.querySelector('.v').textContent).toBe(afterClick(ssr))
        })

        it(`comes alive after a cloneNode copy replaces it (ssr=${ssr})`, async () => {
            await mount()
            const live = container.firstElementChild
            const clone = live.cloneNode(true)
            live.replaceWith(clone)
            await settle(400)
            expect(!!wildflower.getComponentInstance(clone.dataset.componentId)).toBe(true)
            clone.querySelector('.b').click()
            await settle(50)
            expect(clone.querySelector('.v').textContent).toBe(afterClick(ssr))
        })

        it(`a moved root keeps its instance (ssr=${ssr})`, async () => {
            const name = await mount()
            const live = container.firstElementChild
            const id = live.dataset.componentId
            const other = document.createElement('section')
            container.appendChild(other)
            other.appendChild(live)
            await settle(400)
            expect(live.dataset.componentId).toBe(id)
            expect(wildflower.getComponentsByType(name).length).toBe(1)
            live.querySelector('.b').click()
            await settle(50)
            expect(live.querySelector('.v').textContent).toBe('5')
        })
    }
})
