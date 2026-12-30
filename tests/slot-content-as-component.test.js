/**
 * What a data-with template holds works as it does elsewhere in the component:
 * it is on the page right after the write that picks its object; its controls
 * write the object wherever the content is moved; actions take arguments, event
 * types and modifiers; a list, a section, a pool and a component inside work;
 * and a slot in a data-render section comes back with it.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js';

const settle = (ms = 60) => new Promise((done) => setTimeout(done, ms));
const itLists = it.skipIf(!hasFeature('lists'));
let wildflower;
let host;
let n = 0;

describe('the content of a data-with template', () => {
    beforeAll(async () => {
        await loadFramework();
        wildflower = window.wildflower;
    });
    beforeEach(() => {
        resetFramework();
        host = document.createElement('div');
        document.body.appendChild(host);
    });
    afterEach(() => {
        host.remove();
        document.querySelectorAll('.moved').forEach((el) => el.remove());
    });

    const q = (sel) => document.querySelector(sel);
    const all = (sel) => [...document.querySelectorAll(sel)].map((el) => el.textContent.trim()).join(' ');
    const type = async (sel, value) => {
        q(sel).value = value;
        q(sel).dispatchEvent(new Event('input', { bubbles: true }));
        await settle();
    };
    const click = async (sel) => { q(sel).click(); await settle(); };
    const people = () => [{ id: 1, name: 'Ann', tags: ['x', 'z'], open: false, kids: [{ id: 1, t: 'a' }] }, { id: 2, name: 'Bob', tags: ['y'], open: true, kids: [{ id: 2, t: 'b' }, { id: 3, t: 'c' }] }];

    /** A component whose slot shows `card` for this.sel. */
    const mount = async (card, { state = {}, kid, around = (slot) => slot, init, ...def } = {}) => {
        const name = `slot-as-${++n}`;
        let component;
        if (kid) wildflower.component(`${name}-kid`, kid);
        host.innerHTML = `<div data-component="${name}">
            <template data-item-template="card">${card.replaceAll('KID', `${name}-kid`)}</template>
            ${around('<template data-use-template="card" data-with="sel"></template>')}</div>`;
        wildflower.component(name, {
            ...def,
            state: { sel: null, people: people(), ...state },
            init() { component = this; if (init) init.call(this); }
        });
        wildflower.scan();
        await settle(90);
        return component;
    };

    describe('is there right after the write', () => {
        it('for a handler that picks an object and focuses its field', async () => {
            const c = await mount('<div class="card"><input class="name" data-model="name"></div>');
            c.sel = c.people[0];
            q('.name').focus();
            expect(document.activeElement).toBe(q('.name'));
            expect(q('.name').value).toBe('Ann');
        });

        it('and for the next object, whose text can be selected', async () => {
            const c = await mount('<div class="card"><input class="name" data-model="name"></div>', { init() { this.sel = this.people[0]; } });
            c.sel = c.people[1];
            q('.name').focus();
            q('.name').select();
            await settle();
            expect([q('.name').value, q('.name').selectionStart, q('.name').selectionEnd]).toEqual(['Bob', 0, 3]);
            c.sel = null;
            expect(q('.card')).toBe(null);
        });

        it('with one onUpdate for a pick and a change of a field', async () => {
            let updates = 0;
            const c = await mount('<div class="card"><input class="name" data-model="name"></div>', { onUpdate() { updates++; } });
            await settle();
            updates = 0;
            c.sel = c.people[0];
            c.sel.name = 'Zoe';
            await settle();
            expect([updates, q('.name').value]).toEqual([1, 'Zoe']);
        });
    });

    describe('writes the object', () => {
        it('when a library has moved it to the body', async () => {
            const c = await mount('<div class="card moved"><input class="name" data-model="name"><button class="save" data-action="save"></button></div>', {
                state: { saved: '' }, save() { this.saved = this.sel.name; }
            });
            c.sel = c.people[0];
            document.body.appendChild(q('.card'));
            await type('.name', 'Anna');
            await click('.save');
            expect([c.people[0].name, c.saved]).toEqual(['Anna', 'Anna']);
            c.sel = null;
            await settle();
            expect(q('.card')).toBe(null);
        });

        it.skipIf(!hasFeature('portals'))('in a portal, picked by init() or later', async () => {
            for (const early of [true, false]) {
                const target = `slot-target-${++n}`;
                const box = document.createElement('div');
                box.id = target;
                box.className = 'moved';
                document.body.appendChild(box);
                const hits = [];
                const c = await mount(`<div class="card"><div data-portal="#${target}"><input class="name" data-model="name"><button class="go" data-action="go"></button></div></div>`, {
                    state: { name: 'own' }, go(e, el, details) { hits.push(details.item.name); }, init() { if (early) this.sel = this.people[0]; }
                });
                if (!early) { c.sel = c.people[0]; await settle(); }
                expect(box.querySelector('.name')?.value).toBe('Ann');
                await type(`#${target} .name`, 'Anna');
                await click(`#${target} .go`);
                expect([c.people[0].name, c.name, hits]).toEqual(['Anna', 'own', ['Anna']]);
                resetFramework();
                box.remove();
                host.innerHTML = '';
            }
        });

        describe('unless only the component has the name', () => {
            const BOX = '<div class="card"><b data-bind="name"></b><input class="draft" data-model="draft"><button class="add" data-action="add"></button></div>';
            const ADD = { state: { draft: '' }, add() { this.sel.tags.push(this.draft); this.draft = ''; } };

            for (const early of [true, false]) {
                it(`as a comment box does, for an object picked ${early ? 'by init()' : 'later'}`, async () => {
                    const c = await mount(BOX, { ...ADD, init() { if (early) this.sel = this.people[0]; } });
                    if (!early) { c.sel = c.people[0]; await settle(); }
                    await type('.draft', 'hello');
                    expect(c.draft).toBe('hello');
                    expect('draft' in c.people[0]).toBe(false);
                    await click('.add');
                    expect([...c.people[0].tags]).toEqual(['x', 'z', 'hello']);
                    expect(q('.draft').value).toBe('');
                    await type('.draft', 'for Bob');
                    c.sel = c.people[1];
                    await settle();
                    expect(q('.draft').value).toBe('for Bob');
                    await click('.add');
                    expect([...c.people[1].tags]).toEqual(['y', 'for Bob']);
                    expect('draft' in c.people[1]).toBe(false);
                });
            }

            it('and shows what the component gives it', async () => {
                const c = await mount(BOX, { state: { draft: 'start' }, init() { this.sel = this.people[0]; } });
                expect(q('.draft').value).toBe('start');
                c.draft = 'next';
                await settle();
                expect(q('.draft').value).toBe('next');
            });

            it('for a checkbox, a select, and a field of a component object', async () => {
                const c = await mount('<div class="card"><input type="checkbox" class="k" data-model="notify"><select class="s" data-model="how"><option>mail</option><option>text</option></select><input class="t" data-model="form.title"></div>', {
                    state: { notify: true, how: 'text', form: { title: 'T' } }, init() { this.sel = this.people[0]; }
                });
                expect([q('.k').checked, q('.s').value, q('.t').value]).toEqual([true, 'text', 'T']);
                await click('.k');
                q('.s').value = 'mail';
                q('.s').dispatchEvent(new Event('change', { bubbles: true }));
                await type('.t', 'T2');
                expect([c.notify, c.how, c.form.title]).toEqual([false, 'mail', 'T2']);
                expect(Object.keys(c.people[0]).sort()).toEqual(['id', 'kids', 'name', 'open', 'tags']);
                c.form.title = 'T3';
                await settle();
                expect(q('.t').value).toBe('T3');
            });

            it('with the object first when both have it, an empty field included', async () => {
                const c = await mount('<div class="card"><input class="name" data-model="name"><input class="note" data-model="note"></div>', {
                    state: { name: 'own', note: 'own' }, init() { this.people[0].note = undefined; this.sel = this.people[0]; }
                });
                expect([q('.name').value, q('.note').value]).toEqual(['Ann', '']);
                await type('.name', 'Anna');
                await type('.note', 'n');
                expect([c.people[0].name, c.people[0].note, c.name, c.note]).toEqual(['Anna', 'n', 'own', 'own']);
            });

            it('and with the object when neither has it, or a computed does', async () => {
                const c = await mount('<div class="card"><input class="note" data-model="note"><input class="total" data-model="total"></div>', {
                    computed: { total() { return this.people.length; } }, init() { this.sel = this.people[0]; }
                });
                await type('.note', 'n');
                await type('.total', '9');
                expect([c.people[0].note, c.people[0].total, c.note, c.total]).toEqual(['n', '9', undefined, 2]);
            });

            itLists('and with the object for a field named as its own, $item.note', async () => {
                const c = await mount('<div class="card"><input class="note" data-model="$item.note"></div>', {
                    state: { note: 'own' }, init() { this.sel = this.people[0]; }
                });
                expect(q('.note').value).toBe('');
                await type('.note', 'n');
                expect([c.people[0].note, c.note]).toEqual(['n', 'own']);
            });

            it('until the object gains it', async () => {
                const c = await mount(BOX, { ...ADD, init() { this.sel = this.people[0]; } });
                await type('.draft', 'mine');
                c.people[0].draft = 'its own';
                await settle();
                expect(q('.draft').value).toBe('its own');
                await type('.draft', 'changed');
                expect([c.people[0].draft, c.draft]).toEqual(['changed', 'mine']);
            });
        });

        itLists('for a control that names it as $item.name, as one in a list row may', async () => {
            const c = await mount('<div class="card"><input class="name" data-model="$item.name"></div>');
            c.sel = c.people[0];
            await settle();
            expect(q('.name').value).toBe('Ann');
            await type('.name', 'Anna');
            expect(c.people[0].name).toBe('Anna');
        });

        it('and a multiple select shows what is chosen from the start', async () => {
            const c = await mount('<form class="card" data-action="save"><select class="tags" multiple data-model="tags"><option>x</option><option>y</option><option>z</option></select></form>', {
                save() {}
            });
            c.sel = c.people[0];
            await settle();
            expect([...q('.tags').selectedOptions].map((o) => o.value)).toEqual(['x', 'z']);
            q('.card').requestSubmit();
            await settle();
            expect([...c.people[0].tags]).toEqual(['x', 'z']);
        });
    });

    describe('has actions', () => {
        const hits = [];
        const HIT = { hit(e, el, details, ...args) { hits.push([details.item.name, details.path, ...args].join(' ')); } };
        beforeEach(() => { hits.length = 0; });

        it('with arguments, an event type, and several at once', async () => {
            const c = await mount(`<div class="card"><button class="a" data-action="hit('done', 2)"></button><input class="k" data-action="keydown:hit click:hit('c')" data-event-key="enter"><select class="s" data-action="hit"><option>1</option></select></div>`, HIT);
            c.sel = c.people[0];
            await settle();
            await click('.a');
            q('.k').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
            await click('.k');
            q('.s').dispatchEvent(new Event('change', { bubbles: true }));
            await click('.s');
            expect(hits).toEqual(['Ann sel done 2', 'Ann sel', 'Ann sel c', 'Ann sel']);
        });

        it('with modifiers', async () => {
            const c = await mount('<div class="card"><a class="a" href="#slot-went" data-action="hit" data-event-prevent>x</a><button class="o" data-action="hit" data-event-once></button></div>', HIT);
            c.sel = c.people[0];
            await settle();
            await click('.a');
            await click('.o');
            await click('.o');
            expect(hits.length).toBe(2);
            expect(location.hash).not.toBe('#slot-went');
        });

        it('that follow the object, and end with the content', async () => {
            const c = await mount('<div class="card"><button class="a" data-action="hit"></button></div>', HIT);
            const before = wildflower.eventHandlers.size;
            c.sel = c.people[0];
            await settle();
            const button = q('.a');
            c.sel = c.people[1];
            await settle();
            await click('.a');
            expect(hits).toEqual(['Bob sel']);
            c.sel = null;
            await settle();
            button.click();
            expect(hits.length).toBe(1);
            expect(wildflower.eventHandlers.size).toBe(before);
        });
    });

    describe('holds', () => {
        for (const early of [true, false]) {
            const when = early ? 'picked by init()' : 'picked later';
            const pick = async (card, def) => {
                const c = await mount(card, { ...def, init() { if (early) this.sel = this.people[0]; } });
                if (!early) { c.sel = c.people[0]; await settle(); }
                return c;
            };

            itLists(`a list of the object's, ${when}`, async () => {
                const c = await pick('<div class="card"><ul data-list="kids" data-key="id"><template><li data-bind="t"></li></template></ul></div>');
                expect(all('.card li')).toBe('a');
                c.sel.kids.push({ id: 9, t: 'n' });
                await settle();
                expect(all('.card li')).toBe('a n');
                c.sel = c.people[1];
                await settle();
                expect(all('.card li')).toBe('b c');
                c.sel = null;
                await settle();
                c.sel = c.people[0];
                await settle();
                expect(all('.card li')).toBe('a n');
            });

            itLists(`a list of the component's, and one inside it, ${when}`, async () => {
                const c = await pick('<div class="card"><ul data-list="people" data-key="id"><template><li><b data-bind="name"></b><i data-list="kids" data-key="id"><template><u data-bind="t"></u></template></i></li></template></ul></div>');
                expect([all('.card b'), all('.card u')]).toEqual(['Ann Bob', 'a b c']);
                c.people.push({ id: 3, name: 'Cy', kids: [] });
                await settle();
                expect(all('.card b')).toBe('Ann Bob Cy');
            });

            itLists(`sections that follow the object, ${when}`, async () => {
                const c = await pick('<div class="card"><p class="on" data-render="open"><b data-bind="name"></b><input class="in" data-model="name"><button class="a" data-action="toggle"></button></p><p class="off" data-render="!open">closed</p></div>', {
                    toggle() { this.sel.open = !this.sel.open; }
                });
                const shown = () => [!!q('.on'), !!q('.off')];
                expect(shown()).toEqual([false, true]);
                c.sel.open = true;
                await settle();
                expect([shown(), all('.on b'), q('.in').value]).toEqual([[true, false], 'Ann', 'Ann']);
                await type('.in', 'Anna');
                expect([c.people[0].name, all('.on b')]).toEqual(['Anna', 'Anna']);
                await click('.a');
                expect(shown()).toEqual([false, true]);
                c.sel = c.people[1];
                await settle();
                expect([shown(), all('.on b')]).toEqual([[true, false], 'Bob']);
            });

            it(`a component with bindings and an action of its own, ${when}`, async () => {
                const c = await pick('<div class="card"><div data-component="KID"><b data-bind="count"></b><button class="a" data-action="add"></button></div></div>', {
                    kid: { state: { count: 1 }, add() { this.count++; } }
                });
                expect(all('.card b')).toBe('1');
                await click('.a');
                expect(all('.card b')).toBe('2');
                const kids = () => [...wildflower.componentInstances.values()].filter((i) => i.name.endsWith('-kid')).length;
                expect(kids()).toBe(1);
                c.sel = null;
                await settle();
                expect(kids()).toBe(0);
            });
        }

        for (const [condition, off, on] of [
            ["name !== 'x'", (c) => { c.sel.name = 'x'; }, (c) => { c.sel.name = 'Ann'; }],
            ['id > 0 && level > 1', (c) => { c.level = 1; }, (c) => { c.level = 2; }],
            ['kids.length > 0', (c) => { c.sel.kids = []; }, (c) => { c.sel.kids = [{ id: 9, t: 'n' }]; }],
            ['!(level === 1)', (c) => { c.level = 1; }, (c) => { c.level = 2; }],
            ["$item.name !== 'x'", (c) => { c.sel.name = 'x'; }, (c) => { c.sel.name = 'Ann'; }],
            ['computed:high', (c) => { c.level = 1; }, (c) => { c.level = 2; }]
        ]) {
            itLists(`a section whose condition is ${condition}`, async () => {
                const c = await mount(`<div class="card"><input class="tag" data-model="note"><p data-render="${condition}"><b data-bind="name"></b></p></div>`, {
                    state: { level: 2 }, computed: { high() { return this.level > 1; } }
                });
                c.sel = c.people[0];
                await settle();
                expect(all('.card b')).toBe('Ann');
                await type('.tag', 'typed');
                expect(all('.card b')).toBe('Ann');
                c.sel = c.people[1];
                await settle();
                expect(all('.card b')).toBe('Bob');
                off(c);
                await settle();
                expect(q('.card p')).toBe(null);
                on(c);
                await settle();
                expect(document.querySelectorAll('.card p').length).toBe(1);
            });
        }

        itLists('a section on its own root', async () => {
            const c = await mount('<div class="card" data-render="open"><b data-bind="name"></b></div>');
            c.sel = c.people[0];
            await settle();
            expect(q('.card')).toBe(null);
            c.sel.open = true;
            await settle();
            expect(all('.card b')).toBe('Ann');
            c.sel.name = 'Anna';
            await settle();
            expect(all('.card b')).toBe('Anna');
            c.sel.open = false;
            await settle();
            expect(q('.card')).toBe(null);
            c.sel = null;
            c.sel = c.people[1];
            await settle();
            expect(all('.card b')).toBe('Bob');
        });

        it.skipIf(!hasFeature('pools') || !hasFeature('lists'))('a pool', async () => {
            const c = await mount('<div class="card"><div data-pool="dots"><template><i data-bind="t"></i></template></div></div>', {
                state: { sel: { id: 1, name: 'Ann' } }, pools: { dots: {} }
            });
            c.pools.dots.add({ id: 1, t: 'dot' });
            await settle();
            expect(all('.card i')).toBe('dot');
        });
    });

    describe('in a data-render section', () => {
        const IN = { around: (slot) => `<section data-render="shown">${slot}</section>` };
        for (const shown of [true, false]) {
            it(`that starts ${shown ? 'open' : 'closed'} follows and writes after it comes back`, async () => {
                const c = await mount('<div class="card"><input class="name" data-model="name"></div>', { ...IN, state: { shown } });
                c.sel = c.people[0];
                for (let i = 0; i < 4; i++) { c.shown = !c.shown; await settle(); }
                c.shown = true;
                await settle();
                expect(document.querySelectorAll('.card').length).toBe(1);
                c.sel.name = 'Anna';
                await settle();
                expect(q('.name').value).toBe('Anna');
                c.sel = c.people[1];
                await settle();
                await type('.name', 'Bo');
                expect(c.people[1].name).toBe('Bo');
            });
        }

        it('leaves nothing behind when it closes', async () => {
            const c = await mount('<div class="card"><input class="name" data-model="name"></div>', { ...IN, state: { shown: true } });
            c.sel = c.people[0];
            await settle();
            const effects = () => [...wildflower.componentInstances.values()].find((i) => i.element === host.firstChild)._effects?.size;
            const before = effects();
            for (let i = 0; i < 10; i++) { c.shown = !c.shown; await settle(20); }
            await settle();
            expect(effects()).toBe(before);
        });
    });

    describe('for an object a computed finds', () => {
        const COMPUTED = { around: (slot) => slot.replace('data-with="sel"', 'data-with="current"') };
        const CARD = '<div class="card"><input class="name" data-model="name"></div>';

        it('looks for it once when rows are added', async () => {
            let runs = 0;
            const c = await mount(CARD, {
                ...COMPUTED,
                state: { id: 200, people: Array.from({ length: 200 }, (_, i) => ({ id: i + 1, name: `P${i + 1}` })) },
                computed: { current() { runs++; return this.people.find((p) => p.id === this.id); } }
            });
            expect(q('.name').value).toBe('P200');
            runs = 0;
            c.people.push({ id: 201, name: 'P201' });
            c.people.unshift({ id: 0, name: 'P0' });
            await settle();
            expect(runs).toBeLessThan(4);
            expect(q('.name').value).toBe('P200');
            c.id = 201;
            await settle();
            expect(q('.name').value).toBe('P201');
        });

        it('keeps its elements while a handler loads the list again', async () => {
            const c = await mount(CARD, {
                ...COMPUTED,
                state: { id: 1 },
                computed: { current() { return this.people.find((p) => p.id === this.id); } }
            });
            const input = q('.name');
            input.focus();
            c.people = [];
            c.people = [{ id: 1, name: 'Anna' }];
            await settle();
            expect(q('.name')).toBe(input);
            expect(document.activeElement).toBe(input);
            expect(input.value).toBe('Anna');
        });
    });

    it('follows an object given as a prop', async () => {
        const name = `slot-prop-${++n}`;
        let parent;
        wildflower.component(`${name}-kid`, { props: { user: { type: Object } } });
        wildflower.component(name, { state: { user: { name: 'Ann' } }, init() { parent = this; } });
        host.innerHTML = `<div data-component="${name}"><div data-component="${name}-kid" data-prop-user="user">
            <template data-item-template="card"><div class="card"><input class="name" data-model="name"></div></template>
            <template data-use-template="card" data-with="props.user"></template></div></div>`;
        wildflower.scan();
        await settle(90);
        expect(q('.name').value).toBe('Ann');
        parent.user = { name: 'Bob' };
        await settle();
        expect(q('.name').value).toBe('Bob');
        parent.user = null;
        await settle();
        expect(q('.card')).toBe(null);
    });
});
