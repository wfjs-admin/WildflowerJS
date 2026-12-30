/**
 * A form in a slot (data-use-template with data-with) edits the object that
 * data-with names now, and nothing else.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js';

const settle = (ms = 40) => new Promise((done) => setTimeout(done, ms));
let wildflower;
let host;
let n = 0;

describe('a form in a slot edits the object data-with names', () => {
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

    const people = () => [{ name: 'Ann', age: 30, on: false, address: { city: 'Oslo' } }, { name: 'Bob', age: 40, on: true, address: { city: 'Bergen' } }];
    const mount = async (form, { state = {}, use = '<div data-use-template="form" data-with="selected"></div>', ...def } = {}) => {
        const name = `slot-current-${++n}`;
        let component;
        host.innerHTML = `<div data-component="${name}"><template data-item-template="form"><div>${form}</div></template>${use}</div>`;
        wildflower.component(name, {
            ...def,
            state: { name: 'Page title', people: people(), selected: null, ...state },
            init() { component = this; if (!state.selected && !def.computed) this.selected = this.people[0]; }
        });
        wildflower.scan();
        await settle(60);
        return component;
    };
    const type = async (selector, value) => {
        const input = host.querySelector(selector);
        if (input.type === 'checkbox') input.checked = value;
        else input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await settle();
    };

    it('writes to the record picked now, and leaves the one before it', async () => {
        const c = await mount('<input class="name" data-model="name"><input class="city" data-model="address.city"><input class="on" type="checkbox" data-model="on">');
        c.selected = c.people[1];
        await settle();
        await type('.name', 'Bobby');
        await type('.city', 'Tromso');
        await type('.on', false);
        expect(c.people.map((p) => [p.name, p.address.city, p.on])).toEqual([['Ann', 'Oslo', false], ['Bobby', 'Tromso', false]]);
        c.selected = c.people[0];
        await settle();
        await type('.name', 'Anna');
        expect(c.people.map((p) => p.name)).toEqual(['Anna', 'Bobby']);
    });

    it('shows the record picked now in the controls', async () => {
        const c = await mount('<input class="name" data-model="name"><input class="on" type="checkbox" data-model="on">');
        const shown = () => [host.querySelector('.name').value, host.querySelector('.on').checked];
        expect(shown()).toEqual(['Ann', false]);
        c.selected = c.people[1];
        await settle();
        expect(shown()).toEqual(['Bob', true]);
        c.selected = { name: 'New', on: false };
        await settle();
        expect(shown()).toEqual(['New', false]);
    });

    it('writes to an object that replaces the first', async () => {
        const c = await mount('<input class="name" data-model="name">');
        c.selected = { name: 'New' };
        await settle();
        await type('.name', 'Newer');
        expect(c.selected.name).toBe('Newer');
        expect(c.people[0].name).toBe('Ann');
    });

    it('writes no field of the component', async () => {
        const c = await mount('<input class="name" data-model="name"><input class="age" data-model="age">');
        await type('.name', 'Anna');
        await type('.age', '31');
        expect(c.name).toBe('Page title');
        expect(Object.keys(c.state)).not.toContain('age');
        expect(c.people[0].name).toBe('Anna');
    });

    it('tells an action about the record picked now', async () => {
        const saved = [];
        const c = await mount('<button data-action="save">Save</button>', {
            save(event, element, details) { saved.push([details.item.name, details.path, details.slotContext]); }
        });
        host.querySelector('button').click();
        c.selected = c.people[1];
        await settle();
        host.querySelector('button').click();
        expect(saved).toEqual([['Ann', 'selected', true], ['Bob', 'selected', true]]);
    });

    it('submits the record picked now, with its inputs written', async () => {
        const saved = [];
        const c = await mount('<form data-action="save"><input class="name" data-model="name"></form>', {
            save(event, element, details) { event.preventDefault(); saved.push(details.item.name); }
        });
        c.selected = c.people[1];
        await settle();
        host.querySelector('.name').value = 'Filled in';
        host.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await settle();
        expect(saved).toEqual(['Filled in']);
        expect(c.people.map((p) => p.name)).toEqual(['Ann', 'Filled in']);
        expect(c.name).toBe('Page title');
    });

    it('follows data-with through a computed', async () => {
        const c = await mount('<input class="name" data-model="name">', {
            state: { index: 0 }, computed: { current() { return this.people[this.index]; } },
            use: '<div data-use-template="form" data-with="current"></div>'
        });
        c.index = 1;
        await settle();
        await type('.name', 'Bobby');
        expect(c.people.map((p) => p.name)).toEqual(['Ann', 'Bobby']);
    });

    it('reads a control as it does outside a slot: lazy, trim, number, a select of many', async () => {
        const c = await mount(`<input class="lazy" data-model="name" data-model-lazy><input class="trim" data-model="nick" data-model-trim>
            <input class="age" type="number" data-model="age"><select class="tags" multiple data-model="tags"><option value="a">a</option><option value="b">b</option></select>`);
        const lazy = host.querySelector('.lazy');
        lazy.value = 'Anna';
        lazy.dispatchEvent(new Event('input', { bubbles: true }));
        await settle();
        expect(c.people[0].name).toBe('Ann');
        lazy.dispatchEvent(new Event('change', { bubbles: true }));
        await settle();
        expect(c.people[0].name).toBe('Anna');
        await type('.trim', '  Annie  ');
        await type('.age', '31');
        expect([c.people[0].nick, c.people[0].age]).toEqual(['Annie', 31]);
        for (const option of host.querySelectorAll('option')) option.selected = true;
        host.querySelector('select').dispatchEvent(new Event('change', { bubbles: true }));
        await settle();
        expect([...c.people[0].tags]).toEqual(['a', 'b']);
    });

    it('takes a custom element\'s value', async () => {
        if (!customElements.get('slot-current-field')) {
            customElements.define('slot-current-field', class extends HTMLElement { value = ''; });
        }
        const c = await mount('<slot-current-field class="field" data-model="name"></slot-current-field>');
        c.selected = c.people[1];
        await settle();
        const field = host.querySelector('.field');
        field.value = 'Bobby';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        await settle();
        expect(c.people.map((p) => p.name)).toEqual(['Ann', 'Bobby']);
        expect(c.name).toBe('Page title');
    });

    it('keeps two slots of one template apart', async () => {
        const c = await mount('<input data-model="name">', {
            state: { other: { name: 'Other' } },
            use: '<section class="a"><div data-use-template="form" data-with="selected"></div></section><section class="b"><div data-use-template="form" data-with="other"></div></section>'
        });
        await type('.b input', 'Changed');
        expect([c.people[0].name, c.other.name]).toEqual(['Ann', 'Changed']);
        await type('.a input', 'Anna');
        expect([c.people[0].name, c.other.name]).toEqual(['Anna', 'Changed']);
    });

    it('leaves a component inside the slot its own fields', async () => {
        const child = `slot-child-${++n}`;
        let kid;
        wildflower.component(child, { state: { name: 'Kid' }, init() { kid = this; } });
        const c = await mount(`<u data-component="${child}"><input class="kid" data-model="name"></u>`);
        await type('.kid', 'Kiddo');
        expect([kid.name, c.people[0].name, c.name]).toEqual(['Kiddo', 'Ann', 'Page title']);
    });

    it.skipIf(!hasFeature('lists'))('works in a component that sits in a list row', async () => {
        const child = `slot-row-child-${++n}`;
        const outer = `slot-row-${++n}`;
        const kids = [];
        let c;
        wildflower.component(child, {
            state: { selected: { name: 'S' } }, init() { kids.push(this); }
        });
        host.innerHTML = `<div data-component="${outer}"><template data-item-template="form"><div><input data-model="name"></div></template>
            <ul data-list="items" data-key="id"><template><li><div data-component="${child}"><div data-use-template="form" data-with="selected"></div></div></li></template></ul></div>`;
        wildflower.component(outer, { state: { items: [{ id: 1, name: 'row 1' }, { id: 2, name: 'row 2' }] }, init() { c = this; } });
        wildflower.scan();
        await settle(80);
        await type('li:nth-child(2) input', 'typed');
        expect(kids.map((kid) => kid.selected.name).sort()).toEqual(['S', 'typed']);
        expect(c.items.map((item) => item.name)).toEqual(['row 1', 'row 2']);
    });
});
