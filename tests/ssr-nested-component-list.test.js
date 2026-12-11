/**
 * SSR adoption and a data-list inside a nested component. The list is the
 * nested component's: its server rows become that component's state and
 * never the state of the component around it, whatever name the two share.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms))
let n = 0
const uname = (b) => b + '-' + (++n)

describe.skipIf(!hasFeature('ssr') || !hasFeature('lists'))('SSR adoption: a list inside a nested component', () => {
  let container

  beforeAll(async () => { await loadFramework() })
  beforeEach(() => {
    resetFramework()
    container = document.createElement('div')
    document.body.appendChild(container)
  })
  afterEach(() => { container.remove() })

  const names = (rows) => Array.from(rows || []).map((r) => r.name)

  it('the outer component keeps its own rows of the same name, and the inner one adopts the server rows', async () => {
    const outer = uname('ssr-outer'), inner = uname('ssr-inner')
    container.innerHTML = `
      <div data-component="${outer}" data-ssr="true">
        <div data-component="${inner}" data-ssr="true">
          <ul data-list="rows">
            <template><li data-bind="name"></li></template>
            <li data-bind="name">Child</li>
          </ul>
        </div>
      </div>`
    wildflower.component(inner, { state: { rows: [] } })
    wildflower.component(outer, { state: { rows: [{ name: 'Parent' }] } })
    wildflower.scan(container)
    await settle()
    expect(names(wildflower.getComponent(outer).rows)).toEqual(['Parent'])
    expect(names(wildflower.getComponent(inner).rows)).toEqual(['Child'])
    expect(Array.from(container.querySelectorAll('li')).map((li) => li.textContent)).toEqual(['Child'])
  })

  it('the outer component gains no field from the inner component\'s list', async () => {
    const outer = uname('ssr-outer'), inner = uname('ssr-inner')
    container.innerHTML = `
      <div data-component="${outer}" data-ssr="true">
        <span data-bind="title">Server title</span>
        <div data-component="${inner}" data-ssr="true">
          <ul data-list="items">
            <template><li data-bind="name"></li></template>
            <li data-bind="name">One</li>
            <li data-bind="name">Two</li>
          </ul>
        </div>
      </div>`
    wildflower.component(inner, { state: { items: [] } })
    wildflower.component(outer, { state: { title: '' } })
    wildflower.scan(container)
    await settle()
    const comp = wildflower.getComponent(outer)
    expect(comp.title).toBe('Server title')
    expect(Object.keys(comp.stateManager._state || comp.state)).not.toContain('items')
    expect(names(wildflower.getComponent(inner).items)).toEqual(['One', 'Two'])
  })

  it('a list of the outer component beside the nested one is still adopted', async () => {
    const outer = uname('ssr-outer'), inner = uname('ssr-inner')
    container.innerHTML = `
      <div data-component="${outer}" data-ssr="true">
        <ul class="mine" data-list="rows">
          <template><li data-bind="name"></li></template>
          <li data-bind="name">Mine</li>
        </ul>
        <div data-component="${inner}" data-ssr="true">
          <ul data-list="rows">
            <template><li data-bind="name"></li></template>
            <li data-bind="name">Theirs</li>
          </ul>
        </div>
      </div>`
    wildflower.component(inner, { state: { rows: [] } })
    wildflower.component(outer, { state: { rows: [] } })
    wildflower.scan(container)
    await settle()
    expect(names(wildflower.getComponent(outer).rows)).toEqual(['Mine'])
    expect(names(wildflower.getComponent(inner).rows)).toEqual(['Theirs'])
  })
})
