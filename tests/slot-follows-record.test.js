/**
 * A template bound with data-with follows the object it shows, however that
 * object is written: by the name data-with uses, through the list the object
 * is an entry of, or by what is typed in the template itself.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js';

const settle = (ms = 40) => new Promise((done) => setTimeout(done, ms));
let wildflower;
let host;
let n = 0;

describe('a template bound with data-with follows its object', () => {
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

    const people = () => [
        { id: 1, name: 'Ann', admin: false, tags: ['x'], address: { city: 'Oslo' } },
        { id: 2, name: 'Bob', admin: true, tags: ['y'], address: { city: 'Bergen' } }
    ];
    const mount = async (card, { state = {}, use = '<div data-use-template="card" data-with="selected"></div>', init, ...def } = {}) => {
        const name = `slot-follows-${++n}`;
        let component;
        host.innerHTML = `<div data-component="${name}"><template data-item-template="card"><div class="card">${card}</div></template>${use}</div>`;
        wildflower.component(name, {
            ...def,
            state: { people: people(), selected: null, ...state },
            init() { component = this; if (init) init.call(this); else this.selected = this.people[1]; }
        });
        wildflower.scan();
        await settle(60);
        return component;
    };
    const text = (selector) => host.querySelector(selector)?.textContent;
    const type = async (selector, value) => {
        const input = host.querySelector(selector);
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await settle();
    };

    it('an input follows a write through the list, and one by its own name', async () => {
        const c = await mount('<input data-model="name">');
        const input = host.querySelector('input');
        c.people[1].name = 'Bobby';
        await settle();
        expect(input.value).toBe('Bobby');
        c.selected.name = 'Rob';
        await settle();
        expect(input.value).toBe('Rob');
    });

    it('leaves what is being typed as it is', async () => {
        const c = await mount('<input data-model="name" data-model-trim>');
        const input = host.querySelector('input');
        input.focus();
        await type('input', 'Bobby ');
        expect(c.people[1].name).toBe('Bobby');
        expect(input.value).toBe('Bobby ');
        expect(host.querySelector('input')).toBe(input);
    });

    it('stops with its component', async () => {
        const c = await mount('<input data-model="name">');
        const input = host.querySelector('input');
        const [, bob] = c.people;
        host.innerHTML = '';
        await settle(60);
        bob.name = 'Late';
        await settle();
        expect(input.value).toBe('Bob');
    });

    describe.skipIf(!hasFeature('lists'))('what it shows', () => {
        it('follows a write through the list, by its own name, and from its own input', async () => {
            const c = await mount('<input data-model="name"><b data-bind="name"></b>', {
                use: '<i data-bind="selected.name"></i><ul data-list="people" data-key="id"><template><li data-bind="name"></li></template></ul><div data-use-template="card" data-with="selected"></div>'
            });
            const shown = () => [text('i'), text('li:last-child'), text('b')];
            c.people[1].name = 'Bobby';
            await settle();
            expect(shown()).toEqual(['Bobby', 'Bobby', 'Bobby']);
            c.selected.name = 'Rob';
            await settle();
            expect(shown()).toEqual(['Rob', 'Rob', 'Rob']);
            await type('input', 'Typed');
            expect(shown()).toEqual(['Typed', 'Typed', 'Typed']);
        });

        it('follows a nested field, an array, a condition, a class, a style, and an attribute', async () => {
            const c = await mount(`<b data-bind="address.city"></b><i data-bind="tags.length"></i><u data-show="admin">admin</u>
                <s data-bind-class="{ on: admin }" data-bind-style="{ order: id }" data-bind-attr="{ title: name }"></s>`);
            const s = host.querySelector('s');
            const read = () => [text('b'), text('i'), host.querySelector('u').checkVisibility(), s.className, s.style.order, s.title];
            expect(read()).toEqual(['Bergen', '1', true, 'on', '2', 'Bob']);
            const bob = c.people[1];
            bob.address.city = 'Tromso';
            bob.tags.push('z');
            bob.admin = false;
            bob.id = 5;
            bob.name = 'Rob';
            await settle();
            expect(read()).toEqual(['Tromso', '2', false, '', '5', 'Rob']);
            bob.address = { city: 'Narvik' };
            await settle();
            expect(text('b')).toBe('Narvik');
        });

        it('follows the record picked now, and no longer the one before it', async () => {
            const c = await mount('<b data-bind="name"></b>');
            const card = host.querySelector('.card');
            c.selected = c.people[0];
            await settle();
            c.people[1].name = 'Bobby';
            await settle();
            expect(text('b')).toBe('Ann');
            c.people[0].name = 'Anna';
            await settle();
            expect(text('b')).toBe('Anna');
            expect(host.querySelector('.card')).toBe(card);
        });

        it('goes when there is no record, and comes back following the next', async () => {
            const c = await mount('<b data-bind="name"></b>');
            c.selected = null;
            await settle();
            expect(host.querySelector('.card')).toBe(null);
            c.selected = c.people[0];
            await settle();
            c.people[0].name = 'Anna';
            await settle();
            expect(text('b')).toBe('Anna');
        });

        it('follows a computed that finds the record', async () => {
            const c = await mount('<b data-bind="name"></b>', {
                state: { id: 1 }, init() {}, computed: { current() { return this.people.find((p) => p.id === this.id); } },
                use: '<div data-use-template="card" data-with="current"></div>'
            });
            expect(text('b')).toBe('Ann');
            c.people[0].name = 'Anna';
            await settle();
            expect(text('b')).toBe('Anna');
            c.id = 2;
            await settle();
            c.people[1].name = 'Bobby';
            await settle();
            expect(text('b')).toBe('Bobby');
        });

        it('runs onUpdate once for a change it shows', async () => {
            let updates = 0;
            const c = await mount('<b data-bind="name"></b>', { onUpdate() { updates++; } });
            await settle();
            updates = 0;
            c.people[1].name = 'Bobby';
            await settle();
            expect(updates).toBe(1);
        });
    });
});
