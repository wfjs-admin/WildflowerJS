/**
 * data-render on a list row's own element: <li data-render="!done">.
 *
 * A row whose condition is false is not on the page. The list keeps it, so it
 * follows its item while it is away, comes back in its place, and is moved,
 * replaced, and removed like any other row.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js';

const settle = (ms = 30) => new Promise((done) => setTimeout(done, ms));
let wildflower;
let host;
let n = 0;

describe.skipIf(!hasFeature('lists'))('data-render on a list row\'s own element', () => {
    beforeAll(async () => {
        await loadFramework();
        wildflower = window.wildflower;
    });
    beforeEach(() => {
        resetFramework();
        host = document.createElement('div');
        document.body.appendChild(host);
    });
    afterEach(() => { vi.restoreAllMocks(); host.remove(); });

    const item = (id, done = false) => ({ id, name: `n${id}`, done });
    const names = () => [...host.querySelectorAll('ul b')].map((el) => el.textContent).join(' ');
    const comments = () => [...host.querySelector('ul').childNodes].filter((node) => node.nodeType === 8).length;

    /** items: 3 rows, `hidden` naming the ids that start done. */
    const mount = async (row, { hidden = [], items = [1, 2, 3], state = {}, list = 'data-list="items" data-key="id"', attrs = '', ...def } = {}) => {
        const name = `row-root-render-${++n}`;
        let component;
        host.innerHTML = `<div data-component="${name}" ${attrs}><ul ${list}><template>${row}</template></ul></div>`;
        wildflower.component(name, {
            ...def,
            state: { items: items.map((id) => item(id, hidden.includes(id))), ...state },
            init() { component = this; }
        });
        wildflower.scan();
        await settle(60);
        return component;
    };
    const ROW = '<li data-render="!done"><b data-bind="name"></b></li>';

    describe('a row hidden from the start', () => {
        const CASES = [
            ['is shown', [2], (c) => { c.items[1].done = false; }, 'n1 n2 n3', 0],
            ['is removed', [2], (c) => { c.items.splice(1, 1); }, 'n1 n3', 0],
            ['is moved, then shown', [1], async (c) => { c.items.reverse(); await settle(); c.items[2].done = false; }, 'n3 n2 n1', 0],
            ['has a row pushed after it', [1], (c) => { c.items.push(item(4)); }, 'n2 n3 n4', 1],
            ['has a row inserted after it', [1], (c) => { c.items.splice(1, 0, item(4)); }, 'n4 n2 n3', 1],
            ['is renamed, then shown', [2], async (c) => { c.items[1].name = 'NEW'; await settle(); c.items[1].done = false; }, 'n1 NEW n3', 0],
            ['leaves with the whole list', [2], (c) => { c.items = [item(7), item(8)]; }, 'n7 n8', 0],
            ['leaves as the list is emptied, then filled', [2], async (c) => { c.items = []; await settle(); c.items = [item(7), item(8)]; }, 'n7 n8', 0],
            ['has its item replaced by a shown one', [2], (c) => { c.items[1] = { ...item(2), name: 'R' }; }, 'n1 R n3', 0],
            ['is swapped with another', [1], async (c) => { const [a, , z] = c.items; c.items[0] = z; c.items[2] = a; await settle(); c.items[2].done = false; }, 'n3 n2 n1', 0],
            ['is the only one', [1, 2, 3], (c) => { c.items[2].done = false; }, 'n3', 2]
        ];
        for (const [what, hidden, act, want, left] of CASES) {
            it(what, async () => {
                const c = await mount(ROW, { hidden });
                await act(c);
                await settle();
                expect(names()).toBe(want);
                expect(comments()).toBe(left);
            });
        }
    });

    it('is the same row after it was hidden and shown: edits, classes, clicks, typing, order, removal', async () => {
        const hits = [];
        const c = await mount(`<li data-render="!done" data-bind-class="{ on: sel === id }" data-action="mouseover:over">
            <b data-bind="name"></b><input data-model="name"><button data-action="hit">x</button></li>`, {
            state: { sel: 0 },
            hit(event, element, details) { hits.push(`hit ${details.item.id}`); },
            over(event, element, details) { hits.push(`over ${details.item.id}`); }
        });
        const row = () => [...host.querySelectorAll('li')][1];
        for (let round = 0; round < 3; round++) {
            c.items[1].done = true;
            await settle();
            expect(names()).not.toContain(c.items[1].name);
            c.items[1].done = false;
            await settle();
        }
        c.items[1].name = 'NEW';
        c.sel = 2;
        await settle();
        expect(names()).toBe('n1 NEW n3');
        expect(row().className).toBe('on');
        row().querySelector('button').click();
        row().dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        await settle();
        expect(hits).toEqual(['hit 2', 'over 2']);
        const input = row().querySelector('input');
        input.value = 'typed';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await settle();
        expect(c.items[1].name).toBe('typed');
        c.items.reverse();
        await settle();
        expect(names()).toBe('n3 typed n1');
        c.items.splice(1, 1);
        await settle();
        expect(names()).toBe('n3 n1');
    });

    it('comes back with the class that changed while it was hidden', async () => {
        const c = await mount('<li data-render="!done" data-bind-class="{ on: sel === id }"><b data-bind="name"></b></li>', { state: { sel: 0 } });
        c.items[1].done = true;
        await settle();
        c.sel = 2;
        await settle();
        c.items[1].done = false;
        await settle();
        expect([...host.querySelectorAll('li')].map((el) => el.className)).toEqual(['', 'on', '']);
    });

    it('shows its own text, attribute, style, and HTML bindings', async () => {
        const c = await mount('<li data-render="!done" data-bind="name" data-bind-attr="{ title: name }" data-bind-style="{ order: id }"></li>');
        c.items[1].done = true;
        await settle();
        c.items[1].name = 'NEW';
        await settle();
        c.items[1].done = false;
        await settle();
        const row = host.querySelectorAll('li')[1];
        expect([row.textContent, row.title, row.style.order]).toEqual(['NEW', 'NEW', '2']);
    });

    it('follows a condition on the component, with every row at once', async () => {
        const c = await mount('<li data-render="showAll || !done"><b data-bind="name"></b></li>', { hidden: [1, 3], state: { showAll: false } });
        expect(names()).toBe('n2');
        c.showAll = true;
        await settle();
        expect(names()).toBe('n1 n2 n3');
        c.showAll = false;
        await settle();
        expect(names()).toBe('n2');
        expect(comments()).toBe(2);
    });

    it('follows a computed of the row', async () => {
        const c = await mount('<li data-render="matches"><b data-bind="name"></b></li>', {
            state: { query: '' }, computed: { matches(it) { return it.name.includes(this.query); } }
        });
        c.query = '2';
        await settle();
        expect(names()).toBe('n2');
        c.items.unshift({ id: 9, name: 'n29', done: false });
        await settle();
        expect(names()).toBe('n29 n2');
        c.query = '';
        await settle();
        expect(names()).toBe('n29 n1 n2 n3');
    });

    it('counts the hidden rows in _index, _length, and _last', async () => {
        const c = await mount(`<li data-render="!done" data-bind-class="{ last: _last }"><b data-bind="_index + '/' + _length"></b></li>`, { hidden: [1] });
        const rows = () => [...host.querySelectorAll('li')].map((el) => el.textContent + (el.className ? '!' : '')).join(' ');
        expect(rows()).toBe('1/3 2/3!');
        c.items.push(item(4));
        await settle();
        expect(rows()).toBe('1/4 2/4 3/4!');
        c.items[0].done = false;
        await settle();
        expect(rows()).toBe('0/4 1/4 2/4 3/4!');
        c.items.shift();
        await settle();
        expect(rows()).toBe('0/3 1/3 2/3!');
    });

    it('follows a condition on the row\'s position', async () => {
        const c = await mount('<li data-render="_index < 2"><b data-bind="name"></b></li>');
        expect(names()).toBe('n1 n2');
        c.items[2].name = 'NEW';
        await settle();
        c.items.shift();
        await settle();
        expect(names()).toBe('n2 NEW');
        c.items.unshift(item(5));
        await settle();
        expect(names()).toBe('n5 n2');
    });

    for (const count of [12, 40]) {
        it(`takes ${count} rows at once, some hidden`, async () => {
            const ids = Array.from({ length: count }, (_, i) => i + 1);
            const c = await mount(ROW, { items: [], hidden: [] });
            c.items = ids.map((id) => item(id, id % 3 === 0));
            await settle();
            const shown = () => c.items.filter((it) => !it.done).map((it) => it.name).join(' ');
            expect(names()).toBe(shown());
            c.items.push(...ids.map((id) => item(id + 100, id % 2 === 0)));
            await settle();
            expect(names()).toBe(shown());
            c.items.forEach((it) => { it.done = !it.done; });
            await settle();
            expect(names()).toBe(shown());
            c.items = ids.map((id) => item(id + 500, id % 4 === 0));
            await settle();
            expect(names()).toBe(shown());
        });
    }

    it('works without a key', async () => {
        const c = await mount(ROW, { hidden: [2], list: 'data-list="items"' });
        c.items.splice(0, 1);
        await settle();
        expect(names()).toBe('n3');
        c.items[0].done = false;
        await settle();
        expect(names()).toBe('n2 n3');
    });

    it('works where the template is picked by a field of the item', async () => {
        const name = `row-root-render-${++n}`;
        let c;
        host.innerHTML = `<div data-component="${name}"><ul data-list="items" data-key="id" data-template-key="type">
            <template data-type="a"><li data-render="!done"><b data-bind="name"></b></li></template>
            <template data-type="b"><li><b data-bind="name"></b></li></template></ul></div>`;
        wildflower.component(name, {
            state: { items: [{ ...item(1, true), type: 'a' }, { ...item(2, true), type: 'b' }, { ...item(3), type: 'a' }] },
            init() { c = this; }
        });
        wildflower.scan();
        await settle(60);
        expect(names()).toBe('n2 n3');
        c.items.reverse();
        await settle();
        c.items[2].done = false;
        await settle();
        expect(names()).toBe('n3 n2 n1');
    });

    it('takes its nested list with it, and brings it back', async () => {
        const c = await mount('<li data-render="!done"><b data-bind="name"></b><ol data-list="parts" data-key="id"><template><i data-bind="name"></i></template></ol></li>', {
            state: { items: [1, 2].map((id) => ({ ...item(id), parts: [{ id: 1, name: `p${id}` }] })) }
        });
        const parts = () => [...host.querySelectorAll('i')].map((el) => el.textContent).join(' ');
        expect(parts()).toBe('p1 p2');
        c.items[0].done = true;
        await settle();
        c.items[0].parts.push({ id: 2, name: 'q1' });
        await settle();
        expect(parts()).toBe('p2');
        c.items[0].done = false;
        await settle();
        expect(parts()).toBe('p1 q1 p2');
        c.items[0].parts[0].name = 'P';
        c.items[0].parts.push({ id: 3, name: 'r1' });
        await settle();
        expect(parts()).toBe('P q1 r1 p2');
    });

    it('works in a list inside each row', async () => {
        const c = await mount('<li><ol data-list="parts" data-key="id"><template><b data-render="!done" data-bind="name"></b></template></ol></li>', {
            state: { items: [1, 2].map((id) => ({ id, parts: [item(id * 10), item(id * 10 + 1, true)] })) }
        });
        expect(names()).toBe('n10 n20');
        c.items[0].parts[1].done = false;
        await settle();
        expect(names()).toBe('n10 n11 n20');
        c.items[1].parts[0].done = true;
        c.items[1].parts.push(item(29));
        c.items.reverse();
        await settle();
        expect(names()).toBe('n29 n10 n11');
    });

    it('works with a data-render inside the row as well', async () => {
        const c = await mount('<li data-render="!done"><b data-bind="name"></b><i data-render="more" data-bind="name"></i></li>', { state: { more: false } });
        const inner = () => [...host.querySelectorAll('i')].map((el) => el.textContent).join(' ');
        c.items[1].done = true;
        await settle();
        c.more = true;
        await settle();
        expect(inner()).toBe('n1 n3');
        c.items[1].done = false;
        await settle();
        expect([names(), inner()]).toEqual(['n1 n2 n3', 'n1 n2 n3']);
        c.items[1].name = 'NEW';
        c.more = false;
        await settle();
        expect([names(), inner()]).toEqual(['n1 NEW n3', '']);
        c.more = true;
        await settle();
        expect(inner()).toBe('n1 NEW n3');
    });

    for (const [where, row] of [
        ['in the row', (child) => `<li data-render="!done"><b data-bind="name"></b><u data-component="${child}"><s data-bind="count"></s></u></li>`],
        ['that is the row', (child) => `<li data-render="!done" data-component="${child}"><b data-bind="count"></b></li>`]
    ]) {
        it(`ends and starts a component ${where}`, async () => {
            const child = `row-child-${++n}`;
            const log = [];
            wildflower.component(child, { state: { count: 7 }, init() { log.push('init'); }, destroy() { log.push('destroy'); } });
            const c = await mount(row(child), { items: [1, 2] });
            expect(log).toEqual(['init', 'init']);
            c.items[0].done = true;
            await settle(60);
            expect(log).toEqual(['init', 'init', 'destroy']);
            c.items[0].done = false;
            await settle(60);
            expect(log).toEqual(['init', 'init', 'destroy', 'init']);
            expect([...host.querySelectorAll('li')].every((el) => el.textContent.includes('7'))).toBe(true);
            c.items = [];
            await settle(60);
            expect(log.filter((entry) => entry === 'destroy')).toHaveLength(3);
        });
    }

    it.skipIf(!hasFeature('ssr'))('works on a list the server rendered', async () => {
        const name = `row-root-render-${++n}`;
        let c;
        host.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="items" data-key="id">
            <template>${ROW}</template>${[1, 2, 3].map((id) => ROW.replace('<li', `<li data-seed='{"id":${id},"done":false}'`).replace('></b>', `>n${id}</b>`)).join('')}</ul></div>`;
        wildflower.component(name, { state: { items: [] }, init() { c = this; } });
        wildflower.scan();
        await settle(100);
        expect(names()).toBe('n1 n2 n3');
        c.items[1].done = true;
        await settle();
        expect(names()).toBe('n1 n3');
        c.items[1].name = 'NEW';
        c.items[1].done = false;
        await settle();
        expect(names()).toBe('n1 NEW n3');
        c.items[0].done = true;
        c.items.reverse();
        await settle();
        c.items[2].done = false;
        await settle();
        expect(names()).toBe('n3 NEW n1');
    });

    it.skipIf(!hasFeature('transitions'))('leaves and enters with its transition, and can turn back halfway', async () => {
        const style = document.createElement('style');
        style.textContent = '.fade-enter-active,.fade-leave-active{transition:opacity 80ms linear}.fade-enter-from,.fade-leave-to{opacity:0}';
        host.after(style);
        const c = await mount('<li data-render="!done" data-transition="fade"><b data-bind="name"></b></li>');
        for (let round = 0; round < 2; round++) {
            c.items[1].done = true;
            await settle(250);
            expect(names()).toBe('n1 n3');
            c.items[1].done = false;
            await settle(250);
            expect(names()).toBe('n1 n2 n3');
        }
        c.items[1].done = true;
        await settle(35);
        c.items[1].done = false;
        await settle(250);
        expect(names()).toBe('n1 n2 n3');
        expect(host.querySelectorAll('li')[1].className).toBe('');
        c.items[1].done = true;
        await settle(35);
        c.items.splice(1, 1);
        await settle(250);
        expect(names()).toBe('n1 n3');
        expect(comments()).toBe(0);
        style.remove();
    });

    it('stops with its component while rows are hidden', async () => {
        const c = await mount(ROW, { hidden: [2] });
        const { items } = c;
        host.innerHTML = '';
        await settle(60);
        items[1].done = false;
        await settle();
        expect(host.innerHTML).toBe('');
    });

    for (const keyed of [true, false]) {
        it(`shows the visible items in order through any run of changes, ${keyed ? 'keyed' : 'without a key'}`, async () => {
            const errors = vi.spyOn(console, 'error');
            let seed = keyed ? 11 : 29;
            const pick = (max) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
            let next = 100;
            const fresh = () => item(++next, pick(3) === 0);
            const c = await mount('<li data-render="!done"><b data-bind="name"></b></li>', {
                hidden: [2], list: keyed ? 'data-list="items" data-key="id"' : 'data-list="items"'
            });
            const log = [];
            const OPS = {
                toggle: (list) => { if (list.length) { const it = list[pick(list.length)]; it.done = !it.done; } },
                rename: (list) => { if (list.length) list[pick(list.length)].name = `r${++next}`; },
                push: (list) => { list.push(fresh()); },
                insert: (list) => { list.splice(pick(list.length + 1), 0, fresh(), fresh()); },
                remove: (list) => { if (list.length) list.splice(pick(list.length), 1); },
                removeTwo: (list) => { if (list.length > 2) list.splice(pick(list.length - 1), 2); },
                reverse: (list) => { list.reverse(); },
                swap: (list) => { if (list.length > 1) { const i = pick(list.length - 1); const [a, b] = [list[i], list[i + 1]]; list[i] = b; list[i + 1] = a; } },
                rotate: (list) => { if (list.length > 2) list.push(list.shift()); },
                replaceOne: (list) => { if (list.length) { const i = pick(list.length); list[i] = { ...fresh(), id: list[i].id }; } },
                filter: () => { c.items = c.items.filter((it) => it.id % 3); },
                mix: () => { c.items = [fresh(), ...c.items.slice(1).reverse(), fresh()]; },
                replaceAll: () => { c.items = Array.from({ length: pick(14) }, fresh); }
            };
            const kinds = Object.keys(OPS);
            for (let step = 0; step < 300; step++) {
                const kind = kinds[pick(kinds.length)];
                log.push(kind);
                OPS[kind](c.items);
                // Some changes are made together.
                if (pick(3) === 0) continue;
                await settle(0);
                const want = c.items.filter((it) => !it.done).map((it) => it.name).join(' ');
                expect(names(), `step ${step}: ${log.slice(-4).join(', ')}`).toBe(want);
                expect(comments(), `step ${step}: ${log.slice(-4).join(', ')}`).toBe(c.items.filter((it) => it.done).length);
            }
            expect(errors).not.toHaveBeenCalled();
        });
    }
});
