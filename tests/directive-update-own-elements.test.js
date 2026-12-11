/**
 * A state write updates the custom directives the writing component runs,
 * wherever their elements are: in its own markup, on the root of a
 * component inside it, in content its portal moved. It does so without
 * searching the component's whole subtree for them, so the cost of a write
 * does not grow with the size of the component.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms))
const describeIfDirectives = hasFeature('directives') ? describe : describe.skip

describeIfDirectives('directive updates on a state write', () => {
  let container
  let wildflower
  let seq = 0
  let updates

  beforeAll(async () => {
    await loadFramework()
  })

  beforeEach(() => {
    wildflower = window.wildflower
    resetFramework()
    if (wildflower._customDirectives) wildflower._customDirectives.clear()
    container = document.createElement('div')
    document.body.appendChild(container)
    updates = []
    // A directive that records each update as "<its element's id>=<new value>".
    wildflower.directive('tip', {
      init() {},
      update(element, value) { updates.push(element.id + '=' + value) },
    })
  })

  afterEach(() => {
    if (container && container.parentNode) container.parentNode.removeChild(container)
    container = null
    if (wildflower._customDirectives) wildflower._customDirectives.clear()
  })

  async function mount(html) {
    container.innerHTML = html
    wildflower.scan(container)
    if (wildflower._forceCompleteRender) await wildflower._forceCompleteRender()
    await wait(60)
    updates.length = 0
  }

  it('updates the directive whose value changed, and no other', async () => {
    const name = 'duoe-' + (++seq)
    wildflower.component(name, { state: { label: 'a', other: 'x', n: 0 } })
    await mount(`<div data-component="${name}"><i id="one" data-tip="label"></i><i id="two" data-tip="other"></i><b data-bind="n"></b></div>`)
    const c = wildflower.getComponent(name)
    c.label = 'b'
    await wait()
    expect(updates).toEqual(['one=b'])
    c.n = 5
    await wait()
    expect(updates).toEqual(['one=b'])
    c.other = 'y'
    await wait()
    expect(updates).toEqual(['one=b', 'two=y'])
  })

  it('a write does not search the whole subtree for directive elements', async () => {
    const name = 'duoe-' + (++seq)
    wildflower.component(name, { state: { label: 'a', n: 0 } })
    await mount(`<div data-component="${name}"><i id="one" data-tip="label"></i><b data-bind="n"></b>${'<span>x</span>'.repeat(200)}</div>`)
    const c = wildflower.getComponent(name)
    const real = Element.prototype.querySelectorAll
    let wholeSubtree = 0
    Element.prototype.querySelectorAll = function (selector) {
      if (selector === '*') wholeSubtree++
      return real.apply(this, arguments)
    }
    try {
      for (let i = 1; i <= 10; i++) { c.n = i; await Promise.resolve() }
      c.label = 'b'
      await wait()
    } finally {
      Element.prototype.querySelectorAll = real
    }
    expect(container.querySelector('b').textContent).toBe('10')
    expect(updates).toEqual(['one=b'])
    expect(wholeSubtree).toBe(0)
  })

  it('a component with no directive of its own is not searched either', async () => {
    const name = 'duoe-' + (++seq)
    wildflower.component(name, { state: { n: 0 } })
    await mount(`<div data-component="${name}"><b data-bind="n"></b>${'<span>x</span>'.repeat(200)}</div>`)
    const c = wildflower.getComponent(name)
    const real = Element.prototype.querySelectorAll
    let wholeSubtree = 0
    Element.prototype.querySelectorAll = function (selector) {
      if (selector === '*') wholeSubtree++
      return real.apply(this, arguments)
    }
    try {
      for (let i = 1; i <= 10; i++) { c.n = i; await Promise.resolve() }
      await wait()
    } finally {
      Element.prototype.querySelectorAll = real
    }
    expect(container.querySelector('b').textContent).toBe('10')
    expect(wholeSubtree).toBe(0)
  })

  it('a directive inside a child component is the child\'s: the parent\'s write leaves it, the child\'s reaches it', async () => {
    const parent = 'duoe-p-' + (++seq), child = 'duoe-c-' + seq
    wildflower.component(parent, { state: { label: 'p' } })
    wildflower.component(child, { state: { label: 'c' } })
    await mount(`<div data-component="${parent}"><i id="mine" data-tip="label"></i><div data-component="${child}"><i id="theirs" data-tip="label"></i></div></div>`)
    wildflower.getComponent(parent).label = 'p2'
    await wait()
    expect(updates).toEqual(['mine=p2'])
    wildflower.getComponent(child).label = 'c2'
    await wait()
    expect(updates).toEqual(['mine=p2', 'theirs=c2'])
  })

  it('a directive on a child component\'s tag is the parent\'s', async () => {
    const parent = 'duoe-p-' + (++seq), child = 'duoe-c-' + seq
    wildflower.component(parent, { state: { label: 'p' } })
    wildflower.component(child, { state: { label: 'c' } })
    await mount(`<div data-component="${parent}"><div id="tag" data-component="${child}" data-tip="label"></div></div>`)
    wildflower.getComponent(child).label = 'c2'
    await wait()
    expect(updates).toEqual([])
    wildflower.getComponent(parent).label = 'p2'
    await wait()
    expect(updates).toEqual(['tag=p2'])
  })

  it.skipIf(!hasFeature('portals'))('a directive in content the component\'s portal moved is still updated', async () => {
    const name = 'duoe-' + (++seq)
    const out = document.createElement('div')
    out.id = 'duoe-out-' + seq
    document.body.appendChild(out)
    try {
      wildflower.component(name, { state: { label: 'a' } })
      await mount(`<div data-component="${name}"><div data-portal="#${out.id}"><i id="moved" data-tip="label"></i></div></div>`)
      expect(out.querySelector('#moved')).not.toBe(null)
      wildflower.getComponent(name).label = 'b'
      await wait()
      expect(updates).toEqual(['moved=b'])
    } finally {
      out.remove()
    }
  })

  it('a directive whose element was taken out by data-render gets no more updates', async () => {
    const name = 'duoe-' + (++seq)
    wildflower.component(name, { state: { label: 'a', shown: true } })
    await mount(`<div data-component="${name}"><div data-render="shown"><i id="gone" data-tip="label"></i></div><i id="kept" data-tip="label"></i></div>`)
    const c = wildflower.getComponent(name)
    c.shown = false
    await wait(80)
    updates.length = 0
    c.label = 'b'
    await wait()
    expect(updates).toEqual(['kept=b'])
  })

  it('after the component is removed, a write through a kept reference updates nothing', async () => {
    const name = 'duoe-' + (++seq)
    wildflower.component(name, { state: { label: 'a' } })
    await mount(`<div data-component="${name}"><i id="one" data-tip="label"></i></div>`)
    const c = wildflower.getComponent(name)
    wildflower.unregister(name)
    await wait()
    try { c.label = 'b' } catch (_) { /* a removed component may refuse the write */ }
    await wait()
    expect(updates).toEqual([])
  })
})
