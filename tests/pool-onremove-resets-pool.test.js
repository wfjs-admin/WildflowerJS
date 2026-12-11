/**
 * A pool whose onRemove hook changes the pool itself: clears it, adds to it,
 * or removes another entity. When remove() comes back from the hook, the
 * pool holds what the hook left: its keys, its items, and its elements on
 * the page agree.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, waitForCompleteRender } from './helpers/load-framework.js'

const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms))

describe.skipIf(!hasFeature('pools'))('a pool changed from its own onRemove hook', () => {
  let host
  let seq = 0

  beforeAll(async () => {
    await loadFramework()
  })

  beforeEach(() => {
    resetFramework()
    host = document.createElement('div')
    document.body.appendChild(host)
  })

  afterEach(() => {
    host.remove()
  })

  // A component with one pool, rendered as a <b> per entity showing its id.
  async function mount(onRemove) {
    const name = 'porp-' + (++seq)
    let inst = null
    wildflower.component(name, { state: {}, pools: { items: { onRemove } }, init() { inst = this } })
    host.innerHTML = `<div data-component="${name}"><div data-pool="items"><template><b data-bind="id"></b></template></div></div>`
    if (wildflower._setupDynamicComponentDetection) wildflower._setupDynamicComponentDetection()
    await waitForCompleteRender()
    await settle()
    return inst
  }
  const ids = (pool) => pool.items.map((item) => item.id).sort((a, b) => a - b)
  const shown = () => Array.from(host.querySelectorAll('[data-pool] b')).map((b) => Number(b.textContent)).sort((a, b) => a - b)
  // The pool's three views of itself: its items, the keys it finds, the page.
  async function expectPool(pool, expected) {
    await settle()
    expect(ids(pool)).toEqual(expected)
    expect(pool.size).toBe(expected.length)
    for (const id of expected) expect(pool.get(id) && pool.get(id).id).toBe(id)
    expect(shown()).toEqual(expected)
  }

  // clear() calls the hook for each entity it removes, the one being removed
  // included, so a hook that clears says it is already doing so.
  it('the hook clears the pool and adds a new entity', async () => {
    let resetting = false
    const c = await mount(function (item) {
      if (item.id !== 1 || resetting) return
      resetting = true
      this.pools.items.clear()
      this.pools.items.add({ id: 99 })
      resetting = false
    })
    const pool = c.pools.items
    pool.add([{ id: 1 }, { id: 2 }, { id: 3 }])
    await expectPool(pool, [1, 2, 3])
    expect(pool.remove(1)).toBe(true)
    await expectPool(pool, [99])
    pool.add({ id: 100 })
    await expectPool(pool, [99, 100])
    expect(pool.remove(99)).toBe(true)
    await expectPool(pool, [100])
  })

  it('the hook clears the pool', async () => {
    let resetting = false
    const c = await mount(function (item) {
      if (item.id !== 2 || resetting) return
      resetting = true
      this.pools.items.clear()
      resetting = false
    })
    const pool = c.pools.items
    pool.add([{ id: 1 }, { id: 2 }, { id: 3 }])
    expect(pool.remove(2)).toBe(true)
    await expectPool(pool, [])
    pool.add([{ id: 5 }, { id: 6 }])
    await expectPool(pool, [5, 6])
  })

  it('the hook removes another entity', async () => {
    const c = await mount(function (item) { if (item.id === 1) this.pools.items.remove(3) })
    const pool = c.pools.items
    pool.add([{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }])
    expect(pool.remove(1)).toBe(true)
    await expectPool(pool, [2, 4])
  })

  it('the hook adds an entity', async () => {
    const c = await mount(function (item) { if (item.id === 1) this.pools.items.add({ id: 50 }) })
    const pool = c.pools.items
    pool.add([{ id: 1 }, { id: 2 }])
    expect(pool.remove(1)).toBe(true)
    await expectPool(pool, [2, 50])
  })
})
