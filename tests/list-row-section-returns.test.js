/**
 * A section of a list row that data-render opens is like one that was there
 * from the start: its nested list follows the item, a component in it runs,
 * the conditions inside it follow, and a class named by a string is replaced
 * and not added to. The same for the content of a row whose own data-render
 * brings it back.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js';

const settle = (ms = 50) => new Promise((done) => setTimeout(done, ms));
let wildflower;
let host;
let n = 0;

describe.skipIf(!hasFeature('lists'))('a row section that data-render opens', () => {
    beforeAll(async () => {
        await loadFramework();
        wildflower = window.wildflower;
    });
    beforeEach(() => {
        resetFramework();
        host = document.createElement('div');
        document.body.appendChild(host);
    });
    afterEach(() => host.remove());

    // [name, the row's markup around the content]
    const PLACES = [
        ['a section inside the row', (inner) => `<li><b data-bind="name"></b><section data-render="open">${inner}</section></li>`],
        ['the row itself', (inner) => `<li data-render="open"><b data-bind="name"></b>${inner}</li>`]
    ];
    const mount = async (li, { list = 'items', items, kid, state = {}, ...def } = {}) => {
        const name = `row-section-${++n}`;
        let component;
        if (kid) wildflower.component(`${name}-kid`, kid);
        host.innerHTML = `<div data-component="${name}"><ul data-list="${list}" data-key="id"><template>${li.replaceAll('KID', `${name}-kid`)}</template></ul></div>`;
        wildflower.component(name, {
            ...def,
            state: { items: items || [1, 2].map((id) => ({ id, name: `n${id}`, open: false, n: 5, level: 'low', big: false, comments: [] })), ...state },
            init() { component = this; }
        });
        wildflower.scan();
        await settle(70);
        return component;
    };
    const all = (selector) => [...host.querySelectorAll(selector)].map((el) => el.textContent.trim()).join(' ');

    for (const [place, li] of PLACES) {
        describe(place, () => {
            it('shows comments loaded after it opens, and those of a refetched list', async () => {
                const c = await mount(li('<p data-list="comments" data-key="id"><template><i data-bind="t"></i></template></p>'));
                const row = c.items[0];
                row.open = true;
                await settle();
                row.comments = [{ id: 1, t: 'one' }];
                await settle();
                expect(all('i')).toBe('one');
                row.comments.push({ id: 2, t: 'two' });
                await settle();
                expect(all('i')).toBe('one two');
                c.items = c.items.map((item) => ({ ...item, comments: item.id === 1 ? [{ id: 3, t: 'three' }] : [] }));
                await settle();
                expect(all('i')).toBe('three');
                c.items[0].open = false;
                await settle();
                c.items[0].comments = [{ id: 4, t: 'four' }];
                c.items[0].open = true;
                await settle();
                expect(all('i')).toBe('four');
            });

            it('opens with comments given in the same turn', async () => {
                const c = await mount(li('<p data-list="comments" data-key="id"><template><i data-bind="t"></i></template></p>'));
                Object.assign(c.items[0], { open: true, comments: [{ id: 1, t: 'one' }] });
                await settle();
                expect(all('i')).toBe('one');
                c.items[0].comments = [{ id: 1, t: 'uno' }, { id: 2, t: 'dos' }];
                await settle();
                expect(all('i')).toBe('uno dos');
            });

            it('starts a component each time, and ends it', async () => {
                const calls = [];
                const c = await mount(li('<div data-component="KID" data-prop-item="."><u data-bind="count"></u><s data-bind="props.item.name"></s><button data-action="add"></button></div>'), {
                    kid: { props: { item: { type: Object } }, state: { count: 1 }, init() { calls.push('init'); }, destroy() { calls.push('destroy'); }, add() { this.count++; } }
                });
                expect(calls).toEqual([]);
                c.items[0].open = true;
                await settle();
                host.querySelector('button').click();
                await settle();
                expect([all('u'), all('s')]).toEqual(['2', 'n1']);
                c.items[0].open = false;
                await settle();
                c.items[0].open = true;
                await settle();
                expect(all('u')).toBe('1');
                expect(calls).toEqual(['init', 'destroy', 'init']);
            });

            it('replaces a class named by a string', async () => {
                const c = await mount(li('<em class="badge" data-bind-class="\'badge-\' + level"></em>'));
                const cls = () => host.querySelector('em').className;
                c.items[0].open = true;
                await settle();
                expect(cls()).toBe('badge badge-low');
                c.items[0].level = 'mid';
                await settle();
                expect(cls()).toBe('badge badge-mid');
                c.items[0].open = false;
                await settle();
                c.items[0].level = 'high';
                c.items[0].open = true;
                await settle();
                expect(cls()).toBe('badge badge-high');
            });

            for (const [cond, on, off] of [['big', { big: true }, { big: false }], ['!big', { big: false }, { big: true }],
                ['n > 2', { n: 5 }, { n: 1 }], ['!$STORE.map[id]', { ui: false }, { ui: true }]]) {
                it(`a condition inside follows its item: ${cond}`, async () => {
                    const store = `sectionUi${n}`;
                    wildflower.store(store, { state: { map: {} } });
                    const c = await mount(li(`<q data-render="${cond.replace('STORE', store)}"><i data-bind="name"></i></q>`));
                    const write = ({ ui: flag, ...fields }) => {
                        if (flag !== undefined) wildflower.getStore(store).map[1] = flag;
                        Object.assign(c.items[0], fields);
                    };
                    c.items[0].open = true;
                    for (const [fields, shown] of [[on, 'n1'], [off, ''], [on, 'n1']]) {
                        write(fields);
                        await settle();
                        expect(all('q')).toBe(shown);
                    }
                    c.items[0].open = false;
                    await settle();
                    expect(all('q')).toBe('');
                    c.items[0].open = true;
                    await settle();
                    expect(all('q')).toBe('n1');
                    write(off);
                    await settle();
                    expect(all('q')).toBe('');
                    c.items[0].open = false;
                    await settle();
                    write(on);
                    c.items[0].open = true;
                    await settle();
                    expect(all('q')).toBe('n1');
                });
            }

            it('keeps one record for each condition, however often it opens', async () => {
                const c = await mount(li('<q data-render="n > 2"></q>'));
                const row = host.querySelector('li');
                for (let i = 0; i < 6; i++) { c.items[0].open = !c.items[0].open; await settle(20); }
                c.items[0].open = true;
                await settle();
                if (row && row._renderContexts) expect(row._renderContexts.length).toBe(2);
                expect(host.querySelectorAll('q').length).toBe(1);
            });

            it('runs an action in it once, with the row', async () => {
                const hits = [];
                const c = await mount(li('<button data-action="hit"></button>'), { hit(e, el, details) { hits.push(`${details.index} ${details.item.name}`); } });
                for (const open of [true, false, true]) { c.items[1].open = open; await settle(); }
                host.querySelector('button').click();
                await settle();
                expect(hits).toEqual(['1 n2']);
            });
        });
    }

    describe('_first, _last, _index and _length', () => {
        const MARKS = '<i data-render="_first">F</i><i data-render="_last">L</i><i data-render="!_last">m</i><s data-show="_first">f</s><s data-show="_last">l</s><s data-show="!_last">n</s><s data-show="_index">x</s><s data-show="_length">c</s>';
        const step = (id, open = false) => ({ id, name: `n${id}`, open, big: false });
        const steps = (open) => [1, 2, 3].map((id) => step(id, open));
        /** Per row, the marks on the page: capitals by data-render, the rest by data-show. */
        const marks = (row = 'li') => [...host.querySelectorAll(row)]
            .map((el) => [...el.querySelectorAll('i, s')].filter((m) => getComputedStyle(m).display !== 'none').map((m) => m.textContent).join(''));
        const FIRST = 'Fmfnc', MID = 'mnxc', LAST = 'Llxc', ONLY = 'FLflc';

        for (const [place, li] of PLACES) {
            it(`hold in ${place} when it opens, closes and opens again`, async () => {
                const c = await mount(li(MARKS), { items: steps(false) });
                for (let round = 0; round < 2; round++) {
                    for (const item of c.items) item.open = true;
                    await settle();
                    expect(marks()).toEqual([FIRST, MID, LAST]);
                    c.items[2].name = 'edited';
                    c.items[0].name = 'edited';
                    await settle();
                    expect(marks()).toEqual([FIRST, MID, LAST]);
                    for (const item of c.items) item.open = false;
                    await settle();
                    expect(marks().join('')).toBe('');
                }
            });

            it(`follow rows added, removed and reordered while ${place} is open`, async () => {
                const c = await mount(li(MARKS), { items: steps(false) });
                c.items[0].open = c.items[2].open = true;
                await settle();
                c.items.push(step(4, true));
                await settle();
                expect(marks('li').filter(Boolean)).toEqual([FIRST, MID, LAST]);
                c.items.reverse();
                await settle();
                expect(marks('li').filter(Boolean)).toEqual([FIRST, MID, LAST]);
                c.items = c.items.filter((item) => item.id === 3);
                await settle();
                expect(marks()).toEqual([ONLY]);
            });

            it(`hold in ${place} of a list a computed gives, and in a refetched one`, async () => {
                const c = await mount(li(MARKS), {
                    list: 'shown', items: steps(false), state: { hide: 3 },
                    computed: { shown() { return this.items.filter((item) => item.id !== this.hide); } }
                });
                c.items[1].open = true;
                await settle();
                expect(marks().filter(Boolean)).toEqual([LAST]);
                c.hide = 0;
                await settle();
                expect(marks().filter(Boolean)).toEqual([MID]);
                c.items[2].open = true;
                await settle();
                expect(marks().filter(Boolean)).toEqual([MID, LAST]);
                c.items = steps(true);
                await settle();
                expect(marks()).toEqual([FIRST, MID, LAST]);
            });
        }

        it('hold beside a section that opens and closes', async () => {
            const c = await mount(`<li><b data-bind="name"></b>${MARKS}<section data-render="open">open</section></li>`, { items: steps(false) });
            expect(marks()).toEqual([FIRST, MID, LAST]);
            for (const open of [true, false]) {
                for (const item of c.items) item.open = open;
                await settle();
                expect(marks()).toEqual([FIRST, MID, LAST]);
            }
        });

        it('hold in a section inside a section, and in a nested list', async () => {
            const c = await mount(`<li><section data-render="open"><section data-render="big">${MARKS}</section><ul data-list="kids" data-key="id"><template><p><u data-render="open">${MARKS}</u></p></template></ul></section></li>`, {
                items: steps(false).map((item) => ({ ...item, kids: [step(1), step(2)] }))
            });
            c.items[2].open = true;
            await settle();
            c.items[2].big = true;
            await settle();
            expect(marks().filter(Boolean)).toEqual([LAST]);
            c.items[2].big = false;
            c.items[2].kids[0].open = c.items[2].kids[1].open = true;
            await settle();
            expect(marks('p')).toEqual([FIRST, LAST]);
        });
    });

    it('fills a select from the component, in a row that is edited in place', async () => {
        const c = await mount('<li><b data-bind="name"></b><section data-render="open"><input data-model="name"><select data-list="statuses" data-key="id"><template><option data-bind="t"></option></template></select></section></li>', {
            state: { statuses: [{ id: 1, t: 'new' }, { id: 2, t: 'done' }] }
        });
        c.items[0].open = true;
        await settle();
        expect(all('option')).toBe('new done');
        c.items[0].name = 'typed';
        await settle();
        expect(all('option')).toBe('new done');
        c.statuses.push({ id: 3, t: 'late' });
        await settle();
        expect(all('option')).toBe('new done late');
        c.items[1].open = true;
        await settle();
        c.items = [c.items[1], c.items[0]];
        await settle();
        expect(all('option')).toBe('new done late new done late');
        c.items[0].open = false;
        await settle();
        c.items[0].open = true;
        await settle();
        expect(all('option')).toBe('new done late new done late');
    });

    it('a section inside a section inside a row opens, with a list and a component', async () => {
        const c = await mount('<li><section data-render="open"><q data-render="big"><p data-list="comments" data-key="id"><template><i data-bind="t"></i></template></p><div data-component="KID"><u data-bind="v"></u></div></q></section></li>', { kid: { state: { v: 'kid' } } });
        c.items[0].open = true;
        await settle();
        c.items[0].big = true;
        await settle();
        c.items[0].comments = [{ id: 1, t: 'one' }];
        await settle();
        expect([all('i'), all('u')]).toEqual(['one', 'kid']);
    });
});
