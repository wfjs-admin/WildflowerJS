/**
 * "When this value changes, update that one": a watcher on a computed that
 * writes something the computed reads. The change the watcher causes is
 * delivered to it too, the page follows, and an async computed starts its
 * next request, all without anything else having to read the computed.
 * A watcher that changes its computed every time is stopped after 100
 * calls in a row (WF-240 in a development build).
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, whenSettled, isMinifiedBuild } from './helpers/load-framework.js'

const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms))

describe('a watcher that writes an input of the computed it watches', () => {
    let wildflower
    let container
    let seq = 0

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
        if (container && container.parentNode) container.parentNode.removeChild(container)
        container = null
    })

    it('a store watcher gets the change it caused', async () => {
        const name = 'wwoi-store-' + (++seq)
        const calls = []
        wildflower.store(name, {
            state: { x: 0 },
            computed: { twice() { return this.x * 2 } },
            watch: {
                twice(value, previous) {
                    calls.push([value, previous])
                    if (value === 2) this.x = 2
                },
            },
        })
        const s = wildflower.getStore(name)
        await wait()
        s.x = 1
        await wait()
        expect(calls).toEqual([[2, 0], [4, 2]])
        expect(s.twice).toBe(4)
    })

    it('a component watcher that caps a total: both changes arrive and the page shows the capped value', async () => {
        const name = 'wwoi-' + (++seq)
        const calls = []
        wildflower.component(name, {
            state: { qty: 1, price: 5 },
            computed: { total() { return this.qty * this.price } },
            watch: {
                total(value, previous) {
                    calls.push([value, previous])
                    if (value > 50) this.qty = 50 / this.price
                },
            },
        })
        container.innerHTML = `<div data-component="${name}"><b id="total" data-bind="total"></b><b id="qty" data-bind="qty"></b></div>`
        wildflower.scan(container)
        await whenSettled()
        await wait()
        const c = wildflower.getComponent(name)
        c.qty = 20
        await whenSettled()
        await wait()
        expect(calls).toEqual([[100, 5], [50, 100]])
        expect(container.querySelector('#total').textContent).toBe('50')
        expect(container.querySelector('#qty').textContent).toBe('10')
    })

    it('a chain of three steps arrives in order', async () => {
        const name = 'wwoi-chain-' + (++seq)
        const calls = []
        wildflower.store(name, {
            state: { n: 0 },
            computed: { step() { return this.n } },
            watch: { step(value) { calls.push(value); if (value > 0 && value < 3) this.n = value + 1 } },
        })
        const s = wildflower.getStore(name)
        await wait()
        s.n = 1
        await wait()
        expect(calls).toEqual([1, 2, 3])
        expect(s.n).toBe(3)
    })

    it('a watcher that writes nothing gets one call for each change', async () => {
        const name = 'wwoi-plain-' + (++seq)
        const calls = []
        wildflower.store(name, {
            state: { x: 0 },
            computed: { twice() { return this.x * 2 } },
            watch: { twice(value, previous) { calls.push([value, previous]) } },
        })
        const s = wildflower.getStore(name)
        await wait()
        s.x = 1
        await wait()
        s.x = 1
        await wait()
        s.x = 3
        await wait()
        expect(calls).toEqual([[2, 0], [6, 2]])
    })

    it('a watcher that changes its computed every time is stopped after 100 calls in a row', async () => {
        const name = 'wwoi-runaway-' + (++seq)
        let calls = 0
        const printed = []
        const realError = console.error
        console.error = (...a) => { printed.push(a.map(String).join(' ')) }
        let s
        try {
            wildflower.store(name, {
                state: { x: 0, running: true },
                computed: { twice() { return this.x * 2 } },
                watch: { twice() { calls++; if (this.running) this.x++ } },
            })
            s = wildflower.getStore(name)
            await wait()
            s.x = 1
            await wait()
        } finally {
            console.error = realError
        }
        expect(calls).toBe(100)
        expect(s.x).toBe(101)
        const said = printed.filter((line) => line.includes('WF-240'))
        if (isMinifiedBuild()) {
            expect(said).toEqual([])
        } else {
            expect(said.length).toBe(1)
            expect(said[0]).toContain("'twice'")
        }
        // The value it stopped at is the one recorded: the next change arrives once.
        s.running = false
        await wait()
        s.x = 500
        await wait()
        expect(calls).toBe(101)
    })

    it('a watcher that settles within 100 steps is not stopped', async () => {
        const name = 'wwoi-long-' + (++seq)
        let calls = 0
        wildflower.store(name, {
            state: { n: 0 },
            computed: { step() { return this.n } },
            watch: { step(value) { calls++; if (value < 60) this.n = value + 1 } },
        })
        const s = wildflower.getStore(name)
        await wait()
        s.n = 1
        await wait()
        expect(s.n).toBe(60)
        expect(calls).toBe(60)
    })

    it('an async computed whose watcher changes its input starts the next request by itself', async () => {
        const name = 'wwoi-async-' + (++seq)
        const started = []
        const release = {}
        const seen = []
        wildflower.store(name, {
            state: { x: 1 },
            computed: {
                answer() {
                    const x = this.x
                    started.push(x)
                    return new Promise((resolve) => { release[x] = () => resolve(x) })
                },
            },
            watch: { answer(value) { seen.push(value); if (value === 1) this.x = 2 } },
        })
        await wait()
        expect(started).toEqual([1])
        release[1]()
        await wait()
        expect(seen).toEqual([1])
        expect(started).toEqual([1, 2])
        release[2]()
        await wait()
        expect(seen).toEqual([1, 2])
    })
})
