/**
 * A development build checks each $name a component's markup reads, and each
 * prop path the parent could not resolve at mount, once the page has settled,
 * some time after the component mounts. A component that is removed while a
 * check is still waiting can be garbage collected: the waiting check keeps
 * the component's id and nothing of the component.
 *
 * Collection is forced through the browser's debugging protocol, so these
 * run in Chromium only. The check exists in development builds only.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { cdp, server } from 'vitest/browser'
import { loadFramework, resetFramework, isMinifiedBuild } from './helpers/load-framework.js'

const settle = (ms = 150) => new Promise(r => setTimeout(r, ms))
const canCollect = server.browser === 'chromium'
let seq = 0

describe.skipIf(isMinifiedBuild() || !canCollect)('a removed component is released while its settled-page check waits', () => {
    let wildflower
    let container
    let debugWas
    let settleWas

    beforeAll(async () => {
        await loadFramework()
        wildflower = window.wildflower
    })

    beforeEach(() => {
        resetFramework()
        debugWas = wildflower.debug
        wildflower.debug = true
        settleWas = wildflower._devPropsSettleMs
        // Long enough that every check is still waiting when the test reads.
        wildflower._devPropsSettleMs = 20000
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        wildflower.debug = debugWas
        wildflower._devPropsSettleMs = settleWas
        container.remove()
    })

    const collect = async () => {
        for (let i = 0; i < 3; i++) await cdp().send('HeapProfiler.collectGarbage')
    }

    // Mounts and removes the child three times through a data-render section
    // and returns a weak reference to each child's element. No strong
    // reference to a child leaves this function.
    const mountAndRemoveThrice = async (childMarkup, childAttrs = '', childProps) => {
        const id = ++seq
        let host
        wildflower.component(`sc-host-${id}`, { state: { on: false, heading: 'Hello' }, init() { host = this } })
        wildflower.component(`sc-child-${id}`, childProps ? { props: childProps, state: { n: 1 } } : { state: { n: 1 } })
        container.innerHTML = `<div data-component="sc-host-${id}">
            <div data-render="on"><div class="sc-child" data-component="sc-child-${id}" ${childAttrs}>${childMarkup}</div></div>
        </div>`
        wildflower.scan()
        await settle()
        const refs = []
        for (let i = 0; i < 3; i++) {
            host.on = true
            await settle()
            refs.push(new WeakRef(container.querySelector('.sc-child')))
            host.on = false
            await settle()
        }
        return refs
    }

    it('a component whose markup reads no $name is collected (the measure works)', async () => {
        const refs = await mountAndRemoveThrice('<span data-bind="n"></span>')
        await collect()
        expect(refs[0].deref()).toBeUndefined()
        expect(refs[1].deref()).toBeUndefined()
    })

    it('a component whose markup reads a $name is collected before its check runs', async () => {
        wildflower.store('scStore', { state: { total: 5 } })
        const refs = await mountAndRemoveThrice('<span class="sc-total" data-bind="$scStore.total"></span>')
        await collect()
        expect(refs[0].deref()).toBeUndefined()
        expect(refs[1].deref()).toBeUndefined()
    })

    it('a component with a prop the parent resolves is collected (props do not hold it)', async () => {
        const refs = await mountAndRemoveThrice('<span data-bind="props.title"></span>',
            'data-prop-title="heading"', { title: { type: String } })
        await collect()
        expect(refs[0].deref()).toBeUndefined()
        expect(refs[1].deref()).toBeUndefined()
    })

    it('a component with a prop path the parent cannot resolve is collected before its check runs', async () => {
        const refs = await mountAndRemoveThrice('<span data-bind="props.title"></span>',
            'data-prop-title="headign"', { title: { type: String } })
        await collect()
        expect(refs[0].deref()).toBeUndefined()
        expect(refs[1].deref()).toBeUndefined()
    })
})
