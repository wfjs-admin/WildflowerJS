/**
 * Submitting a form writes each control where typing in it would: a browser's
 * autofill or a value set from code may not have fired an event, so submit
 * reads every control once more.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js'

let seq = 0
const uname = (p) => `${p}-fsw-${++seq}`
const settle = (ms = 60) => new Promise(r => setTimeout(r, ms))
const itLists = hasFeature('lists') ? it : it.skip

describe('A form submit writes where typing writes', () => {
  let container, wildflower

  beforeAll(async () => {
    await loadFramework()
    wildflower = window.wildflower
  })

  beforeEach(() => {
    resetFramework()
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => container.remove())

  const mount = async (html) => {
    container.innerHTML = html
    wildflower.scan(container)
    await settle()
  }

  // A value the page has not been told about, then a submit.
  const fillAndSubmit = async (value) => {
    container.querySelector('input').value = value
    container.querySelector('form').requestSubmit()
    await settle()
  }

  it('to the component, when its field and a store share a name', async () => {
    const name = uname('checkout'); const c = uname('c')
    let submitted
    wildflower.store(name, { state: { email: 'store-side' } })
    wildflower.component(c, {
      state: { [name]: { email: '' } },
      save() { submitted = this[name].email }
    })
    await mount(`<div data-component="${c}"><form data-action="save"><input data-model="${name}.email"></form></div>`)
    await fillAndSubmit('autofilled')

    expect(submitted).toBe('autofilled')
    expect(wildflower.getStore(name).email).toBe('store-side')
  })

  it('to the store, when the component has no field of that name', async () => {
    const name = uname('checkout'); const c = uname('c')
    wildflower.store(name, { state: { email: '' } })
    wildflower.component(c, { state: {}, save() {} })
    await mount(`<div data-component="${c}"><form data-action="save"><input data-model="${name}.email"></form></div>`)
    await fillAndSubmit('autofilled')

    expect(wildflower.getStore(name).email).toBe('autofilled')
  })

  it('to a child component, for a control in one inside the form', async () => {
    const c = uname('c'); const kid = uname('kid')
    let form, child, submitted
    wildflower.component(kid, { state: { name: 'card holder' }, init() { child = this } })
    wildflower.component(c, { state: { name: 'Ann' }, init() { form = this }, save() { submitted = this.name } })
    await mount(`<div data-component="${c}"><form data-action="save">
      <input data-model="name"><div data-component="${kid}"><input class="kid" data-model="name"></div>
    </form></div>`)
    container.querySelector('.kid').value = 'filled in'
    await fillAndSubmit('Bea')

    expect([submitted, form.name, child.name]).toEqual(['Bea', 'Bea', 'filled in'])
  })

  itLists('to the row, for a control in a component that has not registered yet', async () => {
    const c = uname('c')
    wildflower.component(c, { state: { items: [{ name: 'a' }] } })
    await mount(`<div data-component="${c}"><ul data-list="items"><template><li>
      <div data-component="${uname('later')}"><input data-model="name"></div>
    </li></template></ul></div>`)

    const input = container.querySelector('input')
    input.value = 'typed'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await settle()

    const inst = wildflower.componentInstances.get(container.querySelector('[data-component]').dataset.componentId)
    expect(inst.state.items[0].name).toBe('typed')
  })
})
