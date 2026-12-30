/**
 * The first change to a server-rendered list shows, whatever it is: a row
 * replaced by a copy, with the new value deep in it or in the middle of a
 * long list. A row's own data-render condition holds from the
 * time the page becomes active.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js';

const settle = (ms = 120) => new Promise((done) => setTimeout(done, ms));
let wildflower;
let host;
let n = 0;

describe.skipIf(!hasFeature('ssr'))('the first change to a server-rendered list', () => {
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

    const mount = async (rows, cell, drawn, { list = 'rows', def = {}, li = '' } = {}) => {
        const name = `ssr-first-${++n}`;
        wildflower.component(name, { state: { rows }, ...def });
        const row = (r) => `<li data-key="${r.id}"${li}${li && ` data-seed='${JSON.stringify(r)}'`}><b data-bind="${cell}">${drawn(r)}</b></li>`;
        host.innerHTML = `<div data-component="${name}" data-ssr="true"><ul data-list="${list}" data-key="id"><template><li${li}><b data-bind="${cell}"></b></li></template>${rows.map(row).join('')}</ul></div>`;
        wildflower.scan(host);
        await settle(250);
        return wildflower.getComponent(name);
    };
    const texts = () => [...host.querySelectorAll('ul > li')].map((el) => el.textContent.trim());

    for (const count of [2, 4, 12]) {
        it(`shows a value two objects deep in a copied row, ${count} rows`, async () => {
            const c = await mount(Array.from({ length: count }, (_, i) => ({ id: i + 1, ship: { to: { city: `c${i + 1}` } } })),
                'ship.to.city', (r) => r.ship.to.city);
            const second = host.querySelectorAll('ul > li')[1];
            // A server row's data is what its bindings show, so it has no id.
            c.rows = c.rows.map((r, i) => (i === 1 ? { ...r, ship: { ...r.ship, to: { city: 'X' } } } : r));
            await settle();
            expect(texts().slice(0, 2)).toEqual(['c1', 'X']);
            expect(texts().length).toBe(count);
            expect(host.querySelectorAll('ul > li')[1]).toBe(second);
        });
    }

    it('shows a row replaced in the middle of a list of 1,200', async () => {
        const c = await mount(Array.from({ length: 1200 }, (_, i) => ({ id: i + 1, name: `n${i + 1}` })), 'name', (r) => r.name);
        c.rows[4] = { id: 5, name: 'X' };
        await settle(250);
        expect(texts()[4]).toBe('X');
        expect(texts().length).toBe(1200);
    });

    it('shows a copied row of a list in a store', async () => {
        const store = `ssrFirst${n}`;
        const rows = [1, 2, 3, 4].map((id) => ({ id, ship: { to: { city: `c${id}` } } }));
        wildflower.store(store, { state: { rows } });
        await mount(rows, 'ship.to.city', (r) => r.ship.to.city, { list: `$${store}.rows`, def: { state: {} } });
        const s = wildflower.getStore(store);
        s.rows = s.rows.map((r) => (r.id === 2 ? { ...r, ship: { to: { city: 'X' } } } : r));
        await settle();
        expect(texts()).toEqual(['c1', 'X', 'c3', 'c4']);
    });

    it('takes a row out whose data-render condition is false when the page becomes active', async () => {
        const c = await mount([1, 2, 3].map((id) => ({ id, name: `n${id}`, done: id === 2 })), 'name', (r) => r.name, { li: ' data-render="!done"' });
        expect(texts()).toEqual(['n1', 'n3']);
        c.rows[1].done = false;
        await settle();
        expect(texts()).toEqual(['n1', 'n2', 'n3']);
        c.rows[0].done = true;
        await settle();
        expect(texts()).toEqual(['n2', 'n3']);
    });
});
