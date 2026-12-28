/**
 * A pool row that reads a position (`marks[0]`, `tags[0].on`) shows what is
 * there, as text and as a condition, and shows the new one after an update.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 100) => new Promise((r) => setTimeout(r, ms))
const shown = (el) => getComputedStyle(el).display !== 'none'

describe.skipIf(!hasFeature('pools'))('a pool row that reads a position', () => {
    let host

    beforeAll(async () => { await loadFramework() })
    beforeEach(() => {
        resetFramework()
        host = document.createElement('div')
        document.body.appendChild(host)
    })
    afterEach(() => host.remove())

    it('shows it as text and as a condition, and follows an update', async () => {
        let ctx
        window.wildflower.component('pool-position', { pools: { dots: {} }, init() { ctx = this } })
        host.innerHTML = `<div data-component="pool-position"><div data-pool="dots" data-key="id"><template>
            <p><b data-bind="marks[0]"></b><i data-show="tags[0].on">x</i></p></template></div></div>`
        window.wildflower.scan(host)
        await settle()
        const dots = ctx.pools.dots
        dots.add({ id: 1, marks: ['one'], tags: [{ on: true }] })
        dots.add({ id: 2, marks: ['two'], tags: [{ on: false }] })
        await settle()
        const seen = () => [...host.querySelectorAll('p')].map((p) => [p.querySelector('b').textContent, shown(p.querySelector('i'))])
        expect(seen()).toEqual([['one', true], ['two', false]])

        dots.update(2, { marks: ['new'], tags: [{ on: true }] })
        await settle()
        expect(seen()).toEqual([['one', true], ['new', true]])
    })
})
