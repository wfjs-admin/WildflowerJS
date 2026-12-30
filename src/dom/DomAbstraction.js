/**
 * DomAbstraction - The "WildQuery" Engine
 *
 * Provides a scoped, safe, and reactive-aware jQuery-like API for component DOM manipulation.
 * Key features:
 * - Scoped to component: this.$() only queries within the component's element
 * - Boundary enforced: Traversal methods can't escape the component boundary
 * - Auto-cleanup: Event handlers are automatically removed when component is destroyed
 * - Reactivity bridge: val() dispatches input events for data-model sync
 * - Debug warnings: Warns when manually manipulating framework-managed nodes
 *
 * @module
 */

import { WF_ERRORS, wfError } from '../core/wfUtils.js';
import { classTokens } from '../core/BindingWriters.js';

/**
 * Methods to be mixed into WildflowerJS.prototype
 */
export const DomAbstractionMethods = {
    /**
     * Create a scoped, safe DOM wrapper for a component
     * @param {Array|NodeList|Element|null} nodes - The target elements
     * @param {Object} instance - The component instance
     * @param {WildflowerJS} framework - The framework instance
     * @returns {Object} Chainable wrapper with jQuery-like API
     * @private
     */
    _createDomWrapper(nodes, instance, framework) {
        // Normalize: handle nulls, single elements, NodeLists, or arrays
        const els = nodes instanceof NodeList || Array.isArray(nodes)
            ? Array.from(nodes)
            : (nodes ? [nodes] : []);

        return {
            // Element array access
            els,
            get length() { return els.length; },

            // --- ACCESS & ITERATION ---
            // .el returns first raw element (null if empty), .el(i) returns i-th element
            get el() { return els[0] || null; },
            get(i) { return els[i]; },
            first() { return framework._createDomWrapper(els[0], instance, framework); },
            last() { return framework._createDomWrapper(els[els.length - 1], instance, framework); },
            each(fn) {
                els.forEach((el, i) => fn.call(instance.context, el, i, el));
                return this;
            },

            // --- PREDICATES ---
            is(selector) { return els[0] ? els[0].matches(selector) : false; },
            hasClass(c) { return els[0]?.classList.contains(c) || false; },

            // --- CLASSES ---
            addClass(c) {
                els.forEach(el => el.classList.add(...classTokens(c)));
                return this;
            },
            removeClass(c) {
                els.forEach(el => el.classList.remove(...classTokens(c)));
                return this;
            },
            toggleClass(c, f) {
                els.forEach(el => el.classList.toggle(c, f));
                return this;
            },

            // --- ATTRIBUTES & DATA ---
            attr(k, v) {
                if (v === undefined) return els[0]?.getAttribute(k);
                els.forEach(el => el.setAttribute(k, v));
                return this;
            },
            data(k, v) {
                if (v === undefined) return els[0]?.dataset[k];
                els.forEach(el => el.dataset[k] = v);
                return this;
            },

            // --- STYLES & DISPLAY ---
            css(k, v) {
                if (typeof k === 'object') {
                    els.forEach(el => Object.assign(el.style, k));
                } else if (v === undefined) {
                    return els[0] ? getComputedStyle(els[0])[k] : undefined;
                } else {
                    els.forEach(el => el.style[k] = v);
                }
                return this;
            },
            show() {
                els.forEach(el => el.style.display = el._wf_orig_disp || '');
                return this;
            },
            hide() {
                els.forEach(el => {
                    if (el.style.display !== 'none') el._wf_orig_disp = el.style.display;
                    el.style.display = 'none';
                });
                return this;
            },

            // --- CONTENT & VALUE (Reactivity Bridge) ---
            html(v) {
                if (v === undefined) return els[0]?.innerHTML;
                const sanitized = framework._sanitizeOrPassHTML ? framework._sanitizeOrPassHTML(v) : v;
                els.forEach(el => {
                    if (framework.debug && (framework._hasAttr(el, 'bind-html') || framework._hasAttr(el, 'list'))) {
                        wfError(WF_ERRORS.DOM_OWNERSHIP, { warn: true, ...(__DEV__ && { context: 'Manual .html() overwrite on reactive node', data: el }) });
                    }
                    el.innerHTML = sanitized;
                    // A list row's html writers record what they wrote, and
                    // the position sweep compares against it: record this one
                    // too, so the next sweep repaints the binding's value.
                    if (__FEATURE_LISTS__) el._wfHtmlValue = v;
                    // Rescan for new components in injected HTML
                    if (framework._scanForDynamicComponents) {
                        framework._scanForDynamicComponents(el);
                    }
                });
                return this;
            },
            text(v) {
                if (v === undefined) return els[0]?.textContent;
                els.forEach(el => {
                    if (framework.debug && framework._hasAttr(el, 'bind')) {
                        wfError(WF_ERRORS.DOM_OWNERSHIP, { warn: true, ...(__DEV__ && { context: 'Manual .text() overwrite on bound node', data: el }) });
                    }
                    el.textContent = v;
                });
                return this;
            },
            val(v) {
                if (v === undefined) return els[0]?.value;
                els.forEach(el => {
                    el.value = v;
                    // Magic Bridge: Dispatch input event to sync with data-model
                    if (framework._hasAttr(el, 'model')) {
                        el.dispatchEvent(new Event('input', { bubbles: true }));
                    }
                });
                return this;
            },

            // --- EVENTS (Auto-Tracked for GC & Multiple Handler Support) ---
            on(evt, fn) {
                els.forEach(el => {
                    const id = `manual_${instance.id}_${evt}_${Math.random().toString(36).slice(2)}`;
                    const bound = fn.bind(instance.context);
                    el.addEventListener(evt, bound);

                    // Local registry for off() support
                    el._wf_evts = el._wf_evts || {};
                    el._wf_evts[evt] = el._wf_evts[evt] || [];
                    el._wf_evts[evt].push({ original: fn, bound: bound, id: id });

                    // Framework registry for automatic cleanup on component destroy
                    // Include componentId for proper garbage collection of handlers with hyphenated component names
                    framework.eventHandlers.set(id, { target: el, event: evt, handler: bound, componentId: instance.id });
                });
                return this;
            },
            off(evt, fn) {
                els.forEach(el => {
                    const handlers = el._wf_evts?.[evt] || [];
                    const toRemove = fn ? handlers.filter(h => h.original === fn) : handlers;

                    toRemove.forEach(h => {
                        el.removeEventListener(evt, h.bound);
                        // O(1) framework registry cleanup
                        framework.eventHandlers.delete(h.id);
                    });

                    el._wf_evts[evt] = fn ? handlers.filter(h => h.original !== fn) : [];
                });
                return this;
            },
            trigger(evt, detail) {
                els.forEach(el => el.dispatchEvent(new CustomEvent(evt, { bubbles: true, detail })));
                return this;
            },

            // --- TRAVERSAL (Boundary Enforced) ---
            find(sel) {
                const found = [];
                els.forEach(el => found.push(...el.querySelectorAll(sel)));
                return framework._createDomWrapper(found, instance, framework);
            },
            parent() {
                const p = els[0]?.parentElement;
                // Boundary check: can't select outside component
                const safe = (p && instance.element.contains(p)) ? p : null;
                return framework._createDomWrapper(safe, instance, framework);
            },
            children() {
                const kids = Array.from(els[0]?.children || []);
                return framework._createDomWrapper(kids, instance, framework);
            },
            siblings() {
                if (!els[0]) return framework._createDomWrapper([], instance, framework);
                const sibs = Array.from(els[0].parentElement?.children || [])
                    .filter(el => el !== els[0] && instance.element.contains(el));
                return framework._createDomWrapper(sibs, instance, framework);
            },
            closest(sel) {
                const match = els[0]?.closest(sel);
                // Boundary check: can't select outside component
                const safe = (match && instance.element.contains(match)) ? match : null;
                return framework._createDomWrapper(safe, instance, framework);
            },

            // --- UTILS ---
            remove() {
                els.forEach(el => {
                    if (framework.debug && framework._hasAttr(el, 'component')) {
                        wfError(WF_ERRORS.DOM_OWNERSHIP, { warn: true, ...(__DEV__ && { context: 'Manual .remove() on managed node', suggestion: 'Consider updating state instead.', data: el }) });
                    }
                    el.remove();
                });
                return this;
            },
            focus() {
                els[0]?.focus();
                return this;
            }
        };
    },

    /**
     * Create the $ helper function for a component context
     * @param {Object} instance - The component instance
     * @returns {Function} The $ helper function
     * @private
     */
    _createDollarHelper(instance) {
        const framework = this;
        return function $(selector) {
            // No selector: wrap component element itself
            if (!selector) {
                return framework._createDomWrapper(instance.element, instance, framework);
            }
            // Element/NodeList/Array passed directly
            if (typeof selector !== 'string') {
                return framework._createDomWrapper(selector, instance, framework);
            }
            // String selector: scoped query within component
            return framework._createDomWrapper(
                instance.element.querySelectorAll(selector),
                instance,
                framework
            );
        };
    }
};
