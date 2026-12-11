/**
 * SSR adoption of a form control that declares its type. A control's value
 * is in its value, not in its text, so data-type="number" on an input reads
 * the number the server put there, and the other types read the control's
 * value the same way. An element that shows a number as text is unchanged.
 */

import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms))
let n = 0
const uname = (b) => b + '-' + (++n)

describe.skipIf(!hasFeature('ssr'))('SSR adoption: a form control with data-type', () => {
  let container

  beforeAll(async () => { await loadFramework() })
  beforeEach(() => {
    resetFramework()
    container = document.createElement('div')
    document.body.appendChild(container)
  })
  afterEach(() => { container.remove() })

  async function adopt(markup, state) {
    const name = uname('ssr-typed')
    container.innerHTML = `<div data-component="${name}" data-ssr="true">${markup}</div>`
    wildflower.component(name, { state })
    wildflower.scan(container)
    await settle()
    return wildflower.getComponent(name)
  }

  it('a number input adopts the number in its value', async () => {
    const c = await adopt('<input type="number" data-type="number" data-model="qty" value="42">', { qty: 1 })
    expect(c.qty).toBe(42)
    expect(container.querySelector('input').value).toBe('42')
  })

  it('a text input, a select and a textarea with data-type="number" do too', async () => {
    const c = await adopt(`
      <input type="text" data-type="number" data-model="a" value="7.5">
      <select data-type="number" data-model="b"><option value="1">One</option><option value="3" selected>Three</option></select>
      <textarea data-type="number" data-model="c">12</textarea>`, { a: 0, b: 0, c: 0 })
    expect([c.a, c.b, c.c]).toEqual([7.5, 3, 12])
  })

  it('a control with data-type="json" or "boolean" reads its value', async () => {
    const c = await adopt(`
      <input type="hidden" data-type="json" data-model="tags" value='["a","b"]'>
      <input type="text" data-type="boolean" data-model="on" value="true">`, { tags: [], on: false })
    expect(Array.from(c.tags)).toEqual(['a', 'b'])
    expect(c.on).toBe(true)
  })

  it('a control with data-type="html" adopts its value exactly, spaces at the ends included', async () => {
    const c = await adopt(`
      <input type="text" data-type="html" data-model="body" value="  <b>hello</b> ">
      <textarea data-type="html" data-model="note"> <i>x</i> & more </textarea>`, { body: '', note: '' })
    expect(c.body).toBe('  <b>hello</b> ')
    expect(c.note).toBe(' <i>x</i> & more ')
    expect(container.querySelector('input').value).toBe('  <b>hello</b> ')
  })

  it('an ordinary element with data-type="html" still adopts its markup', async () => {
    const c = await adopt('<div data-bind="body" data-type="html"><b>hello</b> world</div>', { body: '' })
    expect(c.body).toBe('<b>hello</b> world')
  })

  it('an element that shows a number as text still reads its text', async () => {
    const c = await adopt('<span data-bind="age" data-type="number">30</span>', { age: 0 })
    expect(c.age).toBe(30)
  })

  it('a number input with no value adopts 0, as an empty number element does', async () => {
    const c = await adopt('<input type="number" data-type="number" data-model="qty">', { qty: 5 })
    expect(c.qty).toBe(0)
  })
})
