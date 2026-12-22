/**
 * A data-ssr component takes its starting state from the page as it is when
 * the component mounts:
 * - what the user typed or ticked before the component's definition arrived
 *   is kept;
 * - a component the HTML parser has not finished reading is not adopted until
 *   its markup is complete, so content after an inline script, or after a
 *   network chunk boundary, is part of its state;
 * - a component mounted a second time on the same element (re-attached after
 *   its instance was destroyed, registered again, or brought back by a scan)
 *   adopts what the page shows, as on its first mount.
 */

import { describe, it, expect, afterEach, beforeAll, beforeEach } from 'vitest'
import { loadFramework, resetFramework, hasFeature, getFrameworkScripts } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip
const describeIfLists = hasFeature('ssr') && hasFeature('lists') ? describe : describe.skip
const SCRIPT_SRC = getFrameworkScripts()[0]

const frames = []
async function loadPage(html) {
    const iframe = document.createElement('iframe')
    iframe.style.cssText = 'position:absolute;left:-9999px;top:0;width:600px;height:400px'
    document.body.appendChild(iframe)
    frames.push(iframe)
    await new Promise(resolve => { iframe.addEventListener('load', resolve, { once: true }); iframe.srcdoc = html })
    return { win: iframe.contentWindow, doc: iframe.contentDocument }
}
const wait = (win, ms) => new Promise(r => win.setTimeout(r, ms))
const settle = (ms = 250) => new Promise(r => setTimeout(r, ms))
const plain = (v) => JSON.parse(JSON.stringify(v))
const texts = (root, sel) => [...root.querySelectorAll(sel)].map(n => n.textContent)
afterEach(() => { for (const f of frames) f.remove(); frames.length = 0 })

const head = (extra = '') => `<!DOCTYPE html><html><head><meta charset="utf-8"><script src="${SCRIPT_SRC}"></script>${extra}</head>`

describeIfSSR('SSR: input made before the definition arrives', () => {
    const FORM = `<form id="c" data-component="signup" data-ssr="true">
      <input id="email" data-model="email" value="">
      <input id="agree" type="checkbox" data-model="agree" data-type="boolean">
    </form>`
    const DEF = `wildflower.component('signup', { state: { email: '', agree: false }, init() { window.__ctx = this } });`

    it('text typed and a box ticked before a late definition are kept', async () => {
        const { win, doc } = await loadPage(`${head()}<body>${FORM}</body></html>`)
        await wait(win, 150)
        const email = doc.getElementById('email')
        email.value = 'ada@example.com'
        email.dispatchEvent(new win.Event('input', { bubbles: true }))
        doc.getElementById('agree').checked = true
        await wait(win, 200)
        win.eval(DEF)
        await wait(win, 300)
        expect(doc.getElementById('email').value).toBe('ada@example.com')
        expect(doc.getElementById('agree').checked).toBe(true)
        expect(win.__ctx.email).toBe('ada@example.com')
        expect(win.__ctx.agree).toBe(true)
    })
})

