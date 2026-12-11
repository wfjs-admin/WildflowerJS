/**
 * Two ways to reach a store that can look like mistakes and are supported:
 * this.getStore('name') on a component's context returns the store, and a
 * store's state reads as store.value and as store.state.value.
 *
 * Skipped on minified builds.
 */

import { describe, it, expect, beforeEach, beforeAll, afterEach } from 'vitest'
import { loadFramework, resetFramework, isMinifiedBuild, waitForCompleteRender } from './helpers/load-framework.js'

function ensureComponentScanning(wildflower) {
    if (wildflower._setupDynamicComponentDetection) {
        wildflower._setupDynamicComponentDetection()
    }
}

describe.skipIf(isMinifiedBuild())('store access forms that are supported', () => {
    let testContainer

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        resetFramework()
        testContainer = document.createElement('div')
        document.body.appendChild(testContainer)
    })

    afterEach(() => {
        if (testContainer && testContainer.parentNode) {
            testContainer.parentNode.removeChild(testContainer)
        }
        testContainer = null
    })

    it('this.getStore() on a component context returns the store', async () => {
        // The context provides getStore() as a delegate to the global
        // store registry.
        window.wildflower.store('cu-target', { state: { hello: 'yes' } })
        let got = null
        window.wildflower.component('cu-getstore', {
            state: {},
            init() { got = this.getStore('cu-target') }
        })
        testContainer.innerHTML = '<div data-component="cu-getstore"></div>'
        ensureComponentScanning(window.wildflower)
        await waitForCompleteRender()
        await new Promise(r => setTimeout(r, 30))

        expect(got).toBeTruthy()
        expect(got.hello).toBe('yes')
    })

    it('store.value and store.state.value both read the state and follow a write', () => {
        window.wildflower.store('cu-shape', { state: { count: 7 } })
        const s = window.wildflower.getStore('cu-shape')
        expect(s.count).toBe(7)
        expect(s.state.count).toBe(7)
        s.count = 8
        expect(s.state.count).toBe(8)
    })
})
