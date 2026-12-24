/**
 * Markup inside a data-component whose name is never registered does nothing.
 * A development build says so (WF-525) when somebody uses it: a click, an
 * input, a change or a submit on an element wired with data-action or
 * data-model, once per name. Nothing is reported while the page only shows
 * the markup, or where a component around it runs the action.
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { loadFramework, hasFeature, hasConsoleWarnings } from './helpers/load-framework.js'

const dev = hasConsoleWarnings()
const wait = (ms = 60) => new Promise(r => setTimeout(r, ms))

describe('A component that is never registered', () => {
  let host, lines, spies

  beforeAll(async () => { await loadFramework() })
  afterEach(() => {
    if (spies) spies.forEach(s => s.mockRestore())
    spies = null
    if (host) host.remove()
    host = null
  })

  async function page(html) {
    lines = []
    const rec = (...args) => { lines.push(args.map(String).join(' ')) }
    spies = [vi.spyOn(console, 'error').mockImplementation(rec), vi.spyOn(console, 'warn').mockImplementation(rec)]
    host = document.createElement('div')
    host.innerHTML = html
    document.body.append(host)
    wildflower.scan()
    await wait()
    return host
  }
  // The report's own line; its docs link follows on a line of its own.
  const reports = () => lines.filter(l => l.includes('[WF-525]'))
  const fire = (selector, type) => host.querySelector(selector)
    .dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))

  // One report in development, naming what is given; none in production.
  function expectReport(...parts) {
    expect(reports()).toHaveLength(dev ? 1 : 0)
    if (dev) for (const part of parts) expect(lines.join('\n')).toContain(part)
  }

  it('a click on its button is reported, and showing it is not', async () => {
    await page('<div data-component="uc-cart"><span data-bind="count">3</span> <button data-action="clear"><b>Empty</b></button></div>')
    await wait(200)
    expect(reports()).toEqual([])
    host.querySelector('b').click()
    expectReport('data-action="clear"', 'data-component="uc-cart"')
  })

  it('it is reported once for a name', async () => {
    await page('<div data-component="uc-once"><button data-action="a">a</button></div><div data-component="uc-once"><button class="b" data-action="b">b</button></div>')
    host.querySelector('button').click()
    host.querySelector('button').click()
    host.querySelector('.b').click()
    expectReport('uc-once')
  })

  it('typing in a data-model field is reported', async () => {
    await page('<div data-component="uc-typing"><input data-model="name"></div>')
    fire('input', 'input')
    fire('input', 'change')
    expectReport('data-model="name"', 'uc-typing')
  })

  it('choosing in a data-model select is reported', async () => {
    await page('<div data-component="uc-choice"><select data-model="size"><option>S</option></select></div>')
    fire('select', 'change')
    expectReport('data-model="size"')
  })

  it('submitting its form is reported', async () => {
    await page('<div data-component="uc-form"><form data-action="submit:save"><input name="q"></form></div>')
    host.addEventListener('submit', e => e.preventDefault())
    fire('form', 'submit')
    expectReport('submit:save', 'uc-form')
  })

  it('a click in a server-rendered row of its list is reported', async () => {
    await page('<div data-component="uc-rows"><ul data-list="items"><template><li><button data-action="pick">x</button></li></template><li><button class="row" data-action="pick">x</button></li></ul></div>')
    host.querySelector('.row').click()
    expectReport('data-action="pick"', 'uc-rows')
  })

  it('the wf-prefixed attributes are reported as they are written', async () => {
    await page('<div data-wf-component="uc-prefixed"><button data-wf-action="go">x</button></div>')
    host.querySelector('button').click()
    expectReport('data-wf-action="go"', 'data-wf-component="uc-prefixed"')
  })

  it('a registered name close to it is suggested', async () => {
    wildflower.component('uc-mini-basket', { state: {} })
    await page('<div data-component="uc-mini-baskte"><button data-action="go">x</button></div>')
    host.querySelector('button').click()
    expectReport('Did you mean "uc-mini-basket"')
  })

  it('nested in a registered component, its own button is reported', async () => {
    const ran = []
    wildflower.component('uc-outer', { state: {}, go() { ran.push('go') } })
    await page('<div data-component="uc-outer"><div data-component="uc-inner"><button data-action="go">x</button></div></div>')
    host.querySelector('button').click()
    expect(ran).toEqual([])
    expectReport('uc-inner')
  })

  it('registered after the click, its next click runs and nothing more is reported', async () => {
    const ran = []
    await page('<div data-component="uc-late"><button data-action="go">x</button></div>')
    host.querySelector('button').click()
    expectReport('uc-late')
    wildflower.component('uc-late', { state: {}, go() { ran.push('go') } })
    await wait()
    host.querySelector('button').click()
    expect(ran).toEqual(['go'])
    expectReport('uc-late')
  })

  it('a registered component is not reported', async () => {
    const ran = []
    wildflower.component('uc-known', { state: { name: '' }, go() { ran.push('go') } })
    await page('<div data-component="uc-known"><button data-action="go">x</button><input data-model="name"></div>')
    host.querySelector('button').click()
    fire('input', 'input')
    expect(ran).toEqual(['go'])
    expect(reports()).toEqual([])
  })

  it('an action on its own root is reported: the component around it does not run it', async () => {
    const ran = []
    wildflower.component('uc-around', { state: {}, go() { ran.push('go') } })
    await page('<div data-component="uc-around"><div class="in" data-component="uc-tagged" data-action="go">x</div></div>')
    host.querySelector('.in').click()
    expect(ran).toEqual([])
    expectReport('uc-tagged')
  })

  it('an action on a registered component\'s root runs, and is not reported', async () => {
    const ran = []
    wildflower.component('uc-root', { state: {}, go() { ran.push('go') } })
    await page('<div class="in" data-component="uc-root" data-action="go">x</div>')
    host.querySelector('.in').click()
    expect(ran).toEqual(['go'])
    expect(reports()).toEqual([])
  })

  it.skipIf(!hasFeature('list'))('in a row of a registered component\'s list, which runs the action, it is not reported', async () => {
    const ran = []
    wildflower.component('uc-list-owner', { state: { items: [{ id: 1 }] }, go() { ran.push('go') } })
    await page('<div data-component="uc-list-owner"><ul data-list="items"><template><li><div data-component="uc-in-row"><button data-action="go">x</button></div></li></template></ul></div>')
    host.querySelector('li button').click()
    expect(ran).toEqual(['go'])
    expect(reports()).toEqual([])
  })

  it('a click that nothing listens for is not reported', async () => {
    await page('<div data-component="uc-idle"><button class="plain">x</button><p data-action="mouseenter:peek">y</p><span data-bind="z">z</span></div>')
    host.querySelector('.plain').click()
    host.querySelector('p').click()
    host.querySelector('span').click()
    expect(reports()).toEqual([])
  })
})