describeIfLists('SSR: a component the parser has not finished reading', () => {
    const DEF = `<script>wildflower.component('feed', {
      state: { heading: '', footer: '', items: [] },
      init() { window.__ctx = this }
    });</script>`

    const page = (where) => `${head(where === 'head' ? DEF : '')}<body>
<div id="c" data-component="feed" data-ssr="true">
  <h1 data-bind="heading">Server heading</h1>
  <ul id="list" data-list="items">
    <template><li data-bind="name"></li></template>
    <li data-bind="name">one</li>
    <li data-bind="name">two</li>
    <li data-bind="name">three</li>
  </ul>
  <script>window.__mid = 1</script>
  <p id="f" data-bind="footer">Server footer</p>
</div>
${where === 'tail' ? DEF : ''}
</body></html>`

    for (const where of ['head', 'tail']) {
        it(`content after an inline script in the component is in its state (definition in ${where})`, async () => {
            const { win, doc } = await loadPage(page(where))
            await wait(win, 300)
            expect(win.__ctx.footer).toBe('Server footer')
            expect(doc.getElementById('f').textContent).toBe('Server footer')
            expect(plain(win.__ctx.items).map(i => i.name)).toEqual(['one', 'two', 'three'])
            win.__ctx.items.push({ name: 'four' })
            await wait(win, 100)
            expect(texts(doc, '#list li')).toEqual(['one', 'two', 'three', 'four'])
        })
    }

    it('a streamed page adopts a finished component at once and the next one when its markup is complete', async () => {
        const iframe = document.createElement('iframe')
        iframe.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(iframe)
        frames.push(iframe)
        const doc = iframe.contentDocument
        const win = iframe.contentWindow
        doc.open()
        doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><script src="${SCRIPT_SRC}"></` + 'script>')
        const t0 = performance.now()
        while (!win.wildflower && performance.now() - t0 < 5000) await settle(20)
        doc.write(`<script>wildflower.component('note', { state: { text: '' } });
          wildflower.component('feed', { state: { items: [] } })</` + 'script></head><body>')
        doc.write('<div id="a" data-component="note" data-ssr="true"><p data-bind="text">First chunk</p></div>')
        doc.write('<div id="b" data-component="feed" data-ssr="true"><ul data-list="items"><template><li data-bind="t"></li></template><li data-bind="t">r1</li><li data-bind="t">r2</li>')
        await settle(200)
        const a = doc.getElementById('a')
        const b = doc.getElementById('b')
        const mid = { a: !!a.dataset.componentId, b: !!b.dataset.componentId }
        doc.write('<li data-bind="t">r3</li><li data-bind="t">r4</li></ul></div></body></html>')
        doc.close()
        await settle(400)
        expect(mid).toEqual({ a: true, b: false })
        const feed = win.wildflower.getComponentInstance(b.dataset.componentId)
        expect(feed.context.items.map(i => i.t)).toEqual(['r1', 'r2', 'r3', 'r4'])
        feed.context.items.push({ t: 'r5' })
        await settle(100)
        expect(texts(b, 'li')).toEqual(['r1', 'r2', 'r3', 'r4', 'r5'])
    })
})

describeIfLists('SSR: a second mount of the same element adopts what the page shows', () => {
    let wildflower, container
    let seq = 0
    beforeAll(async () => { await loadFramework(); wildflower = window.wildflower })
    beforeEach(() => {
        resetFramework()
        container = document.createElement('div')
        container.style.cssText = 'position:absolute;left:-9999px'
        document.body.appendChild(container)
    })
    afterEach(() => { container.remove() })

    const row = (n) => `<li><span class="n" data-bind="name">${n}</span><button class="pick" data-action="pick">x</button></li>`
    const markup = (name) => `<div data-component="${name}" data-ssr="true" data-seed='{"user":{"id":5}}'>
      <span class="t" data-bind="user.name">Ada</span>
      <button class="bump" data-action="bump">+</button>
      <ul data-list="items"><template>${row('')}</template>${row('A')}${row('B')}</ul></div>`
    const def = () => ({
        state: { user: { name: '', id: 0 }, items: [], picked: '', bumps: 0 },
        pick(e, el, d) { this.picked = d.item.name },
        bump() { this.bumps++ },
    })
    const check = async (name) => {
        const all = wildflower.getComponentsByType(name)
        expect(all.length).toBe(1)
        const inst = all[0]
        expect(plain(inst.state)).toEqual({ user: { name: 'Ada', id: 5 }, items: [{ name: 'A' }, { name: 'B' }], picked: '', bumps: 0 })
        expect(container.querySelector('.t').textContent).toBe('Ada')
        expect(texts(container, '.n')).toEqual(['A', 'B'])
        // Actions on the adopted markup reach the new instance: a button, and
        // a row the server rendered.
        container.querySelector('.bump').click()
        container.querySelectorAll('.pick')[0].click()
        await settle(50)
        expect(inst.state.bumps).toBe(1)
        expect(inst.state.picked).toBe('A')
        container.querySelectorAll('.pick')[1].click()
        await settle(50)
        expect(inst.state.picked).toBe('B')
        // The list follows writes after the second mount, and its rows' actions reach it.
        inst.state.items.push({ name: 'C' })
        inst.state.items[0].name = 'A2'
        await settle(100)
        expect(texts(container, '.n')).toEqual(['A2', 'B', 'C'])
        inst.state.items.splice(1, 1)
        await settle(100)
        expect(texts(container, '.n')).toEqual(['A2', 'C'])
        container.querySelectorAll('.pick')[1].click()
        await settle(50)
        expect(inst.state.picked).toBe('C')
    }

    it('re-attached after its instance was destroyed', async () => {
        const name = 'ssr-remount-' + (++seq)
        container.innerHTML = `<div class="slot">${markup(name)}</div>`
        wildflower.component(name, def())
        await settle()
        const node = container.querySelector('[data-component]')
        node.remove()
        await settle(1500)
        expect(wildflower.getComponentsByType(name).length).toBe(0)
        container.querySelector('.slot').appendChild(node)
        await settle()
        await check(name)
    })

    it('registered again and scanned', async () => {
        const name = 'ssr-remount-' + (++seq)
        container.innerHTML = markup(name)
        wildflower.component(name, def())
        await settle()
        wildflower.unregister(name)
        await settle(100)
        wildflower.component(name, def())
        wildflower.scan(container)
        await settle()
        await check(name)
    })

    it('destroyed and brought back by the next scan', async () => {
        const name = 'ssr-remount-' + (++seq)
        container.innerHTML = markup(name)
        wildflower.component(name, def())
        wildflower.scan(container)
        await settle()
        wildflower.destroyComponent(wildflower.getComponentsByType(name)[0].id)
        await settle()
        wildflower.scan(container)
        await settle()
        await check(name)
    })
})
