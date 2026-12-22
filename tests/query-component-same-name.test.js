/**
 * A $name reference reads a component before a store or data-query of the
 * same name. Development builds say so (WF-524) when both exist, once per
 * name; a page without the clash draws no warning.
 *
 * Each page is a literal document in an iframe, loading the lane's bundle
 * from a script tag the way a user does; any page error or dev-build WF-
 * warning fails the page.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { getFrameworkScripts, hasFeature, getDistMode } from './helpers/load-framework.js'

const SCRIPT_SRC = getFrameworkScripts()[0]
const IS_DEV = /-(dev|raw)$/.test(getDistMode()) || getDistMode() === 'source'
const TIMEOUT = 10000

const CAPTURE = `<script>
window.__canary = { warns: [], errors: [] };
(function () {
    var w = console.warn.bind(console), e = console.error.bind(console);
    console.warn = function () { var a = Array.prototype.slice.call(arguments); window.__canary.warns.push(a.map(String).join(' ')); w.apply(console, a); };
    console.error = function () { var a = Array.prototype.slice.call(arguments); window.__canary.errors.push(a.map(String).join(' ')); e.apply(console, a); };
    window.addEventListener('error', function (ev) { window.__canary.errors.push('error: ' + ev.message); });
})();
</script>`

const frames = []

async function mount(body, script) {
    const iframe = document.createElement('iframe')
    iframe.style.cssText = 'position:absolute;left:-9999px;top:0;width:600px;height:400px'
    document.body.appendChild(iframe)
    frames.push(iframe)
    await new Promise(resolve => {
        iframe.addEventListener('load', resolve, { once: true })
        iframe.srcdoc = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">${CAPTURE}<script src="${SCRIPT_SRC}"></script></head>` +
            `<body>${body}<script>${script}</script></body></html>`
    })
    return { win: iframe.contentWindow, doc: iframe.contentDocument }
}

async function waitFor(cond, timeout = 4000) {
    const start = performance.now()
    for (;;) {
        let ok = false
        try { ok = !!cond() } catch { ok = false }
        if (ok) return true
        if (performance.now() - start > timeout) return false
        await new Promise(r => setTimeout(r, 20))
    }
}

afterEach(() => {
    for (const f of frames) f.remove()
    frames.length = 0
})

const ROWS = "() => Promise.resolve([{ id: 1, name: 'a' }, { id: 2, name: 'b' }])"

// After the development build's settled-page check (1.5 s after mount), which
// looks each $name up once on its own.
const LATE = 1800

const shadowWarns = (win) => win.__canary.warns.filter(w => w.includes('WF-524') && w.includes('is not read'))

describe.skipIf(!hasFeature('query'))('a component named as its data-query', () => {
    it('component "orders-page" around data-query="orders": the rows render, no warning', async () => {
        const { win, doc } = await mount(
            `<div data-component="orders-page"><ul id="q" data-query="orders"><template><li data-bind="name"></li></template></ul></div>`,
            `wildflower.query('orders', { from: ${ROWS}, key: 'id', refresh: ['once'] }); wildflower.component('orders-page', {})`)
        expect(await waitFor(() => doc.querySelectorAll('#q li').length === 2), 'the rows render').toBe(true)
        expect([...doc.querySelectorAll('#q li')].map(li => li.textContent)).toEqual(['a', 'b'])
        expect(win.__canary.errors).toEqual([])
        if (IS_DEV) expect(win.__canary.warns.filter(w => /WF-\d+/.test(w))).toEqual([])
    }, TIMEOUT)

    it.skipIf(!IS_DEV)('component "orders" around data-query="orders": development builds warn once, naming both', async () => {
        const { win } = await mount(
            `<div data-component="orders"><ul id="q" data-query="orders"><template><li data-bind="name"></li></template></ul>
                <span data-bind="$orders.count"></span></div>`,
            `wildflower.query('orders', { from: ${ROWS}, key: 'id', refresh: ['once'] }); wildflower.component('orders', {})`)
        expect(await waitFor(() => shadowWarns(win).length > 0), 'WF-524').toBe(true)
        await new Promise(r => setTimeout(r, 200))
        const warns = shadowWarns(win)
        expect(warns.length, 'once per name').toBe(1)
        expect(warns[0]).toContain('"orders"')
        expect(win.__canary.errors).toEqual([])
    }, TIMEOUT)

    it.skipIf(!IS_DEV)('component "orders" mounted first, data-query="orders" declared by a later script: development builds warn once', async () => {
        const { win, doc } = await mount(
            `<div data-component="orders"><ul id="q" data-query="orders"><template><li data-bind="name"></li></template></ul>
                <span data-bind="$orders.count"></span></div>`,
            `wildflower.component('orders', {});
             setTimeout(function () { wildflower.query('orders', { from: ${ROWS}, key: 'id', refresh: ['once'] }) }, ${LATE})`)
        expect(await waitFor(() => doc.querySelector('[data-component="orders"][data-component-id]')), 'the component mounts').toBeTruthy()
        expect(shadowWarns(win), 'nothing to warn about before the query exists').toEqual([])
        expect(await waitFor(() => shadowWarns(win).length > 0, 4000), 'WF-524').toBe(true)
        await new Promise(r => setTimeout(r, 200))
        expect(shadowWarns(win).length, 'once per name').toBe(1)
        expect(win.__canary.errors).toEqual([])
    }, TIMEOUT)
})

describe('a component named as a store', () => {
    it.skipIf(!IS_DEV)('$cart.count inside data-component="cart" warns, inside "cart-page" reads the store', async () => {
        const clash = await mount(
            `<div data-component="cart"><span id="out" data-bind="$cart.count"></span></div>`,
            `wildflower.store('cart', { state: { count: 7 } }); wildflower.component('cart', {})`)
        expect(await waitFor(() => shadowWarns(clash.win).length === 1), 'WF-524').toBe(true)
        const plain = await mount(
            `<div data-component="cart-page"><span id="out" data-bind="$cart.count"></span></div>`,
            `wildflower.store('cart', { state: { count: 7 } }); wildflower.component('cart-page', {})`)
        expect(await waitFor(() => plain.doc.querySelector('#out').textContent === '7'), 'the store is read').toBe(true)
        expect(shadowWarns(plain.win)).toEqual([])
    }, TIMEOUT)

    it.skipIf(!IS_DEV)('store "cart" registered after component "cart" reads $cart.count: development builds warn once', async () => {
        const { win } = await mount(
            `<div data-component="cart"><span id="out" data-bind="$cart.count"></span></div>`,
            `wildflower.component('cart', {});
             setTimeout(function () { wildflower.store('cart', { state: { count: 7 } }) }, ${LATE})`)
        expect(await waitFor(() => shadowWarns(win).length > 0), 'WF-524').toBe(true)
        await new Promise(r => setTimeout(r, 200))
        expect(shadowWarns(win).length, 'once per name').toBe(1)
    }, TIMEOUT)

    it('a store registered later beside a same-named component that never reads $name draws no warning', async () => {
        const { win, doc } = await mount(
            `<div data-component="cart"><span id="out" data-bind="label"></span></div>`,
            `wildflower.component('cart', { state: { label: 'mine' } });
             setTimeout(function () { wildflower.store('cart', { state: { count: 7 } }) }, ${LATE})`)
        expect(await waitFor(() => doc.querySelector('#out').textContent === 'mine'), 'the component renders').toBe(true)
        expect(await waitFor(() => !!win.wildflower.getStore('cart')), 'the store registers').toBe(true)
        await new Promise(r => setTimeout(r, 300))
        expect(!!win.wildflower.getStore('cart'), 'the store registered').toBe(true)
        expect(win.__canary.errors).toEqual([])
        if (IS_DEV) expect(win.__canary.warns.filter(w => /WF-\d+/.test(w))).toEqual([])
    }, TIMEOUT)

    it('$user-card.label reading another component, with no store of that name, draws no warning', async () => {
        const { win, doc } = await mount(
            `<div data-component="user-card"><span data-bind="label"></span></div>
             <div data-component="page"><span id="out" data-bind="$user-card.label"></span></div>`,
            `wildflower.component('user-card', { state: { label: 'Ada' } }); wildflower.component('page', {})`)
        expect(await waitFor(() => doc.querySelector('#out').textContent === 'Ada'), 'another component is read').toBe(true)
        expect(win.__canary.errors).toEqual([])
        if (IS_DEV) expect(win.__canary.warns.filter(w => /WF-\d+/.test(w))).toEqual([])
    }, TIMEOUT)
})
