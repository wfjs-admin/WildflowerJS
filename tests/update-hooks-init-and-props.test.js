/**
 * What init() writes is a component's first update, and a changed prop is
 * one, whether or not the markup shows either: a chart draws in onUpdate, and
 * a list is made sortable there.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { loadFramework, resetFramework, hasFeature } from './helpers/load-framework.js';

const settle = (ms = 90) => new Promise((done) => setTimeout(done, ms));
let wildflower;
let host;
let n = 0;

describe('update hooks after init() and for props', () => {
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

    // A component that logs its hooks, with what its canvas would draw.
    const chart = (def = {}) => {
        const log = [];
        const name = `init-props-${++n}`;
        wildflower.component(name, {
            state: { data: [] },
            beforeUpdate() { log.push('before'); },
            onUpdate() { log.push(`after ${this.data.length}`); },
            ...def
        });
        return { name, log };
    };

    for (const late of [false, true]) {
        it(`draws the data init() set, ${late ? 'added to the page later' : 'at page load'}`, async () => {
            const { name, log } = chart({ init() { this.data = [1, 2, 3]; } });
            if (late) { wildflower.scan(); await settle(); }
            host.innerHTML = `<div data-component="${name}"><canvas></canvas></div>`;
            if (!late) wildflower.scan();
            await settle();
            expect(log).toEqual(['before', 'after 3']);
        });
    }

    it('runs no hooks when init() writes nothing, or there is no init()', async () => {
        const quiet = chart({ init() {} });
        const none = chart();
        host.innerHTML = [quiet, none].map(({ name }) => `<div data-component="${name}"><b data-bind="data.length"></b></div>`).join('');
        wildflower.scan();
        await settle();
        expect([quiet.log, none.log]).toEqual([[], []]);
    });

    it('runs one pair for init() writes the page shows', async () => {
        const { name, log } = chart({ init() { this.data = [1]; this.data = [1, 2]; } });
        host.innerHTML = `<div data-component="${name}"><b data-bind="data.length"></b></div>`;
        wildflower.scan();
        await settle();
        expect(log).toEqual(['before', 'after 2']);
        expect(host.querySelector('b').textContent).toBe('2');
    });

    it('gives a plugin what init() wrote, and later only what is written then', async () => {
        const { name } = chart({ state: { data: [], cfg: null, n: 0 }, init() { this.cfg = 1; } });
        const seen = [];
        const hear = (instance, info) => { if (instance.name === name) seen.push(info.changes.map((c) => c.path).join()); };
        const stop = wildflower.hook('component:afterUpdate', hear);
        host.innerHTML = `<div data-component="${name}"></div>`;
        wildflower.scan();
        await settle();
        wildflower.getComponent(name).n = 1;
        await settle();
        stop();
        expect(seen).toEqual(['cfg', 'n']);
    });

    it('runs one pair for a prop the markup does not show', async () => {
        const { name, log } = chart({ props: { points: { type: Array } }, onUpdate() { log.push(`after ${this.props.points.length}`); } });
        const parent = `init-props-${++n}`;
        wildflower.component(parent, { state: { points: [1], other: 0 } });
        host.innerHTML = `<div data-component="${parent}"><div data-component="${name}" data-prop-points="points"><canvas></canvas></div></div>`;
        wildflower.scan();
        await settle();
        expect(log).toEqual([]);
        const p = wildflower.getComponent(parent);
        p.points = [1, 2];
        await settle();
        expect(log).toEqual(['before', 'after 2']);
        p.other = 1;
        await settle();
        expect(log.length).toBe(2);
    });

    it('runs one pair for a store array given as a prop, changed in place', async () => {
        const { name, log } = chart({ props: { points: { type: Array } }, onUpdate() { log.push(`after ${this.props.points.join()}`); } });
        const store = `points-${n}`;
        wildflower.store(store, { state: { points: [3, 1], pointsLabel: 'a' } });
        host.innerHTML = `<div data-component="${name}" data-prop-points="$${store}.points"><canvas></canvas></div>`;
        const parent = `init-props-${++n}`;
        wildflower.component(parent, { state: {} });
        host.innerHTML = `<div data-component="${parent}">${host.innerHTML}</div>`;
        wildflower.scan();
        await settle();
        log.length = 0;
        const s = wildflower.getStore(store);
        s.points.push(2);
        await settle();
        expect(log).toEqual(['before', 'after 3,1,2']);
        s.points[0] = 9;
        await settle();
        expect(log.slice(2)).toEqual(['before', 'after 9,1,2']);
        s.pointsLabel = 'b';
        await settle();
        expect(log.length).toBe(4);
    });

    it.skipIf(!hasFeature('lists'))('has the rows of a list init() filled, in a section opened later', async () => {
        const { name } = chart({
            init() { this.data = [{ id: 1 }, { id: 2 }]; },
            onUpdate() { this.element.querySelectorAll('li').forEach((li) => { li.dataset.wired = 'yes'; }); }
        });
        const parent = `init-props-${++n}`;
        wildflower.component(parent, { state: { open: false } });
        host.innerHTML = `<div data-component="${parent}"><section data-render="open"><div data-component="${name}"><ul data-list="data" data-key="id"><template><li></li></template></ul></div></section></div>`;
        wildflower.scan();
        await settle();
        wildflower.getComponent(parent).open = true;
        await settle();
        expect(host.querySelectorAll('li').length).toBe(2);
        expect(host.querySelectorAll('li[data-wired]').length).toBe(2);
    });

    // A frame may come before the timer that mounts a new component's lists,
    // as it can on a slow device.
    for (const place of ['on its own', 'in a section opened later']) {
        it.skipIf(!hasFeature('lists'))(`has the rows of a list init() filled when a frame comes first, ${place}`, async () => {
            const seen = [];
            const { name } = chart({
                init() { this.data = [{ id: 1 }, { id: 2 }]; },
                onUpdate() { seen.push(this.element.querySelectorAll('li').length); }
            });
            const markup = `<div data-component="${name}"><ul data-list="data" data-key="id"><template><li></li></template></ul></div>`;
            const parent = `init-props-${++n}`;
            wildflower.component(parent, { state: { open: false } });
            host.innerHTML = place === 'on its own' ? markup
                : `<div data-component="${parent}"><section data-render="open">${markup}</section></div>`;
            const { requestAnimationFrame: frame, setTimeout: timer } = window;
            // Each timer runs a while after the one before it, with time for
            // a frame between the two.
            const slowTimers = () => {
                let last = performance.now();
                window.requestAnimationFrame = (run) => timer(() => run(performance.now()), 2);
                window.setTimeout = (run, ms = 0, ...args) => {
                    last = Math.max(last, performance.now()) + 40;
                    return timer(run, ms + last - performance.now(), ...args);
                };
            };
            try {
                if (place === 'on its own') slowTimers();
                wildflower.scan();
                await new Promise((done) => timer(done, 500));
                if (place !== 'on its own') {
                    slowTimers();
                    wildflower.getComponent(parent).open = true;
                    await new Promise((done) => timer(done, 500));
                }
            } finally {
                window.requestAnimationFrame = frame;
                window.setTimeout = timer;
            }
            expect(host.querySelectorAll('li').length).toBe(2);
            expect(seen).toEqual([2]);
        });
    }
});
