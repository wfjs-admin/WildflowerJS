/**
 * A component removed while its own init() runs (its init() unregisters it,
 * or an action replayed after init() does) is gone: it does not tick, it
 * gets no afterInit hook, and a component beside it is not affected.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

// The shared frame loop that runs tick() lives with pools.
const describeIfPools = hasFeature('pools') ? describe : describe.skip

const frames = (k) => new Promise((resolve) => {
    let left = k
    const step = () => { if (--left <= 0) resolve(); else requestAnimationFrame(step) }
    requestAnimationFrame(step)
})

describeIfPools('a component removed during its own init()', () => {
    let wildflower
    let container
    let seq = 0
    const unhooks = []

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
        container = document.createElement('div')
        document.body.appendChild(container)
    })

    afterEach(() => {
        while (unhooks.length) unhooks.pop()()
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })

    it('does not tick', async () => {
        const name = 'rdi-' + (++seq)
        let ticks = 0
        wildflower.component(name, {
            init() { wildflower.unregister(name) },
            tick() { ticks++ },
        })
        container.innerHTML = `<div data-component="${name}"></div>`
        wildflower.scan(container)
        await frames(8)
        expect(wildflower.getComponent(name)).toBe(null)
        expect(ticks).toBe(0)
    })

    it('gets no afterInit hook, and a component beside it gets its own and ticks', async () => {
        const gone = 'rdi-gone-' + (++seq), kept = 'rdi-kept-' + seq
        let goneTicks = 0, keptTicks = 0
        const after = []
        unhooks.push(wildflower.hook('component:afterInit', (instance) => { after.push(instance.name) }))
        wildflower.component(gone, { init() { wildflower.unregister(gone) }, tick() { goneTicks++ } })
        wildflower.component(kept, { init() {}, tick() { keptTicks++ } })
        container.innerHTML = `<div data-component="${gone}"></div><div data-component="${kept}"></div>`
        wildflower.scan(container)
        await frames(8)
        expect(after).toEqual([kept])
        expect(goneTicks).toBe(0)
        expect(keptTicks).toBeGreaterThan(3)
    })

    it('removed after an await in an async init(), it stops ticking', async () => {
        const name = 'rdi-async-' + (++seq)
        let ticks = 0
        wildflower.component(name, {
            async init() { await frames(3); wildflower.unregister(name) },
            tick() { ticks++ },
        })
        container.innerHTML = `<div data-component="${name}"></div>`
        wildflower.scan(container)
        await frames(8)
        const then = ticks
        await frames(6)
        expect(wildflower.getComponent(name)).toBe(null)
        expect(ticks).toBe(then)
    })
})
