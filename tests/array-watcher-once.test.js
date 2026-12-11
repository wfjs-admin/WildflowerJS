/**
 * A watcher on an array in state runs once for one write to a field of one
 * of its entries (rows[0].n++), as a watcher on an object runs once for a
 * write to one of its fields. A watcher that saves, counts or writes state
 * does so once.
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import { loadFramework, resetFramework } from './helpers/load-framework.js'

const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms))

describe('a watcher on an array, and a write inside one of its entries', () => {
    let wildflower
    let seq = 0

    beforeAll(async () => {
        await loadFramework()
    })

    beforeEach(() => {
        wildflower = window.wildflower
        resetFramework()
    })

    it('a store watcher that counts saves runs once', async () => {
        const name = 'awo-' + (++seq)
        const paths = []
        wildflower.store(name, {
            state: { rows: [{ n: 0 }, { n: 0 }], saves: 0 },
            watch: { rows(value, previous, path) { paths.push(path); this.saves++ } },
        })
        const s = wildflower.getStore(name)
        await wait()
        s.rows[0].n++
        await wait()
        expect(paths).toEqual(['rows.0.n'])
        expect(s.saves).toBe(1)
        s.rows[1].n = 5
        await wait()
        expect(paths).toEqual(['rows.0.n', 'rows.1.n'])
        expect(s.saves).toBe(2)
    })

    it('an entry replaced, and an entry pushed, each run it once', async () => {
        const name = 'awo-' + (++seq)
        let runs = 0
        wildflower.store(name, {
            state: { rows: [{ n: 0 }] },
            watch: { rows() { runs++ } },
        })
        const s = wildflower.getStore(name)
        await wait()
        s.rows[0] = { n: 9 }
        await wait()
        expect(runs).toBe(1)
        s.rows.push({ n: 1 })
        await wait()
        expect(runs).toBe(2)
    })

    it('watchers at each level above a nested entry run once each', async () => {
        const name = 'awo-' + (++seq)
        const ran = []
        wildflower.store(name, {
            state: { board: { cells: [{ v: 0 }, { v: 0 }], title: 't' } },
            watch: {
                board() { ran.push('board') },
                'board.cells'() { ran.push('board.cells') },
            },
        })
        const s = wildflower.getStore(name)
        await wait()
        s.board.cells[1].v = 3
        await wait()
        expect(ran.slice().sort()).toEqual(['board', 'board.cells'])
    })

    it('an array inside an entry of an array: each watcher above the write runs once', async () => {
        const name = 'awo-' + (++seq)
        const ran = []
        wildflower.store(name, {
            state: { lists: [{ items: [{ done: false }] }] },
            watch: { lists() { ran.push('lists') } },
        })
        const s = wildflower.getStore(name)
        await wait()
        s.lists[0].items[0].done = true
        await wait()
        expect(ran).toEqual(['lists'])
    })

    it('a component watcher runs once too', async () => {
        const name = 'awo-c-' + (++seq)
        let runs = 0
        const container = document.createElement('div')
        document.body.appendChild(container)
        try {
            wildflower.component(name, { state: { rows: [{ n: 0 }] }, watch: { rows() { runs++ } } })
            container.innerHTML = `<div data-component="${name}"></div>`
            wildflower.scan(container)
            await wait(80)
            wildflower.getComponent(name).rows[0].n = 4
            await wait()
            expect(runs).toBe(1)
        } finally {
            container.remove()
        }
    })
})
