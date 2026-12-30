/**
 * A page that loads with a server-rendered component puts back text another
 * library changes, from the start: a real page, with nothing scanned by hand
 * and no data query.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { getFrameworkScripts, hasFeature } from './helpers/load-framework.js';

const settle = (ms = 150) => new Promise((done) => setTimeout(done, ms));

describe.skipIf(!hasFeature('ssr'))('text another library changes on a page that loads with server markup', () => {
    let frame;
    afterEach(() => frame.remove());

    it('goes back to the state, in the server component and in one beside it', async () => {
        const src = getFrameworkScripts()[0];
        frame = document.createElement('iframe');
        document.body.appendChild(frame);
        const loaded = new Promise((done) => frame.addEventListener('load', done, { once: true }));
        frame.srcdoc = `<!DOCTYPE html><html><head><script src="${src}"></script></head><body>
            <div data-component="server" data-ssr="true"><b data-bind="name">Ann</b></div>
            <div data-component="client"><i data-bind="n"></i></div>
            <script>
                wildflower.component('server', { state: { name: '' } });
                wildflower.component('client', { state: { n: 1 } });
            </script></body></html>`;
        await loaded;
        const doc = frame.contentDocument;
        await expect.poll(() => doc.querySelector('i').textContent, { timeout: 5000 }).toBe('1');
        await settle();
        frame.contentWindow.wildflower.getComponent('server').name = 'Bea';
        await settle();
        expect(doc.querySelector('b').textContent).toBe('Bea');

        doc.querySelector('b').firstChild.data = 'Ann';
        doc.querySelector('i').firstChild.data = '9';
        await settle();
        expect(doc.querySelector('b').textContent).toBe('Bea');
        expect(doc.querySelector('i').textContent).toBe('1');
    });
});
