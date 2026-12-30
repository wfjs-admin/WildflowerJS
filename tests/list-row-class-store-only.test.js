/**
 * A store value that only a row's classes read, such as the selected id
 * ($ui.sel === id) or a map of picked rows ($ui.picked[id]).
 *
 * A change to one repaints the classes it can move and leaves the rows' text
 * alone. Every other way of reading the store still repaints what reads it.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js';

const waitForUpdate = (ms = 40) => new Promise((done) => setTimeout(done, ms));
let wildflower;
let testContainer;
let n = 0;

describe.skipIf(!hasFeature('lists'))('A store value read by row classes', () => {
    beforeAll(async () => {
        await loadFramework();
        wildflower = window.wildflower;
    });

    beforeEach(() => {
        resetFramework();
        testContainer = document.createElement('div');
        document.body.appendChild(testContainer);
    });

    afterEach(() => {
        testContainer.remove();
    });

    const rows = (count = 20) => Array.from({ length: count }, (_, i) => ({ id: i + 1, name: `row ${i + 1}`, big: false }));
    const lit = (cls = 'on') => [...testContainer.querySelectorAll(`.${cls}`)].map((el) => Number(el.closest('li').dataset.n));

    /** A list whose rows count how often their text is worked out. */
    const mount = async (row, { state = {}, store = { sel: null, picked: {} }, late = false, computed = {}, list = 'data-list="items" data-key="id"' } = {}) => {
        const name = `row-class-store-${++n}`;
        const ui = `ui${n}`;
        const made = { ui, text: 0 };
        const define = () => wildflower.store(ui, { state: store, computed: {
            twice() { return this.sel * 2; }
        } });
        if (!late) define();
        testContainer.innerHTML = `<div data-component="${name}"><ul ${list}><template>${row.replaceAll('$ui', `$${ui}`)}</template></ul></div>`;
        wildflower.component(name, {
            state: { items: rows(), ...state },
            computed: { label(item) { made.text++; return item.name; }, ...computed },
            init() { made.component = this; }
        });
        wildflower.scan();
        await waitForUpdate(60);
        made.define = define;
        made.store = () => wildflower.getStore(ui);
        made.text = 0;
        return made;
    };

    const ROW = (cls, extra = '') => `<li data-bind-class="${cls}" data-bind-attr="{ 'data-n': id }"><b data-bind="label"></b>${extra}</li>`;

    it('moves a selected id from one row to the other, and works out no text', async () => {
        const app = await mount(ROW('{ on: $ui.sel === id }'));
        app.store().sel = 3;
        await waitForUpdate();
        expect(lit()).toEqual([3]);
        app.store().sel = 7;
        await waitForUpdate();
        expect(lit()).toEqual([7]);
        app.store().sel = null;
        await waitForUpdate();
        expect(lit()).toEqual([]);
        expect(app.text).toBe(0);
    });

    it('follows a map of rows, added to, changed, removed from, and replaced, and works out no text', async () => {
        const app = await mount(ROW('{ on: $ui.picked[id] }'));
        app.store().picked[4] = true;
        await waitForUpdate();
        expect(lit()).toEqual([4]);
        app.store().picked[9] = true;
        await waitForUpdate();
        expect(lit()).toEqual([4, 9]);
        app.store().picked[4] = false;
        await waitForUpdate();
        expect(lit()).toEqual([9]);
        delete app.store().picked[9];
        await waitForUpdate();
        expect(lit()).toEqual([]);
        app.store().picked = { 2: true };
        await waitForUpdate();
        expect(lit()).toEqual([2]);
        app.store().picked[5] = true;
        await waitForUpdate();
        expect(lit()).toEqual([2, 5]);
        expect(app.text).toBe(0);
    });

    it('follows a field of an entry looked up by key', async () => {
        const app = await mount(ROW('{ on: $ui.picked[id]?.open }'), { store: { sel: null, picked: { 2: { open: false } } } });
        app.store().picked[2].open = true;
        await waitForUpdate();
        expect(lit()).toEqual([2]);
        app.store().picked[3] = { open: true };
        await waitForUpdate();
        expect(lit()).toEqual([2, 3]);
        app.store().picked[3].open = false;
        await waitForUpdate();
        expect(lit()).toEqual([2]);
    });

    it('follows what lies deeper than one field of an entry', async () => {
        const app = await mount(ROW('{ on: $ui.picked[id]?.a.b }'), { store: { sel: null, picked: { 2: { a: { b: false } } } } });
        app.store().picked[2] = { a: { b: true } };
        await waitForUpdate();
        expect(lit()).toEqual([2]);
        app.store().picked[2].a.b = false;
        await waitForUpdate();
        expect(lit()).toEqual([]);
    });

    it('repaints the text too when the text reads the same value', async () => {
        const app = await mount(ROW('{ on: $ui.sel === id }', `<i data-bind="$ui.sel === id ? 'yes' : 'no'"></i>`));
        const said = () => [...testContainer.querySelectorAll('i')].map((el, i) => (el.textContent === 'yes' ? i + 1 : 0)).filter(Boolean);
        app.store().sel = 3;
        await waitForUpdate();
        expect([lit(), said()]).toEqual([[3], [3]]);
        app.store().sel = 4;
        await waitForUpdate();
        expect([lit(), said()]).toEqual([[4], [4]]);
    });

    it('keeps following text that reads another value of the same store', async () => {
        const app = await mount(ROW('{ on: $ui.sel === id }', '<i data-bind="$ui.note"></i>'), { store: { sel: null, picked: {}, note: 'a' } });
        app.store().sel = 3;
        await waitForUpdate();
        app.store().note = 'b';
        await waitForUpdate();
        expect(lit()).toEqual([3]);
        expect(testContainer.querySelector('i').textContent).toBe('b');
    });

    it('reads a selected id that is compared with more than the key', async () => {
        const app = await mount(ROW('{ on: $ui.sel === id, dim: $ui.sel && $ui.sel !== id }'));
        app.store().sel = 3;
        await waitForUpdate();
        expect(lit()).toEqual([3]);
        expect(lit('dim')).toHaveLength(19);
        app.store().sel = null;
        await waitForUpdate();
        expect(lit('dim')).toEqual([]);
    });

    it('follows a selected id with a key that no row has, and one of another type', async () => {
        const app = await mount(ROW('{ on: $ui.sel == id }'));
        app.store().sel = 999;
        await waitForUpdate();
        expect(lit()).toEqual([]);
        app.store().sel = '5';
        await waitForUpdate();
        expect(lit()).toEqual([5]);
        app.store().sel = 6;
        await waitForUpdate();
        expect(lit()).toEqual([6]);
    });

    it('follows a value the store computes', async () => {
        const app = await mount(ROW('{ on: $ui.twice === id }'));
        app.store().sel = 2;
        await waitForUpdate();
        expect(lit()).toEqual([4]);
        app.store().sel = 5;
        await waitForUpdate();
        expect(lit()).toEqual([10]);
    });

    it('takes the external() spelling', async () => {
        const app = await mount(ROW(`{ on: external('ui${n + 1}', 'sel') === id, big: $ui.sel === id }`));
        app.store().sel = 2;
        await waitForUpdate();
        app.store().sel = 5;
        await waitForUpdate();
        expect([lit(), lit('big')]).toEqual([[5], [5]]);
        expect(app.text).toBe(0);
    });

    it('starts when the store is registered after the list', async () => {
        const app = await mount(ROW('{ on: $ui.sel === id }'), { late: true, store: { sel: 6, picked: {} } });
        expect(lit()).toEqual([]);
        app.define();
        await waitForUpdate(60);
        expect(lit()).toEqual([6]);
        app.store().sel = 7;
        await waitForUpdate();
        expect(lit()).toEqual([7]);
    });

    it('follows a class on an element inside the row', async () => {
        const app = await mount(`<li data-bind-attr="{ 'data-n': id }"><p><b data-bind="label" data-bind-class="{ on: $ui.sel === id }"></b></p></li>`);
        app.store().sel = 3;
        await waitForUpdate();
        app.store().sel = 8;
        await waitForUpdate();
        expect(lit()).toEqual([8]);
        expect(app.text).toBe(0);
    });

    it('keeps following the row and the component that the same classes read', async () => {
        const app = await mount(ROW('{ on: $ui.sel === id && !off, big: big }'), { state: { off: false } });
        app.store().sel = 3;
        await waitForUpdate();
        app.component.state.items[2].big = true;
        await waitForUpdate();
        expect([lit(), lit('big')]).toEqual([[3], [3]]);
        app.component.state.off = true;
        await waitForUpdate();
        expect(lit()).toEqual([]);
        app.component.state.off = false;
        await waitForUpdate();
        app.store().sel = 4;
        await waitForUpdate();
        expect([lit(), lit('big')]).toEqual([[4], [3]]);
    });

    it('keeps following an object the row holds', async () => {
        const app = await mount(ROW('{ on: $ui.sel === owner.id }'), { state: { items: rows(4).map((r) => ({ ...r, owner: { id: r.id } })) } });
        app.store().sel = 3;
        await waitForUpdate();
        expect(lit()).toEqual([3]);
        app.component.state.items[0].owner = { id: 3 };
        await waitForUpdate();
        expect(lit()).toEqual([1, 3]);
        app.component.state.items[0].owner.id = 9;
        await waitForUpdate();
        expect(lit()).toEqual([3]);
    });

    it('keeps following a computed value of the row that the same class reads', async () => {
        const app = await mount(ROW('{ on: $ui.sel === id && ready }'), {
            state: { min: 0 }, computed: { ready(item) { return item.id > this.min; } }
        });
        app.store().sel = 3;
        await waitForUpdate();
        expect(lit()).toEqual([3]);
        app.component.state.min = 5;
        await waitForUpdate();
        expect(lit()).toEqual([]);
        app.component.state.min = 1;
        await waitForUpdate();
        expect(lit()).toEqual([3]);
    });

    it('follows rows added, moved, removed, and replaced', async () => {
        const app = await mount(ROW('{ on: $ui.sel === id }'));
        app.store().sel = 3;
        await waitForUpdate();
        app.component.state.items.push({ id: 30, name: 'new' });
        await waitForUpdate();
        app.store().sel = 30;
        await waitForUpdate();
        expect(lit()).toEqual([30]);
        app.component.state.items.reverse();
        await waitForUpdate();
        app.store().sel = 1;
        await waitForUpdate();
        expect(lit()).toEqual([1]);
        app.component.state.items = rows(5);
        await waitForUpdate();
        expect(lit()).toEqual([1]);
        app.store().sel = 5;
        await waitForUpdate();
        expect(lit()).toEqual([5]);
    });

    it('starts from an empty list', async () => {
        const app = await mount(ROW('{ on: $ui.picked[id] }'), { state: { items: [] } });
        app.component.state.items = rows(5);
        await waitForUpdate();
        app.store().picked[2] = true;
        await waitForUpdate();
        expect(lit()).toEqual([2]);
    });

    it('paints an element that was hidden by data-render while the value changed', async () => {
        const app = await mount(`<li data-bind-attr="{ 'data-n': id }"><p data-render="!big" data-bind-class="{ on: $ui.sel === id }"><b data-bind="label"></b></p></li>`);
        app.component.state.items[2].big = true;
        await waitForUpdate();
        app.store().sel = 3;
        await waitForUpdate();
        app.component.state.items[2].big = false;
        await waitForUpdate();
        expect(lit()).toEqual([3]);
    });

    it('follows the value in a list inside each row', async () => {
        const app = await mount(`<li data-bind-attr="{ 'data-n': id }"><ol data-list="parts" data-key="id"><template><u data-bind-class="{ on: $ui.sel === id }" data-bind="id"></u></template></ol></li>`, {
            state: { items: rows(3).map((r) => ({ ...r, parts: [{ id: r.id * 10 }, { id: r.id * 10 + 1 }] })) }
        });
        const on = () => [...testContainer.querySelectorAll('u.on')].map((el) => el.textContent);
        app.store().sel = 21;
        await waitForUpdate();
        expect(on()).toEqual(['21']);
        app.store().sel = 30;
        await waitForUpdate();
        expect(on()).toEqual(['30']);
    });

    it.skipIf(!hasFeature('plugins'))('follows a selected id and a map that a plugin holds', async () => {
        const plugin = `marks${n + 1}`;
        wildflower.plugin({
            name: plugin,
            state: { sel: null, picked: {} },
            pick(id) { this.picked[id] = true; },
            select(id) { this.sel = id; }
        });
        await mount(ROW(`{ on: $${plugin}.picked[id], sel: $${plugin}.sel === id }`));
        const marks = wildflower[`$${plugin}`];
        marks.pick(4);
        await waitForUpdate();
        expect(lit()).toEqual([4]);
        marks.pick(6);
        await waitForUpdate();
        expect(lit()).toEqual([4, 6]);
        marks.select(2);
        await waitForUpdate();
        expect([lit(), lit('sel')]).toEqual([[4, 6], [2]]);
    });

    it('stops with its component', async () => {
        const app = await mount(ROW('{ on: $ui.picked[id] }'));
        app.store().picked[1] = true;
        await waitForUpdate();
        const row = testContainer.querySelector('li');
        app.component.destroy?.();
        testContainer.innerHTML = '';
        await waitForUpdate(60);
        app.store().picked[1] = false;
        await waitForUpdate();
        expect(row.className).toBe('on');
    });
});
