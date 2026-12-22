/**
 * Prefix mode for named attributes: data-wf-prefix="action".
 *
 * The listed base names are read only in their data-wf- form, so another
 * library on the page (Stimulus writes data-action) keeps its attribute.
 * Every other attribute still works in both forms. Each page is a literal
 * document in an iframe, loading the lane's bundle from a script tag the
 * way a user does; any page error or dev-build WF- warning fails the page.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { getFrameworkScripts, hasFeature, getDistMode, loadFramework } from './helpers/load-framework.js'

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

const page = (prefix, body, script = '') =>
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">${CAPTURE}` +
    `<script src="${SCRIPT_SRC}"${prefix === null ? '' : ` data-wf-prefix="${prefix}"`}></script></head>` +
    `<body>${body}<script>${script}</script></body></html>`

const frames = []

async function mount(html) {
    const iframe = document.createElement('iframe')
    iframe.style.cssText = 'position:absolute;left:-9999px;top:0;width:600px;height:400px'
    document.body.appendChild(iframe)
    frames.push(iframe)
    await new Promise(resolve => {
        iframe.addEventListener('load', resolve, { once: true })
        iframe.srcdoc = html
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

const settle = (ms = 120) => new Promise(r => setTimeout(r, ms))

function expectClean(win, label) {
    const { warns, errors } = win.__canary
    expect(errors, `${label}: page errors`).toEqual([])
    if (IS_DEV) {
        expect(warns.filter(w => /WF-\d+/.test(w)), `${label}: framework warnings`).toEqual([])
    }
}

afterEach(() => {
    for (const f of frames) f.remove()
    frames.length = 0
})

describe('data-wf-prefix with named attributes', () => {
    it('the script tag value lists the names; useWfPrefixOnly stays false', async () => {
        const { win } = await mount(page('action', ''))
        expect(win.wildflower.options.wfPrefixNames).toEqual(['action'])
        expect(win.wildflower.options.useWfPrefixOnly).toBe(false)
    }, TIMEOUT)

    it('names may be separated by commas or spaces', async () => {
        const { win } = await mount(page(' action, bind  model ', ''))
        expect(win.wildflower.options.wfPrefixNames).toEqual(['action', 'bind', 'model'])
    }, TIMEOUT)

    it('"true" still means every attribute, and "false" or no value means none', async () => {
        const all = await mount(page('true', ''))
        expect(all.win.wildflower.options.useWfPrefixOnly).toBe(true)
        expect(all.win.wildflower.options.wfPrefixNames).toBe(null)
        for (const value of ['false', '']) {
            const none = await mount(page(value, ''))
            expect(none.win.wildflower.options.useWfPrefixOnly, `"${value}"`).toBe(false)
            expect(none.win.wildflower.options.wfPrefixNames, `"${value}"`).toBe(null)
        }
    }, TIMEOUT)

    it('a listed name is read only as data-wf-; the plain form is left to the other library', async () => {
        const { win, doc } = await mount(page('action',
            `<div data-component="menu">
                <span id="out" data-bind="clicks"></span>
                <button id="theirs" data-action="open">theirs</button>
                <button id="stimulus" data-action="click->menu#open">stimulus</button>
                <button id="ours" data-wf-action="add">ours</button>
            </div>`,
            `wildflower.component('menu', { state: { clicks: 0 }, add() { this.clicks++ }, open() { this.clicks += 100 } })`))
        expect(await waitFor(() => doc.querySelector('#out').textContent === '0'), 'plain data-component and data-bind work').toBe(true)
        doc.querySelector('#theirs').click()
        doc.querySelector('#stimulus').click()
        await settle()
        expect(doc.querySelector('#out').textContent, 'the plain data-action is not ours').toBe('0')
        doc.querySelector('#ours').click()
        expect(await waitFor(() => doc.querySelector('#out').textContent === '1'), 'data-wf-action fires').toBe(true)
        expectClean(win, 'named action')
    }, TIMEOUT)

    it('every attribute not listed works in its plain form', async () => {
        const { win, doc } = await mount(page('action',
            `<div data-component="form">
                <input id="name" data-model="name">
                <span id="echo" data-bind="name"></span>
                <span id="cls" data-bind-class="name ? 'filled' : ''"></span>
                <span id="shown" data-show="name">shown</span>
            </div>`,
            `wildflower.component('form', { state: { name: '' } })`))
        expect(await waitFor(() => doc.querySelector('#shown').style.display === 'none'), 'data-show hides').toBe(true)
        const input = doc.querySelector('#name')
        input.value = 'Ada'
        input.dispatchEvent(new win.Event('input', { bubbles: true }))
        expect(await waitFor(() => doc.querySelector('#echo').textContent === 'Ada'), 'data-model and data-bind').toBe(true)
        expect(doc.querySelector('#cls').classList.contains('filled'), 'data-bind-class').toBe(true)
        expect(doc.querySelector('#shown').style.display, 'data-show').not.toBe('none')
        expectClean(win, 'named, others plain')
    }, TIMEOUT)

    it('each name stands alone: listing bind leaves data-bind-class in both forms', async () => {
        const { win, doc } = await mount(page('bind',
            `<div data-component="alone">
                <span id="plain" data-bind="label">untouched</span>
                <span id="ours" data-wf-bind="label"></span>
                <span id="cls" data-bind-class="on ? 'hot' : ''"></span>
            </div>`,
            `wildflower.component('alone', { state: { label: 'hi', on: true } })`))
        expect(await waitFor(() => doc.querySelector('#ours').textContent === 'hi'), 'data-wf-bind').toBe(true)
        expect(doc.querySelector('#plain').textContent, 'plain data-bind is left alone').toBe('untouched')
        expect(doc.querySelector('#cls').classList.contains('hot'), 'plain data-bind-class still works').toBe(true)
        expectClean(win, 'names stand alone')
    }, TIMEOUT)

    it('model listed: a plain data-model is left alone, data-wf-model binds', async () => {
        const { win, doc } = await mount(page('action model',
            `<div data-component="m">
                <input id="theirs" data-model="name">
                <input id="ours" data-wf-model="name">
                <span id="echo" data-bind="name"></span>
            </div>`,
            `wildflower.component('m', { state: { name: 'x' } })`))
        expect(await waitFor(() => doc.querySelector('#echo').textContent === 'x'), 'mounted').toBe(true)
        const type = (sel, v) => { const el = doc.querySelector(sel); el.value = v; el.dispatchEvent(new win.Event('input', { bubbles: true })) }
        type('#theirs', 'theirs')
        await settle()
        expect(doc.querySelector('#echo').textContent, 'the plain data-model is not ours').toBe('x')
        type('#ours', 'ours')
        expect(await waitFor(() => doc.querySelector('#echo').textContent === 'ours'), 'data-wf-model binds').toBe(true)
        expectClean(win, 'model listed')
    }, TIMEOUT)

    it('prop listed: it covers every data-prop-* attribute', async () => {
        const { win, doc } = await mount(page('prop',
            `<div data-component="host">
                <div id="theirs" data-component="kid" data-prop-label="heading"><em class="kl" data-bind="props.label"></em></div>
                <div id="ours" data-component="kid" data-wf-prop-label="heading"><em class="kl" data-bind="props.label"></em></div>
            </div>`,
            `wildflower.component('kid', { props: { label: { type: 'string', default: 'none' } } });
             wildflower.component('host', { state: { heading: 'Hello' } })`))
        expect(await waitFor(() => doc.querySelector('#ours .kl').textContent === 'Hello'), 'data-wf-prop-label').toBe(true)
        expect(doc.querySelector('#theirs .kl').textContent, 'plain data-prop-label is left alone').toBe('none')
        expectClean(win, 'prop listed')
    }, TIMEOUT)

    it.skipIf(!hasFeature('query'))('list and key listed: a plain data-query list renders, and the framework writes data-wf-list and data-wf-key', async () => {
        const { win, doc } = await mount(page('list key',
            `<div data-component="orders-page">
                <ul id="q" data-query="orders"><template><li data-bind="name"></li></template></ul>
            </div>`,
            `wildflower.query('orders', { from: () => Promise.resolve([{ id: 1, name: 'a' }, { id: 2, name: 'b' }]), key: 'id', refresh: ['once'] });
             wildflower.component('orders-page', {})`))
        const ul = doc.querySelector('#q')
        expect(await waitFor(() => doc.querySelectorAll('#q li').length === 2), 'the rows render').toBe(true)
        expect(ul.getAttribute('data-wf-list')).toBe('$orders.rows')
        expect(ul.getAttribute('data-wf-key')).toBe('id')
        expect(ul.hasAttribute('data-list'), 'no plain data-list for another library to read').toBe(false)
        expect(ul.hasAttribute('data-key')).toBe(false)
        expectClean(win, 'list key listed')
    }, TIMEOUT)

    it.skipIf(!IS_DEV)('development builds warn about a name written with data- or capitals', async () => {
        const { win } = await mount(page('data-action Model', ''))
        const all = win.__canary.warns.join('\n')
        const warns = win.__canary.warns.filter(w => w.includes('WF-002') && w.includes('matches no attribute'))
        expect(warns.length, all).toBe(2)
        expect(warns[0]).toContain('"data-action"')
        expect(warns[1]).toContain('"Model"')
        expect(all, 'each names the spelling to write').toContain('"action"')
        expect(all).toContain('"model"')
    }, TIMEOUT)

    it.skipIf(!hasFeature('lists'))('in list rows: plain data-list and data-bind work, the plain data-action stays on the row and does not fire', async () => {
        const { win, doc } = await mount(page('action',
            `<div data-component="rows">
                <span id="out" data-bind="picked"></span>
                <ul id="list" data-list="items"><template>
                    <li><span class="name" data-bind="name"></span>
                        <button class="theirs" data-action="toggle">theirs</button>
                        <button class="ours" data-wf-action="pick">ours</button></li>
                </template></ul>
            </div>`,
            `wildflower.component('rows', { state: { picked: 'none', items: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }] },
                pick(e, el, details) { this.picked = details.item.name }, toggle() { this.picked = 'wrong' } })`))
        expect(await waitFor(() => doc.querySelectorAll('#list .name').length === 2), 'plain data-list renders').toBe(true)
        expect([...doc.querySelectorAll('#list .name')].map(n => n.textContent)).toEqual(['a', 'b'])
        const theirs = doc.querySelectorAll('#list .theirs')
        expect([...theirs].map(b => b.getAttribute('data-action')), 'the other library keeps its attribute').toEqual(['toggle', 'toggle'])
        theirs[0].click()
        await settle()
        expect(doc.querySelector('#out').textContent).toBe('none')
        doc.querySelectorAll('#list .ours')[1].click()
        expect(await waitFor(() => doc.querySelector('#out').textContent === 'b'), 'data-wf-action in a row').toBe(true)
        expectClean(win, 'named in rows')
    }, TIMEOUT)

    it('a plain data-action outside every component, in a new body and in inserted markup, draws no warning', async () => {
        const { win, doc } = await mount(page('action',
            `<div data-component="host"><span data-bind="n"></span></div>`,
            `wildflower.component('host', { state: { n: 1 } })`))
        await settle()
        // A new <body> element, as Turbo Drive and Livewire's wire:navigate put in.
        const body = doc.createElement('body')
        body.innerHTML = '<div data-component="host"><span data-bind="n"></span></div>' +
            '<button data-action="live#action">live</button><div id="later"></div>'
        doc.body.replaceWith(body)
        await settle(300)
        doc.querySelector('#later').innerHTML = '<button data-action="live#action">live</button>'
        await settle(300)
        expectClean(win, 'late plain data-action')
    }, TIMEOUT)
})

describe('setWfPrefixMode and config() with names', () => {
    it('setWfPrefixMode takes the names as the script tag does, as a string or an array', async () => {
        await loadFramework()
        const wf = window.wildflower
        try {
            wf.setWfPrefixMode('action')
            expect([wf.options.useWfPrefixOnly, wf.options.wfPrefixNames]).toEqual([false, ['action']])
            wf.setWfPrefixMode(' action, model ')
            expect(wf.options.wfPrefixNames).toEqual(['action', 'model'])
            wf.setWfPrefixMode('true')
            expect([wf.options.useWfPrefixOnly, wf.options.wfPrefixNames]).toEqual([true, null])
            wf.setWfPrefixMode('false')
            expect([wf.options.useWfPrefixOnly, wf.options.wfPrefixNames]).toEqual([false, null])
            wf.setWfPrefixMode([])
            expect(wf.options.wfPrefixNames, 'an empty list is no list').toBe(null)
            const names = ['action']
            wf.setWfPrefixMode(names)
            names.push('bind')
            expect(wf.options.wfPrefixNames, 'the caller\'s array is copied').toEqual(['action'])
        } finally {
            wf.setWfPrefixMode(false)
        }
    })

    it('config({ wfPrefixNames }) takes a string or an array, and anything else leaves no names without throwing', async () => {
        await loadFramework()
        const wf = window.wildflower
        try {
            wf.config({ wfPrefixNames: 'bind-class' })
            expect(wf.options.wfPrefixNames, 'a name, not a string matched by substring').toEqual(['bind-class'])
            wf.config({ wfPrefixNames: ['action'] })
            expect(wf.options.wfPrefixNames).toEqual(['action'])
            wf.config({ wfPrefixNames: new Set(['action']) })
            expect(wf.options.wfPrefixNames).toBe(null)
            wf.options.wfPrefixNames = new Set(['action'])
            const el = document.createElement('div')
            el.setAttribute('data-bind', 'x')
            document.body.appendChild(el)
            expect(() => wf.scan(), 'a direct write of a non-array does not throw').not.toThrow()
            el.remove()
        } finally {
            wf.setWfPrefixMode(false)
        }
    })

    it('a list set at run time applies to components processed after it', async () => {
        await loadFramework()
        const wf = window.wildflower
        const box = document.createElement('div')
        try {
            wf.setWfPrefixMode(['action'])
            wf.component('prefix-runtime', { state: { n: 0, m: 0 }, add() { this.n++ }, plain() { this.m++ } })
            box.innerHTML = `<div data-component="prefix-runtime">
                <span id="rt-n" data-bind="n"></span><span id="rt-m" data-bind="m"></span>
                <button id="rt-ours" data-wf-action="add"></button><button id="rt-theirs" data-action="plain"></button></div>`
            document.body.appendChild(box)
            wf.scan()
            await new Promise(r => setTimeout(r, 100))
            box.querySelector('#rt-theirs').click()
            box.querySelector('#rt-ours').click()
            await new Promise(r => setTimeout(r, 100))
            expect(box.querySelector('#rt-n').textContent).toBe('1')
            expect(box.querySelector('#rt-m').textContent, 'the plain data-action is not ours').toBe('0')
        } finally {
            wf.setWfPrefixMode(false)
            box.remove()
        }
    })

    it('sets the names, and true or false clears them', async () => {
        await loadFramework()
        const wf = window.wildflower
        try {
            wf.setWfPrefixMode(['action'])
            expect(wf.options.wfPrefixNames).toEqual(['action'])
            expect(wf.options.useWfPrefixOnly).toBe(false)
            wf.setWfPrefixMode(true)
            expect(wf.options.wfPrefixNames).toBe(null)
            expect(wf.options.useWfPrefixOnly).toBe(true)
            wf.setWfPrefixMode(['action'])
            wf.setWfPrefixMode(false)
            expect(wf.options.wfPrefixNames).toBe(null)
            expect(wf.options.useWfPrefixOnly).toBe(false)
        } finally {
            wf.setWfPrefixMode(false)
        }
    })
})
