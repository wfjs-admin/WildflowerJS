/**
 * A browser that restores form fields when the user comes back to a page
 * (Chromium does it after the load event, with no input event) can do so
 * after a server-rendered component has adopted the page. The component then
 * takes the restored values at pageshow, as an input would have given them.
 * The page here loads the framework in <head> and changes the fields in a
 * load handler, the point at which Chromium restores them.
 */
import { describe, it, expect } from 'vitest'
import { getFrameworkScripts, hasFeature } from './helpers/load-framework.js'

const describeIfSSR = hasFeature('ssr') ? describe : describe.skip

// holdLoad: keep the document open (so load and pageshow wait) until init()
// has run, as a page whose images are still loading does.
const loadPage = async (body, definition = "{ state: { q: '', agree: false, size: '', items: [] } }", holdLoad = false) => {
    const iframe = document.createElement('iframe')
    document.body.appendChild(iframe)
    const doc = iframe.contentDocument
    const scripts = getFrameworkScripts().map(src => `<script src="${src}"></` + 'script>').join('')
    doc.open()
    doc.write(`<!DOCTYPE html><html><head><meta charset="utf-8">${scripts}
        <script>
          window.seen = []
          addEventListener('load', () => seen.push('load'))
          addEventListener('pageshow', () => seen.push('pageshow'))
          wildflower.component('restore-probe', ${definition})
        </` + `script>
        </head><body>${body}</body></html>`)
    if (holdLoad) await new Promise(r => setTimeout(r, 200))
    doc.close()
    const win = iframe.contentWindow
    for (let i = 0; i < 60 && !(win.seen && win.seen.includes('pageshow')); i++) await new Promise(r => setTimeout(r, 50))
    await new Promise(r => setTimeout(r, 150))
    return { iframe, win, doc: iframe.contentDocument }
}

describeIfSSR('SSR: form fields the browser restores after adoption', () => {
    it('a text input, a checkbox, a radio group, and a row checkbox restored after load land in state', async () => {
        const { iframe, win, doc } = await loadPage(`
            <div data-component="restore-probe" data-ssr="true">
              <input id="q" data-model="q" value="server"><span id="qout" data-bind="q">server</span>
              <input id="cb" type="checkbox" data-model="agree"><span id="cbout" data-bind="agree">false</span>
              <input type="radio" name="size" value="s" data-model="size" checked>
              <input id="m" type="radio" name="size" value="m" data-model="size">
              <ul data-list="items">
                <template><li><input class="done" type="checkbox" data-model="done"><span data-bind="t"></span></li></template>
                <li data-seed='{"done":false}'><input class="done" type="checkbox" data-model="done"><span data-bind="t">a</span></li>
              </ul>
            </div>
            <script>addEventListener('load', () => {
                document.getElementById('q').value = 'typed'
                document.getElementById('cb').checked = true
                document.getElementById('m').checked = true
                document.querySelector('.done').checked = true
            })</` + `script>`)
        expect(win.seen).toEqual(['load', 'pageshow'])
        const inst = win.wildflower.getComponentsByType('restore-probe')[0]
        expect(inst.state.q).toBe('typed')
        expect(doc.getElementById('qout').textContent).toBe('typed')
        expect(inst.state.agree).toBe(true)
        expect(inst.state.size).toBe('m')
        expect(inst.state.items[0].done).toBe(true)
        iframe.remove()
    })

    it('every restored field in a server-rendered list lands, two in one row included', async () => {
        const { iframe, win, doc } = await loadPage(`
            <div data-component="restore-probe" data-ssr="true">
              <ul data-list="items">
                <template><li><input class="n" data-model="name"><input class="d" type="checkbox" data-model="done"></li></template>
                <li><input class="n" data-model="name" value="alpha"><input class="d" type="checkbox" data-model="done"></li>
                <li><input class="n" data-model="name" value="beta"><input class="d" type="checkbox" data-model="done"></li>
                <li><input class="n" data-model="name" value="gamma"><input class="d" type="checkbox" data-model="done"></li>
              </ul>
            </div>
            <script>addEventListener('load', () => {
                const n = document.querySelectorAll('.n'), d = document.querySelectorAll('.d')
                n[0].value = 'ALPHA'; d[0].checked = true
                n[2].value = 'GAMMA'
            })</` + `script>`)
        const inst = win.wildflower.getComponentsByType('restore-probe')[0]
        expect(inst.state.items.map(x => x.name)).toEqual(['ALPHA', 'beta', 'GAMMA'])
        expect(inst.state.items.map(x => x.done)).toEqual([true, false, false])
        expect([...doc.querySelectorAll('.n')].map(x => x.value)).toEqual(['ALPHA', 'beta', 'GAMMA'])
        iframe.remove()
    })

    it('values the app set, with nothing restored, keep their types', async () => {
        const { iframe, win } = await loadPage(`
            <div data-component="restore-probe" data-ssr="true">
              <select data-model="size"><option value="1">S</option><option value="2">M</option></select>
              <input data-model="n" value="">
              <input type="radio" name="r" value="1" data-model="r"><input type="radio" name="r" value="2" data-model="r">
            </div>`,
            "{ state: { size: 1, n: 0, r: 1 }, init() { this.size = 2; this.n = 7; this.r = 2 } }", true)
        const inst = win.wildflower.getComponentsByType('restore-probe')[0]
        expect([inst.state.size, inst.state.n, inst.state.r]).toEqual([2, 7, 2])
        iframe.remove()
    })

    it('a row select with no selected option is not taken as restored', async () => {
        const { iframe, win } = await loadPage(`
            <div data-component="restore-probe" data-ssr="true">
              <ul data-list="items">
                <template><li><select class="s" data-model="size"><option value="s">S</option><option value="m">M</option></select></li></template>
                <li><select class="s" data-model="size"><option value="s">S</option><option value="m">M</option></select></li>
                <li><select class="s" data-model="size"><option value="s">S</option><option value="m">M</option></select></li>
              </ul>
            </div>`,
            "{ state: { items: [] }, watch: { items() { window.fired = (window.fired || 0) + 1 } } }", true)
        expect(win.fired || 0).toBe(0)
        iframe.remove()
    })

    it('a multiple select the server left empty lands with its restored first option', async () => {
        const { iframe, win, doc } = await loadPage(`
            <div data-component="restore-probe" data-ssr="true">
              <select id="tags" multiple data-model="tags"><option value="a">A</option><option value="b">B</option><option value="c">C</option></select>
            </div>
            <script>addEventListener('load', () => {
                const o = document.getElementById('tags').options
                o[0].selected = true; o[2].selected = true
            })</` + `script>`,
            "{ state: { tags: [] } }")
        const inst = win.wildflower.getComponentsByType('restore-probe')[0]
        expect(Array.from(inst.state.tags)).toEqual(['a', 'c'])
        expect(Array.from(doc.getElementById('tags').selectedOptions, o => o.value)).toEqual(['a', 'c'])
        iframe.remove()
    })

    it('a page nothing restored keeps the server values', async () => {
        const { iframe, win } = await loadPage(`
            <div data-component="restore-probe" data-ssr="true">
              <input id="q" data-model="q" value="server"><input id="cb" type="checkbox" data-model="agree" checked>
            </div>`)
        const inst = win.wildflower.getComponentsByType('restore-probe')[0]
        expect(inst.state.q).toBe('server')
        expect(inst.state.agree).toBe(true)
        iframe.remove()
    })
})
