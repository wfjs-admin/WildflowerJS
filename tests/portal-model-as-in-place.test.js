/**
 * A data-model control inside content a portal moved writes its component's
 * state as the same control would in place: data-model-lazy waits for
 * change, data-model-trim and data-model-number shape the value, a number
 * input gives a number, and a checkbox, a radio and a select give theirs.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const wait = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms))
const describeIfPortals = hasFeature('portals') ? describe : describe.skip

describeIfPortals('data-model in portaled content', () => {
  let container
  let target
  let wildflower
  let seq = 0

  beforeAll(async () => {
    await loadFramework()
  })

  beforeEach(() => {
    wildflower = window.wildflower
    resetFramework()
    container = document.createElement('div')
    target = document.createElement('div')
    target.id = 'pmaip-target-' + (++seq)
    document.body.appendChild(container)
    document.body.appendChild(target)
  })

  afterEach(() => {
    container.remove()
    target.remove()
  })

  // The same controls twice: once in a portal, once in place, each on its own component.
  async function mount(controls, state) {
    const moved = 'pmaip-moved-' + seq, inPlace = 'pmaip-place-' + seq
    wildflower.component(moved, { state: JSON.parse(JSON.stringify(state)), init() { this.element.innerHTML = `<div data-portal="#${target.id}">${controls}</div>` } })
    wildflower.component(inPlace, { state: JSON.parse(JSON.stringify(state)) })
    container.innerHTML = `<div data-component="${moved}"></div><div class="place" data-component="${inPlace}">${controls}</div>`
    await wildflower.scan(container)
    await wait(80)
    return {
      movedState: wildflower.getComponent(moved),
      placeState: wildflower.getComponent(inPlace),
      movedEl: (sel) => target.querySelector(sel),
      placeEl: (sel) => container.querySelector('.place ' + sel),
    }
  }
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }))
  // Do the same thing to the control in the portal and to the one in place.
  async function both(m, sel, act) {
    for (const el of [m.movedEl(sel), m.placeEl(sel)]) act(el)
    await wait()
  }

  it('data-model-lazy: typing does not write, change does', async () => {
    const m = await mount('<input type="text" class="f" data-model="price" data-model-lazy>', { price: 'old' })
    await both(m, '.f', (el) => { el.value = 'new'; fire(el, 'input') })
    expect(m.placeState.price).toBe('old')
    expect(m.movedState.price).toBe('old')
    await both(m, '.f', (el) => fire(el, 'change'))
    expect(m.placeState.price).toBe('new')
    expect(m.movedState.price).toBe('new')
  })

  it('data-model-trim and data-model-number shape the value', async () => {
    const m = await mount('<input type="text" class="t" data-model="name" data-model-trim><input type="text" class="n" data-model="qty" data-model-number>', { name: '', qty: 0 })
    await both(m, '.t', (el) => { el.value = '  Ada  '; fire(el, 'input') })
    await both(m, '.n', (el) => { el.value = '12.5'; fire(el, 'input') })
    expect([m.placeState.name, m.placeState.qty]).toEqual(['Ada', 12.5])
    expect([m.movedState.name, m.movedState.qty]).toEqual(['Ada', 12.5])
  })

  it('a number input gives a number', async () => {
    const m = await mount('<input type="number" class="n" data-model="count">', { count: 0 })
    await both(m, '.n', (el) => { el.value = '7'; fire(el, 'input') })
    expect(m.placeState.count).toBe(7)
    expect(m.movedState.count).toBe(7)
  })

  it('a checkbox, a radio and a select give their values', async () => {
    const m = await mount(`
      <input type="checkbox" class="c" data-model="on">
      <input type="radio" class="r1" name="size-${seq}" value="s" data-model="size"><input type="radio" class="r2" name="size-${seq}" value="l" data-model="size">
      <select class="s" data-model="color"><option value="red">Red</option><option value="blue">Blue</option></select>`, { on: false, size: 's', color: 'red' })
    await both(m, '.c', (el) => { el.checked = true; fire(el, 'change') })
    await both(m, '.r2', (el) => { el.checked = true; fire(el, 'change') })
    await both(m, '.s', (el) => { el.value = 'blue'; fire(el, 'change') })
    expect([m.placeState.on, m.placeState.size, m.placeState.color]).toEqual([true, 'l', 'blue'])
    expect([m.movedState.on, m.movedState.size, m.movedState.color]).toEqual([true, 'l', 'blue'])
  })

  it('a plain text input writes on each input event', async () => {
    const m = await mount('<input type="text" class="f" data-model="text">', { text: '' })
    await both(m, '.f', (el) => { el.value = 'a'; fire(el, 'input') })
    expect([m.placeState.text, m.movedState.text]).toEqual(['a', 'a'])
    await both(m, '.f', (el) => { el.value = 'ab'; fire(el, 'input') })
    expect([m.placeState.text, m.movedState.text]).toEqual(['ab', 'ab'])
  })
})
