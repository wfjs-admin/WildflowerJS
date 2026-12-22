/**
 * ComponentScanning - Dynamic detection and scanning
 *
 * @module
 */

import { createContextProxy, patchSelfReferences, warnCollisions } from '../state/ContextProxy.js';
import { validateEntityDefinition, warnDefinitionCollisions, wfYield, WF_ERRORS, wfError, ownTextWrites } from '../core/wfUtils.js';
import { warnLifecycleActionNames } from './ComponentLifecycle.js';
import { boundActionsCache } from '../core/DomMetadata.js';

// Presence-only modifiers: the framework reads hasAttribute(), never the
// value, so ="false" (or these other falsy spellings) is read as PRESENT
// and turns the modifier ON — the opposite of the author's intent, with no
// diagnostic anywhere near the read sites (FormHandling.js, EventSystem.js,
// ComponentLifecycle.js). Checked once per scan here rather than at each of
// those read sites.
// The document observer: added and removed nodes, text changed in place (a
// morph sets a kept text node's value), the attributes the framework writes
// onto an author's element for its own use, which another library may reset to
// the server's copy (a morph, htmx 4's settle), and a component name another
// library gives or takes (a morph from one page into the next). Only these
// names produce attribute records, so the framework's classes, styles and
// bound attributes cost the observer nothing.
const OBSERVE_OPTIONS = {
    childList: true,
    characterData: true,
    subtree: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ['data-component-id', 'data-list', 'data-wf-list', 'data-key', 'data-wf-key', 'data-component', 'data-wf-component']
};

const PRESENCE_ONLY_MODIFIERS = ['model-lazy', 'model-number', 'model-trim', 'event-self', 'event-stop', 'event-prevent', 'event-outside', 'external'];
const FALSY_MODIFIER_VALUES = new Set(['false', '0', 'no', 'off']);

// Non-function definition keys the component factory actually consumes
// (validateEntityDefinition allowlist — keep in sync with the reads in
// ComponentScanning/ComponentLifecycle/ComponentRegistry/EntitySystem).
const COMPONENT_CONTRACT_KEYS = ['state', 'computed', 'watch', 'subscribe', 'subscribeTimeout', 'types', 'props', 'stores', 'pools', 'rules', 'uses', 'root'];

// WF-518: an element with data-component that is also a list or pool
// container. A component element is only a component, so the list or pool on
// it never renders the component's own data. The supported shape puts the
// list one level inside the component. Called from _createComponentCore,
// which every component init path goes through, once per component name and
// attribute. Only called inside __DEV__ blocks, so it never runs in production.
const _warnedComponentContainers = new Set();
function warnComponentIsContainer(element, componentName, wf) {
    for (const base of ['list', 'pool']) {
        if (!wf._hasAttr(element, base)) continue;
        // A data-query container's data-list is written by the query
        // transform (data-list="$name.rows"), not by the author.
        if (base === 'list' && wf._hasAttr(element, 'query')) continue;
        const guard = componentName + ':' + base;
        if (_warnedComponentContainers.has(guard)) continue;
        _warnedComponentContainers.add(guard);
        // The form the author wrote; data-wf- wins when both are present, as in _getAttr.
        const attrName = element.hasAttribute(`data-wf-${base}`) ? `data-wf-${base}` : `data-${base}`;
        const componentAttr = element.hasAttribute('data-wf-component') ? 'data-wf-component' : 'data-component';
        const value = wf._getAttr(element, base);
        const tag = element.tagName.toLowerCase();
        wfError(WF_ERRORS.COMPONENT_IS_CONTAINER, {
            warn: true,
            context: `component '${componentName}' has ${attrName}="${value}" on its own element`,
            suggestion: `Move ${attrName} onto an element inside the component: <div ${componentAttr}="${componentName}"><${tag} ${attrName}="${value}">...</${tag}></div>`
        });
    }
}

const GC_DELAY_MS = 40; // Delay before GC runs (allows DOM to settle)

// Dev-only members, spread into ComponentScanningMethods under __DEV__
// (absent from production files; every caller is an `if (__DEV__)` call).
const ComponentScanningDevMethods = {
    /**
     * WF-513: data-bind/data-show/data-model/data-action outside every
     * component never initialize (bindings only process inside a
     * component) and, until this, never said so. Mirrors _queryOrphanSweep's
     * shape (WF-963) for the four attributes every tier ships.
     * @private
     */
    _bindingOrphanSweep(root) {
        // Guard INSIDE the method, not only at the call site. A production
        // build substitutes __DEV__ with false, so this folds to an
        // unconditional return and terser drops the rest of the body as
        // unreachable. Guarding only at the call site leaves the whole body
        // in the bundle: terser cannot prove a method is unreachable, since
        // nothing rules out a dynamic this[name] read. Mirrors
        // _queryOrphanSweep (WF-963).
        if (!__DEV__) return;
        if (!root || !root.querySelectorAll) return;
        for (const base of ['bind', 'show', 'model', 'action']) {
            const selector = this._attrSelector(base);
            const els = [];
            if (root.matches && root.matches(selector)) els.push(root);
            root.querySelectorAll(selector).forEach((el) => els.push(el));
            for (const el of els) {
                if (el._wfBindingOrphanWarned) continue;
                // data-portaled-from marks content a portal moved out of its
                // component, which still drives it.
                if (el.closest(this._attrSelector('component') + ',[data-portaled-from]')) continue;
                el._wfBindingOrphanWarned = true;
                const attrName = el.hasAttribute(`data-${base}`) ? `data-${base}` : `data-wf-${base}`;
                wfError(WF_ERRORS.BINDING_ORPHAN, {
                    warn: true,
                    context: `${attrName}="${el.getAttribute(attrName)}" has no component ancestor; bindings only process inside a component, so this element never initializes`,
                    suggestion: `Wrap it in a component — an empty definition is enough: wildflower.component('shell', {}) + <div data-component="shell">`
                });
            }
        }
    },
    /**
     * WF-514: a presence-only modifier (the framework reads hasAttribute(),
     * never the value) written as ="false" (or "0"/"no"/"off") is read as
     * PRESENT and turns the modifier ON — the opposite of what was written,
     * with no message anywhere near the actual read sites.
     * @private
     */
    _modifierFalsyValueSweep(root) {
        // See _bindingOrphanSweep: the internal __DEV__ guard is what lets a
        // production build drop this body rather than ship it unreachable.
        if (!__DEV__) return;
        if (!root || !root.querySelectorAll) return;
        for (const base of PRESENCE_ONLY_MODIFIERS) {
            const selector = this._attrSelector(base);
            const els = [];
            if (root.matches && root.matches(selector)) els.push(root);
            root.querySelectorAll(selector).forEach((el) => els.push(el));
            for (const el of els) {
                const attrName = el.hasAttribute(`data-${base}`) ? `data-${base}` : `data-wf-${base}`;
                const value = el.getAttribute(attrName);
                if (value === null || !FALSY_MODIFIER_VALUES.has(value.toLowerCase())) continue;
                const markerKey = `_wfModifierFalsyWarned_${base}`;
                if (el[markerKey]) continue;
                el[markerKey] = true;
                wfError(WF_ERRORS.MODIFIER_FALSY_VALUE, {
                    warn: true,
                    context: `${attrName}="${value}" is still ON — it's a presence-only modifier, so the value isn't read`,
                    suggestion: `Remove the attribute entirely to turn it off (delete ${attrName}) instead of setting it to "${value}"`
                });
            }
        }
    },
};

/**
 * Methods to be mixed into WildflowerJS.prototype
 */
export const ComponentScanningMethods = {
    ...(__DEV__ ? ComponentScanningDevMethods : {}),
_setupDynamicComponentDetection()
    {
        // Only set up once
        if (this._mutationObserver) return;

        // Kept on the instance so whenInitialized() can run it on the records
        // still queued (takeRecords()), and count a mount made by markup alone.
        const onMutations = this._onMutations = mutations =>
        {
            let needsScan = false;
            let needsGarbageCollection = false;
            // Attributes the framework wrote that another library removed, and
            // mounted lists whose children another library changed.
            let restamp = null;
            let retake = null;
            let gone = null;
            // Templates another library put into a mounted list, and the
            // lists whose other children changed in the same batch.
            let lone = null;
            let touched = null;
            let foreignAdded = null;
            let foreignRemoved = null;
            // Text changed in place, and how much of it the framework wrote.
            let texts = null;
            const ownText = ownTextWrites.n;
            ownTextWrites.n = 0;

            // Check mutations for added/removed components
            // OPTIMIZATION: Use for loop with early exit instead of forEach
            for (let i = 0; i < mutations.length; i++) {
                const mutation = mutations[i];
                if (mutation.type === 'characterData') {
                    (texts || (texts = [])).push(mutation.target);
                    continue;
                }
                if (mutation.type === 'attributes') {
                    if (mutation.attributeName.endsWith('component')) {
                        // A mounted root that now names another component, or
                        // none, lets its instance go (before the re-stamp, which
                        // then finds no owner); a name on an element not mounted
                        // is mounted by the scan.
                        const el = mutation.target;
                        const name = this._getAttr(el, 'component');
                        let inst = null;
                        for (const each of this.componentInstances.values()) if (each.element === el) { inst = each; break; }
                        if (inst && inst.name !== name) this._destroyComponentQuiet(inst.id);
                        if (name && el.isConnected && !(inst && inst.name === name)) needsScan = true;
                        continue;
                    }
                    (restamp || (restamp = [])).push(mutation);
                    continue;
                }
                if (mutation.type !== 'childList') continue;

                // Framework-owned bulk removal (data-list full clear, pool clear):
                // the renderer stamps the container with the child count it is
                // about to replaceChildren() away, having verified by count that
                // every child was one of its own rows/entities. Those are torn
                // down by the renderer itself, so this record has nothing to
                // find; without the stamp the removed-node loop below touched all
                // N wrappers just to skip each one as a row. The stamp is consumed
                // only by the record whose removedNodes count matches it, so any
                // other childList record on the same container (a foreign node, a
                // partial removal) is still walked.
                const target = mutation.target;
                if (target._wfOwnedRemoval !== undefined
                    && mutation.addedNodes.length === 0
                    && mutation.removedNodes.length === target._wfOwnedRemoval) {
                    target._wfOwnedRemoval = undefined;
                    continue;
                }
                // Same idea for a framework-owned bulk INSERT (data-list bulk
                // create/append, pool push): the renderer stamps the number of
                // rows it inserted in one fragment. Those rows initialize their
                // own nested components (the added-node loop below would only
                // touch each wrapper to skip it), so the matching record needs
                // no walk either.
                if (target._wfOwnedAddition !== undefined
                    && mutation.removedNodes.length === 0
                    && mutation.addedNodes.length === target._wfOwnedAddition) {
                    target._wfOwnedAddition = undefined;
                    continue;
                }

                // A mounted list morphed by another library (the server's markup
                // laid over its rows). Two signatures, and nothing else, since
                // other code may legitimately put elements into a list or take
                // rows out (a drag library moving rows between lists, a
                // component appended to the container):
                // - a <template> the renderer did not put back, with other
                //   children of the list added or removed in the same batch:
                //   the renderer removed its template at mount, and a morph
                //   re-inserts the server's. A morph whose rows matched
                //   inserts only the template, which is taken back out after
                //   the walk; text it changed in a row retakes the list there;
                // - in a list adopted from server rows (not yet backed by
                //   mapArray), a row gone from the document. Such a list keeps
                //   its template, so a morph shows there only as rows removed
                //   or replaced; the list has no removals of its own (a
                //   structural change backs it first), a row moved by other
                //   code is still in the document, and a row data-render took
                //   out is marked. In a rendered list a row removed by hand is
                //   left as it is.
                if (__FEATURE_LISTS__ && target._listContext && target._listContext.element === target) {
                    let foreign = !!(retake && retake.has(target));
                    const added = mutation.addedNodes;
                    for (let j = 0; j < added.length; j++) {
                        const node = added[j];
                        if (node.nodeType !== 1) continue;
                        if (node.nodeName !== 'TEMPLATE') (touched || (touched = new Set())).add(target);
                        else if (!(target._wfOwnTemplates && target._wfOwnTemplates.includes(node))) (lone || (lone = [])).push(node);
                    }
                    // Rows gone from the document, kept so a retake can release
                    // their components (the renderer releases its own).
                    const removed = mutation.removedNodes;
                    for (let j = 0; j < removed.length; j++) {
                        const node = removed[j];
                        if (node.nodeType === 1 && node.nodeName !== 'TEMPLATE') (touched || (touched = new Set())).add(target);
                        if (node.nodeType !== 1 || node._listIndex === undefined || node.isConnected || node._wfRenderHidden) continue;
                        if (!target._mapArrayInitialized) foreign = true;
                        if (!gone) gone = new Map();
                        const list = gone.get(target);
                        if (list) list.push(node);
                        else gone.set(target, [node]);
                    }
                    if (foreign) (retake || (retake = new Set())).add(target);
                } else {
                    // Markup another library put into a component or took out
                    // of one, judged after the walk (_bindForeignChanges). Rows,
                    // pool entities and the framework's own inserted sections
                    // are the framework's.
                    const added = mutation.addedNodes;
                    for (let j = 0; j < added.length; j++) {
                        const node = added[j];
                        if (node.nodeType !== 1 || node._listIndex !== undefined || node._wfInserted
                            || (__FEATURE_POOLS__ && node._poolEntity)) continue;
                        (foreignAdded || (foreignAdded = [])).push(target, node);
                    }
                    const removed = mutation.removedNodes;
                    for (let j = 0; j < removed.length; j++) {
                        const node = removed[j];
                        if (node.nodeType !== 1 || node._listIndex !== undefined
                            || (__FEATURE_POOLS__ && node._poolEntity)) continue;
                        (foreignRemoved || (foreignRemoved = [])).push(target, node);
                    }
                }

                // Check for new components (only if we haven't already found one)
                if (!needsScan) {
                    const addedNodes = mutation.addedNodes;
                    for (let j = 0; j < addedNodes.length; j++) {
                        const node = addedNodes[j];
                        if (node.nodeType === 1) { // ELEMENT_NODE
                            // Skip framework-rendered rows and pool entities: the list
                            // renderer and PoolRenderer initialize any nested components
                            // in their own output (needsComponentInitSet /
                            // _initializeNestedComponentsInItem), so re-scanning them here
                            // finds nothing and costs a subtree querySelector per row.
                            // Mirrors the removed-node loop below, which has always
                            // skipped these. A component added INTO a row later is its own
                            // added node and still gets scanned.
                            if ((__FEATURE_LISTS__ && node._listIndex !== undefined) || (__FEATURE_POOLS__ && node._poolEntity)) continue;
                            // Fast path: check attribute first (no DOM traversal).
                            // Both prefixes: a data-wf-component root must trigger
                            // the scan too, or it is never initialized.
                            if (this._hasAttr(node, 'component')) {
                                needsScan = true;
                                break;
                            }
                            // Slow path: only querySelector if needed
                            if (node.querySelector(this._attrSelector('component'))) {
                                needsScan = true;
                                break;
                            }
                        }
                    }
                }

                // Check for removed components (only if we haven't already found one)
                if (!needsGarbageCollection) {
                    const removedNodes = mutation.removedNodes;
                    for (let j = 0; j < removedNodes.length; j++) {
                        const node = removedNodes[j];
                        if (node.nodeType === 1) { // ELEMENT_NODE
                            // OPTIMIZATION: Skip list items and pool entities - they're already cleaned up
                            if ((__FEATURE_LISTS__ && node._listIndex !== undefined) || (__FEATURE_POOLS__ && node._poolEntity)) continue;

                            // Fast path: check attribute first (no DOM traversal)
                            if (node.hasAttribute('data-component-id')) {
                                needsGarbageCollection = true;
                                break;
                            }
                            // Slow path: only querySelector if needed
                            if (node.querySelector('[data-component-id]')) {
                                needsGarbageCollection = true;
                                break;
                            }
                        }
                    }
                }

                // Early exit if we've found both (a lists build keeps walking:
                // a later record may be a morphed list).
                if (needsScan && needsGarbageCollection && !__FEATURE_LISTS__) break;
            }

            if (__FEATURE_LISTS__ && lone && touched) {
                for (const t of lone) if (touched.has(t.parentNode)) (retake || (retake = new Set())).add(t.parentNode);
            }
            if (restamp) this._restampFrameworkAttributes(restamp);
            // More text changed in place than the framework wrote: another
            // library morphed text. Each piece is taken as such (a batch that
            // also holds the framework's own writes does the work for those
            // too): a list's rows are retaken, and a component shows its state.
            // Only text an element's data-bind shows counts: a morph lays the
            // server's markup, bindings included, over it, while other code
            // that keeps text of its own up to date (a clock, a custom
            // element, an island of another framework) writes elsewhere.
            // After the re-stamp, which puts back the id the morph took off a
            // root.
            if (texts && texts.length > ownText) {
                const rerender = new Set();
                for (let i = 0; i < texts.length; i++) {
                    const el = texts[i].parentElement;
                    if (!el || !el.isConnected || !this._hasAttr(el, 'bind')) continue;
                    let list = null;
                    if (__FEATURE_LISTS__) {
                        for (let up = el; up && !this._hasAttr(up, 'component'); up = up.parentElement) {
                            if (up._listContext && up._listContext.element === up && up !== el) { list = up; break; }
                        }
                    }
                    if (list) (retake || (retake = new Set())).add(list);
                    else {
                        const host = this._getComponentElement(el);
                        const inst = host && this.componentInstances.get(host.dataset.componentId);
                        if (inst && inst.element === host) rerender.add(inst);
                    }
                }
                for (const inst of rerender) {
                    if (!inst._renderEffect || !inst._renderMeta) continue;
                    inst._effectMeta = inst._renderMeta;
                    this._disposeComponentRenderEffect(inst);
                    this._createComponentRenderEffect(inst);
                }
            }
            // A template put back into a list that is not retaken goes back
            // out, so the list's children stay its rows.
            if (__FEATURE_LISTS__ && lone) {
                for (const t of lone) if (t.parentNode && !(retake && retake.has(t.parentNode))) t.remove();
            }
            if (__FEATURE_LISTS__ && retake) {
                // Outer lists first: retaking one renders its rows anew, and a
                // nested list among the old rows then only lets go of its own.
                const depth = (el) => { let d = 0; for (let up = el.parentElement; up; up = up.parentElement) d++; return d; };
                const order = [...retake].map((el) => [depth(el), el]).sort((a, b) => a[0] - b[0]);
                for (const [, el] of order) this._retakeList(el, gone && gone.get(el));
            }

            // An SSR element held while the parser finished it is mounted
            // once a later mutation shows its markup complete.
            if (__FEATURE_SSR__ && !needsScan && this.ssrManager && this.ssrManager.heldReady()) needsScan = true;

            // Process any new components
            if (needsScan && !this._isInitializingComponents)
            {
                this._scanForDynamicComponents();
            }

            // Clean up any removed components
            if (needsGarbageCollection)
            {
                // Cancel any pending GC
                this._cancelPendingGC();

                // Schedule GC with background priority - allows browser to prioritize
                // user interactions over cleanup work
                this._scheduleBackgroundGC();
            }

            // After the scan, so a component in the new markup is mounted and
            // its bindings stay its own.
            if (foreignAdded || foreignRemoved) this._bindForeignChanges(foreignAdded, foreignRemoved);
        };
        this._mutationObserver = new MutationObserver(onMutations);

        // Start observing immediately, on documentElement whenever the script
        // runs. From <head>, document.body does not exist yet, and subtree
        // covers everything the parser will later append to it. A deferred
        // script, or one at the end of the body, finds the body already there,
        // and it is still not the element to observe: Turbo Drive and
        // Livewire's wire:navigate replace the <body> element itself, which an
        // observer on the body never sees. Deferring to DOMContentLoaded would
        // hold off adoption until a streamed response closes, which is
        // precisely when it is least useful.
        const observeTarget = document.documentElement;
        if (observeTarget) {
            this._mutationObserver.observe(observeTarget, OBSERVE_OPTIONS);
        } else {
            // No documentElement yet (document not yet parsed at all). Stored so
            // destroy() can remove it — an anonymous listener here would
            // keep this instance reachable from `document` forever, since
            // DOMContentLoaded fires at most once and nothing else ever
            // triggers its removal.
            this._domReadyMutationHandler = () => {
                if (this._mutationObserver) {
                    this._mutationObserver.observe(document.documentElement, OBSERVE_OPTIONS);
                }
            };
            document.addEventListener('DOMContentLoaded', this._domReadyMutationHandler);
        }
    },
    /**
     * Markup another library put into a mounted component (an htmx swap, a
     * Turbo Frame or Stream, an Unpoly fragment, a Datastar patch) is bound as
     * the component's own; markup it took out lets go of what it bound. Only
     * markup carrying a framework attribute, in the component's own scope
     * (not a list's rows, a template's output, data-bind-html content or a
     * nested component), and not already bound: an element moved within the
     * page keeps what it had, and the framework's own markup (a component's
     * init() writing its element) is bound where it is put. Portaled content
     * is the portal's, wherever its target is. New markup a library moves
     * through a wrapper of its own (Unpoly) is bound where it lands.
     * @param {Array|null} added - Pairs of record target and added node
     * @param {Array|null} removed - Pairs of record target and removed node
     * @private
     */
    _bindForeignChanges(added, removed) {
        const names = ['bind', 'bind-html', 'bind-class', 'bind-style', 'bind-attr', 'action', 'model', 'show', 'render', 'list', 'query', 'use-template'];
        const sel = names.map((n) => this._attrSelector(n)).join(',');
        const carries = (node) => node.matches(sel) || !!node.querySelector(sel);
        const htmlSel = this._attrSelector('bind-html');
        const ownerOf = (target) => {
            if (!target.isConnected) return null;
            const host = this._getComponentElement(target);
            const inst = host && this.componentInstances.get(host.dataset.componentId);
            if (!inst || inst.element !== host) return null;
            const html = target.closest(htmlSel);
            return html && host.contains(html) ? null : inst;
        };
        if (removed) {
            for (let i = 0; i < removed.length; i += 2) {
                const node = removed[i + 1];
                if (node.isConnected || node._wfRenderHidden || this._hasAttr(node, 'component')) continue;
                const inst = ownerOf(removed[i]);
                if (inst && carries(node)) this._contextRecords.createRenderRecord(null, inst, node)._releaseForeignMarkup();
            }
        }
        if (added) {
            // The elements each component's render effect still drives (an
            // element taken out was let go, and is bound again when put back).
            const driven = new Map();
            // Whether the piece is bound already, judged on the elements the
            // component owns: a nested component's interior and a child
            // root's tag are bound by the scan, whatever this piece holds.
            const bound = (inst, node) => {
                if (node._wfReleased) return false;
                let set = driven.get(inst);
                if (!set) {
                    driven.set(inst, set = new Set());
                    for (const metas of [inst._renderMeta, inst._effectMeta]) {
                        if (metas) for (const meta of metas) if (meta.element && !meta._hidden) set.add(meta.element);
                    }
                }
                const els = node.querySelectorAll(sel);
                for (let k = -1; k < els.length; k++) {
                    const el = k === -1 ? node : els[k];
                    if (k === -1 && !el.matches(sel)) continue;
                    if (this._getComponentElement(el) !== inst.element) continue;
                    if (set.has(el) || el._listContext || el._wfQueryBound || boundActionsCache.has(el)
                        || el.hasAttribute('data-portal-active')) return true;
                }
                return false;
            };
            const roots = [];
            for (let i = 0; i < added.length; i += 2) {
                const node = added[i + 1];
                if (!node.isConnected || this._hasAttr(node, 'component')) continue;
                const inst = ownerOf(added[i]);
                if (!inst || !carries(node) || node.closest('[data-portaled-from]')) continue;
                // A slot usage is a <template>: whose it is, its place says.
                const owned = this._isOwnedBindingElement(node.tagName === 'TEMPLATE' ? node.parentElement : node, inst.element);
                if (owned && !bound(inst, node)) roots.push(inst, node);
            }
            // Outermost pieces only, bound one component at a time.
            const groups = new Map();
            for (let i = 0; i < roots.length; i += 2) {
                const node = roots[i + 1];
                let inner = false;
                for (let j = 1; j < roots.length && !inner; j += 2) inner = roots[j] !== node && roots[j].contains(node);
                if (inner) continue;
                const record = this._contextRecords.createRenderRecord(null, roots[i], node);
                const group = groups.get(roots[i]);
                if (group) group.push(record);
                else groups.set(roots[i], [record]);
            }
            for (const group of groups.values()) group[0]._bindForeignMarkup(group);
        }
    },
    /**
     * Write back what the framework wrote onto an element when another library
     * removed it. A mounted root's data-component-id (the instance still owns
     * the element: the framework's own removals, on destroy, on a stale copy, or
     * on a clone, leave no owning instance), and a query list's data-list and
     * data-key, recorded when the query transform wrote them.
     * @param {MutationRecord[]} records - Attribute records
     * @private
     */
    _restampFrameworkAttributes(records) {
        for (let i = 0; i < records.length; i++) {
            const el = records[i].target;
            const name = records[i].attributeName;
            if (el.hasAttribute(name) || !el.isConnected) continue;
            if (name === 'data-component-id') {
                const id = records[i].oldValue;
                const inst = id && this.componentInstances.get(id);
                if (inst && inst.element === el) el.setAttribute(name, id);
            } else {
                const value = el._wfStamped && el._wfStamped[name];
                if (value !== undefined) el.setAttribute(name, value);
            }
        }
    },
// Method to scan for newly added components
    // @param {string|Element} [scope] - Optional scope to limit scanning (selector string or Element)
    // @returns {number} - Count of newly initialized components
    _scanForDynamicComponents(scope)
    {
        // Ensure framework is initialized before scanning
        // This handles MutationObserver triggering before DOMContentLoaded
        // Note: _initialize() has a guard that prevents double initialization
        if (!this._hasInitialized) {
            this._initialize();
        }

        // Determine the search root based on scope parameter
        let searchRoot = this.root;
        if (scope) {
            if (typeof scope === 'string') {
                // Selector string - find the element
                searchRoot = document.querySelector(scope);
                if (!searchRoot) {
                    return 0; // Selector not found, nothing to scan
                }
            } else if (scope instanceof Element) {
                // Direct element reference
                searchRoot = scope;
            }
        }

        // Clear stale component IDs from orphaned elements
        // This handles cases where third-party libraries (like DataTables) cache rendered HTML
        // including data-component-id attributes, but the component instances were destroyed
        // when elements left the DOM. Without this, scan() would skip these elements and
        // GC would later remove them as "orphaned". A copy of a mounted root (a history
        // restore of saved markup, a cloneNode swap) carries the id of an instance that
        // still exists until the old node is collected; it is not that instance's
        // element, so its id is stale too.
        searchRoot.querySelectorAll('[data-component-id]').forEach(el => {
            const inst = this.componentInstances.get(el.dataset.componentId);
            if (!inst || inst.element !== el) {
                delete el.dataset.componentId;
            }
        });

        // Find all uninitialized components - respects useWfPrefixOnly mode
        const componentSelector = this._attrSelector('component');
        const selectors = componentSelector.split(',').map(s => `${s}:not([data-component-id])`).join(',');
        const newComponents = searchRoot.querySelectorAll(selectors);

        let initializedCount = 0;

        if (newComponents.length > 0)
        {
            // Defer render effect creation until all components in this batch
            // have data-component-id set, so belongsToComponent correctly
            // identifies nested component boundaries
            const isOuterScan = !this._pendingEffectInstances;
            if (isOuterScan) {
                this._pendingEffectInstances = [];
            }

            // The forEach runs user init() / prop validation, which can throw (e.g.
            // a required-prop or validator failure in dev mode). The drain below MUST
            // still run and reset _pendingEffectInstances even on throw; otherwise the
            // pending array leaks non-null and every subsequent scan is misclassified as
            // "nested", so deferred render effects are never created for any later
            // component. Wrap in try/finally so the throw still propagates to the caller
            // while the batch's effect bookkeeping is always settled.
            try {
                newComponents.forEach((element, _index) =>
                {
                    // Bindings on its root belong to an already-mounted
                    // component around it; registered or not, it is that
                    // component's to read (a false data-render takes it out
                    // here, before it initializes).
                    if (element.isConnected) this._claimChildRootBindings(element);

                    const componentName = element.dataset.wfComponent || element.dataset.component;

                    if (this.componentDefinitions.has(componentName))
                    {
                        // Skip elements no longer in DOM (may have been removed by data-render processing)
                        if (!document.contains(element)) {
                            return;
                        }

                        // Skip components inside data-render elements with false conditions
                        // These will be initialized when the data-render condition becomes true
                        if (this._isInsideFalseDataRender(element)) {
                            return;
                        }

                        if (this._initializeComponentElement(element, componentName)) initializedCount++;
                    }
                });
            } finally {
                // Now all components have data-component-id; create deferred effects
                if (isOuterScan) {
                    const pending = this._pendingEffectInstances;
                    this._pendingEffectInstances = null;
                    for (let i = 0; i < pending.length; i++) {
                        this._createComponentRenderEffect(pending[i]);
                    }
                }
            }
        }

        // Remove data-cloak from newly scanned scope (SPA navigation, dynamic content)
        // Deferred via RAF so data-show/data-render conditionals evaluate first
        // (see FrameworkInit._completeInitialization for detailed explanation).
        // Commits a data-show visibility verdict before stripping the attribute
        // to close the race; see _evaluateCloakShowVerdict for rationale.
        if (initializedCount > 0) {
            requestAnimationFrame(() => {
                searchRoot.querySelectorAll(this._attrSelector('cloak')).forEach(el => {
                    this._stripCloakWithVerdict(el);
                });
            });
        }

        // WF-963: orphan [data-query] sweep. Runs even when nothing
        // initialized — an orphan produces exactly zero components, which
        // is the case being diagnosed.
        if (__DEV__ && this._queryOrphanSweep) this._queryOrphanSweep(searchRoot);

        // WF-513: same shape, for the four core binding attributes.
        if (__DEV__) this._bindingOrphanSweep(searchRoot);

        // WF-514: presence-only modifiers written with a falsy value.
        if (__DEV__) this._modifierFalsyValueSweep(searchRoot);

        return initializedCount;
    },
    // Public alias for _scanForDynamicComponents with cleaner API
    // @param {string|Element} [scope] - Optional scope to limit scanning (selector string or Element)
    // @returns {number} - Count of newly initialized components
    scan(scope)
    {
        return this._scanForDynamicComponents(scope);
    },
    /**
     * Check if an element is inside a data-render element with a false condition
     * @param {HTMLElement} element - Element to check
     * @returns {boolean} - True if inside a data-render with false condition
     * @private
     */
    _isInsideFalseDataRender(element) {
        // Collect the data-render ancestors, then evaluate them outermost
        // first: an outer section that is false settles it, and the inner
        // conditions (which may name a $query) are not evaluated at all.
        const chain = [];
        // A data-render on a component's own root is a section of the
        // component around it (bindings on a root are read where the tag was
        // written), so a component element's own condition counts too.
        const start = this._hasAttr(element, 'component') ? element : element.parentElement;
        for (let parent = start; parent && parent !== this.root; parent = parent.parentElement) {
            if (this._hasAttr(parent, 'render')) chain.push(parent);
        }
        for (let i = chain.length - 1; i >= 0; i--) {
            const parent = chain[i];
            const conditionPath = this._getAttr(parent, 'render');
            if (!conditionPath) continue;
            const componentElement = this._bindingScopeElement(parent);
            // No component reads it, or it sits on a top-level root, which
            // never leaves the page: not a section.
            if (!componentElement || componentElement === parent) continue;

            // The owning component is initialized: the same verdict its render
            // effect reaches (_conditionVerdict). A server-rendered section
            // kept for an entity not registered yet is not false
            // (_processDataRenderElement keeps it rendered).
            if (componentElement.dataset.componentId) {
                const instance = this.componentInstances.get(componentElement.dataset.componentId);
                if (instance && !this._evaluateCondition(conditionPath, instance, parent)) return true;
                continue;
            }

            // Not initialized yet: a simple state path can be read off the
            // definition's initial state. An expression or a $entity path
            // cannot be evaluated without an instance, so the component
            // initializes now and the owner's own conditional pass settles the
            // section when it runs.
            const componentName = componentElement.dataset.wfComponent || componentElement.dataset.component;
            const definition = this.componentDefinitions.get(componentName);
            if (!definition || !definition.state) continue;
            const parsed = this._parseConditionPath(conditionPath);
            if (parsed.isExpression) continue;
            const initialValue = this._getNestedValue(definition.state, parsed.path);
            const conditionValue = parsed.negate ? !initialValue : !!initialValue;
            if (!conditionValue) return true;
        }
        return false;
    },
    /**
     * Get a nested value from an object using dot notation path
     * @param {Object} obj - The object to traverse
     * @param {string} path - The dot-notation path
     * @returns {*} - The value at the path, or undefined
     * @private
     */
    _getNestedValue(obj, path) {
        return pathResolver.get(obj, path);
    },
    /**
     * Update HTML content while preserving data-external elements
     * 
     * This method preserves components and elements marked with data-external
     * during innerHTML updates, preventing them from being destroyed and recreated.
     * 
     * Primary use cases:
     * - Interactive code examples (preserves component state in live previews)
     * - Static content protection (prevents code blocks from being overwritten)
     * - Applications where components need to survive content updates
     * 
     * @param {HTMLElement} element - Container element to update
     * @param {string} htmlValue - New HTML content
     * @private
     */
    _updateHTMLWithPreservation(element, htmlValue) {
        // Find all data-external elements before update
        const externalElements = element.querySelectorAll(this._attrSelector('external'));

        // If no external elements, use normal innerHTML
        if (externalElements.length === 0) {
            element.innerHTML = htmlValue;
            return;
        }

        // Clone external elements before innerHTML destroys them
        const preservedElements = [];
        externalElements.forEach(externalEl => {
            preservedElements.push(externalEl.cloneNode(true));
        });

        // Update innerHTML (destroys external elements)
        element.innerHTML = htmlValue;

        // Re-append preserved elements
        preservedElements.forEach(preservedEl => {
            element.appendChild(preservedEl);
        });
    },
    // _hasElementDelegation / _markElementDelegation (lists only) live in
    // ListSharedMethods.
    /**
     * Register a hook to prevent content updates on specific elements
     * @param {Function} hookFn - Function that receives (element, newValue) and returns boolean
     *                           Return true to prevent the update, false to allow it
     */
    addBeforeContentUpdateHook(hookFn)
    {
        this._beforeContentUpdateHooks.push(hookFn);
    },
    // _shouldPreventContentUpdate (SSR only) lives in ssr-list.js.
    // =========================================================================
    // SCAN CONTEXT AND UNIT-OF-WORK METHODS
    // =========================================================================
    // These methods implement the "Unified Phased Execution" pattern:
    // - Single source of truth for component scanning logic
    // - Sync and async orchestrators share the same unit-of-work methods
    // - Async version uses processWithIdleYield for fine-grained TBT optimization
    // =========================================================================

    /**
     * Create a scan context object to hold state across phases.
     * @param {HTMLElement} root - The root element to scan
     * @returns {Object} Scan context
     * @private
     */
    _createScanContext(root) {
        return {
            root,
            scanStart: performance.now(),
            // Discovery outputs
            componentElements: [],
            // Instance creation outputs
            instances: [],
            // Init preparation outputs
            orderedInstances: [],
            pendingInits: []
        };
    },

    /**
     * Unit of work: Prepare a single SSR element
     * @param {HTMLElement} element - Element to prepare
     * @private
     */
    _prepareSSRElement(element) {
        if (__FEATURE_SSR__ && this.ssrManager) {
            this.ssrManager.prepareElement(element);
        }
    },

    /**
     * Unit of work: Create a single component instance
     * Note: Uses return instead of continue for control flow (extracted from loop)
     * @param {HTMLElement} element - Element to initialize
     * @param {Object} ctx - Scan context
     * @private
     */
    _createSingleInstance(element, ctx) {
        // Both prefixes: the selector that collected `element` accepts
        // data-wf-component, so the name must be read the same way.
        const componentName = this._getAttr(element, 'component');
        if (!this.componentDefinitions.has(componentName)) return;

        // Skip already-initialized components to prevent double init
        if (element.dataset.componentId) return;

        // Skip components inside data-render elements with false conditions
        // These will be initialized when the data-render condition becomes true
        if (this._isInsideFalseDataRender(element)) return;

        // An SSR element the parser has not finished waits for its markup.
        if (__FEATURE_SSR__ && this.ssrManager && this.ssrManager.holdIfIncomplete(element)) return;

        // Create component instance - but don't run init yet
        const instance = this._createComponentWithoutInit(element, componentName);
        if (instance) {
            ctx.instances.push(instance);
        }
    },

    /**
     * Unit of work: Setup computed properties for a single instance
     * Injects store references first so they're available in computed properties
     * @param {Object} instance - Component instance
     * @private
     */
    _setupSingleInstanceComputed(instance) {
        // Inject store AND pool references before computed setup so they're available in
        // computed properties. The pool injection is essential here (not only in
        // _initializeComponentElement): without it, this scanner path leaves
        // context.pools aliased to definition.pools, so a computed reading
        // this.pools.name.length sees the empty definition config (length undefined),
        // establishes no reactive dependency, and never re-evaluates once the pool
        // populates. That is invisible to the test suite, which scans manually.
        this._injectStoreReferences(instance);
        this._injectPoolReferences(instance);

        // Props were first resolved when the instance was created, before any
        // computed existed. Parents come first here, so the parent's computeds
        // exist by now: resolve again, before this component's own computeds
        // can read a prop.
        if (instance._propPaths) this._updateComponentProps(instance);

        if (!instance.definition.computed) return;
        this._setupComputedProperties(
            instance.definition,
            instance.context,
            instance.stateManager,
            instance.name,
            instance.id
        );
    },

    /**
     * Unit of work: Call beforeInit hook for a single instance
     * @param {Object} instance - Component instance
     * @private
     */
    _callSingleBeforeInitHook(instance) {
        this._callBeforeInitHook(instance, instance.name);
    },

    /**
     * Unit of work: Setup features for a single instance
     * @param {Object} instance - Component instance
     * @private
     */
    /**
     * Walk the entire root DOM once and populate _listRelationships
     * from every template before any component renders.
     *
     * Background: per-component _setupListContexts runs after
     * _setupSingleInstanceFeatures, but features creates the render effect,
     * which fires synchronously. If a list renders before the relationships
     * are registered, _renderListWithMapArray sees hasChildLists=false and
     * never wires up nested-list integration. The result is outer-list items
     * with their inner data-list elements left as bare templates: section
     * headers without rows. Walking from the root once up front ensures
     * relationships are known before any render fires.
     *
     * @private
     */
    _prepopulateListRelationships() {
        if (!this._contextRecords || !this._contextRecords.detectTemplateRelationships) {
            this._ensureContextSystem?.();
            if (!this._contextRecords?.detectTemplateRelationships) return;
        }
        // detectTemplateRelationships calls element.getAttribute(), so we need an
        // Element. this.root may be the Document node when Wildflower auto-init
        // runs against the page; fall back to documentElement in that case.
        const walkRoot = (this.root && typeof this.root.getAttribute === 'function')
            ? this.root
            : (this.root?.documentElement || document.documentElement);
        if (!walkRoot) return;
        if (__FEATURE_LISTS__) {
            this._detectAndRegisterListRelationships(walkRoot);
        }
    },

    _setupSingleInstanceFeatures(instance) {
        // Setup declarative store subscriptions (subscribe: {} in definition)
        // This must be called before watchers/bindings to ensure onStoreUpdate works
        this._setupStoreSubscriptions(instance);

        // Setup features that don't depend on initialization
        this._setupWatchers(instance);
        this._processSlots(instance);
        this._registerItemTemplates(instance, instance.element);
        if (this._processSlotTemplates) {
            this._processSlotTemplates(instance);
        }
        // Process polymorphic templates (data-template-key) BEFORE bindings
        // because template insertion adds the DOM that bindings need to find
        if (__FEATURE_LISTS__ && this._processPolymorphicTemplates) {
            this._processPolymorphicTemplates(instance);
        }
        this._processComponentBindings(instance);
        this._bindComponentActions(instance);
        // Set up entity pools (data-pool): handles declarative pools block + population
        if (__FEATURE_POOLS__ && this._setupPools) {
            this._setupPools(instance);
        }

        // Custom directives only if plugin system is loaded
        if (this._processCustomDirectivesInSubtree) {
            this._processCustomDirectivesInSubtree(instance.element, instance);
        }

        // Process portals declared in the component's initial markup. The
        // incremental path (_initializeComponentElement) does this unconditionally;
        // the batched path only otherwise processes portals inside _initWithStoreWait
        // (for init-created portals), which no-init components never reach, so their
        // markup portals were never teleported on real page loads. Idempotent with the
        // later init-time pass, exactly as on the incremental path.
        if (__FEATURE_PORTALS__ && this._processPortals) {
            this._processPortals(instance);
        }
    },

    /**
     * Unit of work: Prepare a single instance for init
     * @param {Object} instance - Component instance
     * @param {Object} ctx - Scan context
     * @private
     */
    _prepareSingleInstanceForInit(instance, ctx) {
        // Computeds exist now: adopt children that initialized under this
        // element before it had an instance (a late registration that landed
        // while the scan was yielding). See _adoptPendingChildren.
        this._adoptPendingChildren(instance);

        // Queue init() for deferred execution (will run in separate macrotask)
        if (typeof instance.context.init === 'function') {
            ctx.pendingInits.push(instance);
        } else {
            // No user init() defined; nothing to wait for. Mark ready
            // synchronously so action handlers bound at scan time can run
            // immediately rather than being queued indefinitely by
            // _wrapMethod's action-before-init guard.
            //
            // This branch never reaches _initWithStoreWait, so what that
            // sequence does for an init-bearing component has to be done
            // here too: the beforeInit and afterInit plugin hooks (a
            // dynamically mounted component with no init() fires both; an
            // extension that marks a component live on afterInit, such as
            // Kinetic's scenes, otherwise never sees a page-load one) and
            // the tick() registration (without which a page-load component
            // with tick() and no init() never ticked, before 1.5.1).
            if (this._triggerHook) {
                this._triggerHook('component:beforeInit', instance);
            }
            instance._initReady = true;
            // Pools are set up by now too, so this is the point to decide
            // which setup-time computed errors were real.
            this._checkSetupComputedErrors(instance);
            this._registerTickHook(instance);
            if (this._triggerHook) {
                this._triggerHook('component:afterInit', instance);
            }
        }

        // WF-521: a binding on this root that names this component's own value
        if (__DEV__) this._checkChildRootScope(instance);

        // Dispatch component init event for optional module integration (e.g., RouteManager)
        document.dispatchEvent(new CustomEvent('wildflower:componentInit', {
            detail: { instance, context: instance.context }
        }));

        // Set up list contexts for each component (critical for nested lists)
        if (__FEATURE_LISTS__) {
            this._setupListContexts(instance);
        }
    },

    /**
     * Unit of work: Complete SSR integration for a single instance
     * @param {Object} instance - Component instance
     * @private
     */
    _completeSingleSSRIntegration(instance) {
        if (__FEATURE_SSR__ && this.ssrManager && instance.definition._ssrPhase) {
            this.ssrManager.completeIntegration(instance);
        }
    },

    /**
     * Execute deferred init() calls via macrotask.
     * Shared by both sync and async orchestrators.
     * @param {Array} pendingInits - Instances with init() to call
     * @private
     */
    _executeDeferredInits(pendingInits) {
        if (pendingInits.length === 0) return;

        // Each is counted toward whenInitialized() until its sequence ends;
        // one destroyed before the task runs is counted down here.
        this._initsPending += pendingInits.length;
        setTimeout(() => {
            for (const instance of pendingInits) {
                if (!this.componentInstances.has(instance.id)) { this._initDone(); continue; }
                // Delegate to the shared init sequence used by the dynamic
                // component path: subscribe-wait (waitForStoreReady) →
                // beforeInit hook → init() → _initReady + queued-action
                // replay → tick registration → portals → deferred-effect
                // refresh → afterInit hook. Components without subscribed
                // stores run the whole sequence synchronously here (an async
                // function only yields at its first await); subscribing
                // components init after their stores resolve, exactly like
                // dynamically mounted ones.
                this._initWithStoreWait(instance, instance.name, instance.definition);
            }
        }, 0);
    },

    // =========================================================================
    // SYNC ORCHESTRATOR
    // =========================================================================

    /**
     * Scan the DOM for components to initialize (synchronous)
     * @private
     */
    _scanForComponents() {
        // Set flag to prevent HTML binding updates during component initialization
        this._isInitializingComponents = true;

        try {
            const ctx = this._createScanContext(this.root);

            // Discover all components in DOM
            ctx.componentElements = Array.from(this.root.querySelectorAll(this._attrSelector('component')));

            // SSR preparation
            for (const element of ctx.componentElements) {
                this._prepareSSRElement(element);
            }

            // Create all component instances
            for (const element of ctx.componentElements) {
                this._createSingleInstance(element, ctx);
            }

            // Pre-pass: declare store subscriptions BEFORE computed setup.
            // The async path may yield between phases (wfYield chunks);
            // the sync path doesn't yield, but we mirror the same order here
            // so the behavior is identical regardless of which orchestrator
            // ran. Without this pre-pass, the first computed-eval microtask
            // flush can run before subscribePath registers the component as
            // an entity-dep of its declared stores; and any store mutation
            // between the two won't dirty the component's computeds, leaving
            // stale cached values that no subsequent cascade re-evaluates.
            for (const instance of ctx.instances) {
                this._setupStoreSubscriptions(instance);
            }

            // Setup computed properties
            for (const instance of ctx.instances) {
                this._setupSingleInstanceComputed(instance);
            }

            // Call beforeInit hooks
            for (const instance of ctx.instances) {
                this._callSingleBeforeInitHook(instance);
            }

            // Pre-populate _listRelationships from all templates BEFORE features.
            // Same phase position as the async orchestrator (see comment there):
            // _setupSingleInstanceFeatures creates the render effect, which may
            // trigger _renderList before per-component _setupListContexts runs;
            // without the relationships map, nested lists never bind.
            this._prepopulateListRelationships();

            // Setup component features
            for (const instance of ctx.instances) {
                this._setupSingleInstanceFeatures(instance);
            }

            // Setup list contexts (parent-first order)
            ctx.orderedInstances = this._orderComponentsByHierarchy(ctx.instances);
            for (const instance of ctx.orderedInstances) {
                this._prepareSingleInstanceForInit(instance, ctx);
            }

            // SSR completion, the last setup step: a subscription to a
            // computed now takes its baseline when it is made (see
            // EntityHandle._wireComputedNotifiers).
            for (const instance of ctx.instances) {
                this._completeSingleSSRIntegration(instance);
                instance.stateManager._wireComputedNotifiers();
            }

            // Update tracking
            this._ensureSet('_componentsToUpdate');
            for (const instance of ctx.instances) {
                this._componentsToUpdate.add(instance.id);
            }

            // List processing
            if (__FEATURE_LISTS__) {
                this._mountLists(this.domElements.lists);
            }

            // Deferred init() execution via macrotask
            this._executeDeferredInits(ctx.pendingInits);

        } finally {
            this._isInitializingComponents = false;
        }
    },

    // =========================================================================
    // ASYNC ORCHESTRATOR
    // =========================================================================

    /**
     * Async version of _scanForComponents for page load.
     * Processes components in batches to reduce Total Blocking Time (TBT).
     * Uses "Sprint then Jog" strategy with cooperative yields (wfYield).
     *
     * @private
     * @returns {Promise<void>} Resolves when all components are initialized
     */
    async _scanForComponentsAsync() {
        // Set flag to prevent HTML binding updates during component initialization
        this._isInitializingComponents = true;

        try {
            const ctx = this._createScanContext(this.root);

            // "Sprint then Jog" strategy for TBT optimization:
            // Sprint (0-20ms): Process synchronously for fast initial render
            // Jog (20ms+): budget-chunked work with cooperative yields between chunks
            const SPRINT_BUDGET = 20;

            // Check if we're still in sprint phase
            const inSprintPhase = () => performance.now() - ctx.scanStart <= SPRINT_BUDGET;

            // Helper: Process items with fine-grained yielding
            // Maintains TBT optimization while using shared unit-of-work methods
            const processWithIdleYield = async (items, processItem) => {
                let index = 0;

                // Sprint phase: process synchronously
                while (index < items.length && inSprintPhase()) {
                    processItem(items[index]);
                    index++;
                }

                // Jog phase: budget-chunked with cooperative yields (wfYield).
                // Replaced requestIdleCallback: idle priority starves under
                // main-thread contention (418 ms -> 90 ms in the headroom
                // probe; see wfYield in wfUtils). Each chunk works ~8 ms then
                // yields, so pending input and paint are serviced between
                // chunks and the worst-case input wait is one chunk, while
                // progress no longer depends on the browser finding idle time.
                if (index < items.length) {
                    const CHUNK_BUDGET = 8;
                    while (index < items.length) {
                        await wfYield();
                        const chunkStart = performance.now();
                        while (index < items.length && performance.now() - chunkStart < CHUNK_BUDGET) {
                            processItem(items[index]);
                            index++;
                        }
                    }
                }
            };

            // Discover all components in DOM
            ctx.componentElements = Array.from(this.root.querySelectorAll(this._attrSelector('component')));

            // SSR preparation (uses shared unit-of-work method)
            await processWithIdleYield(ctx.componentElements, (element) => {
                this._prepareSSRElement(element);
            });

            // Create all component instances (uses shared unit-of-work method)
            await processWithIdleYield(ctx.componentElements, (element) => {
                this._createSingleInstance(element, ctx);
            });

            // Pre-pass: declare store subscriptions BEFORE computed setup.
            // processWithIdleYield can yield between the computed-setup loop
            // and the features loop. During those yields, the computed-eval
            // microtask flush runs initial body evaluations, but if
            // subscribePath hasn't registered entity-deps yet, store
            // mutations that fire between yields don't dirty the
            // component's computeds. The cached null result from that first
            // eval then persists indefinitely. Running subscribePath as its
            // own pre-pass ensures all entity-deps exist BEFORE any computed
            // body runs.
            //
            // Synchronous loop (no yielding), so an async store init
            // (e.g. `await PMStorage.open()` resolving while the scanner
            // is mid-pass) can't slip a mutation through with only some
            // components subscribed.
            for (const instance of ctx.instances) {
                this._setupStoreSubscriptions(instance);
            }

            // Setup computed properties (uses shared unit-of-work method)
            await processWithIdleYield(ctx.instances, (instance) => {
                this._setupSingleInstanceComputed(instance);
            });

            // Call beforeInit hooks (uses shared unit-of-work method)
            await processWithIdleYield(ctx.instances, (instance) => {
                this._callSingleBeforeInitHook(instance);
            });

            // Pre-populate _listRelationships from all templates BEFORE features.
            // _setupSingleInstanceFeatures creates the render effect, which fires
            // synchronously and may trigger _renderList. _renderList queries
            // _listRelationships to decide whether nested-list integration runs.
            // If we wait for per-component _setupListContexts (which runs in the
            // next phase), the first batch of renders sees an empty map and
            // nested lists never bind. Walking the root once up-front ensures
            // every render (early or late) sees the relationships it needs.
            this._prepopulateListRelationships();

            // Setup component features (uses shared unit-of-work method)
            await processWithIdleYield(ctx.instances, (instance) => {
                this._setupSingleInstanceFeatures(instance);
            });

            // Setup list contexts (parent-first order)
            ctx.orderedInstances = this._orderComponentsByHierarchy(ctx.instances);
            await processWithIdleYield(ctx.orderedInstances, (instance) => {
                this._prepareSingleInstanceForInit(instance, ctx);
            });

            // SSR completion (uses shared unit-of-work method), the last
            // setup step: a subscription to a computed now takes its baseline
            // when it is made (see EntityHandle._wireComputedNotifiers).
            await processWithIdleYield(ctx.instances, (instance) => {
                this._completeSingleSSRIntegration(instance);
                instance.stateManager._wireComputedNotifiers();
            });

            // Update tracking
            this._ensureSet('_componentsToUpdate');
            for (const instance of ctx.instances) {
                this._componentsToUpdate.add(instance.id);
            }

            // List processing (async with yielding)
            if (__FEATURE_LISTS__) {
                await this._mountListsAsync(this.domElements.lists, ctx.scanStart);
            }

            // Deferred init() execution via macrotask (shared method)
            this._executeDeferredInits(ctx.pendingInits);

        } finally {
            this._isInitializingComponents = false;
        }
    },

    /**
     * Core component creation - unified logic for all initialization paths.
     * Creates the component instance with all common setup steps.
     * Callers handle path-specific work (immediate init vs batch).
     *
     * @param {HTMLElement} element - The component's DOM element
     * @param {string} componentName - The registered component name
     * @param {Object} options - Configuration options
     * @param {HTMLElement} [options.parentElement] - Optional parent element for hierarchy
     * @param {boolean} [options.ssrEnhance=false] - Apply SSR definition enhancement
     * @returns {Object|null} The component instance, or null if definition not found
     * @private
     */
    _createComponentCore(element, componentName, options = {}) {
        // Skip already-initialized elements
        if (element.dataset.componentId) {
            return this.componentInstances.get(element.dataset.componentId);
        }

        // Get definition
        let definition = this.componentDefinitions.get(componentName);
        if (!definition) return null;

        // Contract check on the ORIGINAL definition (pre-SSR-enhancement),
        // once per definition name (validateEntityDefinition self-guards).
        if (__DEV__) validateEntityDefinition('Component', componentName, definition, COMPONENT_CONTRACT_KEYS);
        if (__DEV__) warnDefinitionCollisions('Component', componentName, definition);
        // Lifecycle-hook names wired as event handlers (self-guards per name).
        if (__DEV__) warnLifecycleActionNames(element, componentName, this);
        // A component element that is also a list or pool container (self-guards per name and attribute).
        if (__DEV__) warnComponentIsContainer(element, componentName, this);

        // Server content in a nested component with no data-ssr of its own (WF-810).
        if (__DEV__ && __FEATURE_SSR__ && this.ssrManager) this.ssrManager._watchUnmarked(element, componentName, definition);

        // SSR: Enhance definition if this is an SSR component
        if (__FEATURE_SSR__ && options.ssrEnhance && this.ssrManager) {
            definition = this.ssrManager.enhanceDefinition(element, definition);
        }

        // Generate unique ID and set on element immediately for reliable reference
        const instanceId = this._generateInstanceId(componentName);
        element.dataset.componentId = instanceId;

        // Find parent component
        const { parentInstance, parentId, parentElement } = this._findParentComponent(element, options.parentElement);

        // Create state manager using helper
        const stateManager = this._createComponentStateManager(instanceId, componentName, element);

        // Create reactive state
        const state = stateManager.createState(definition.state || {});

        // Create component context and wrap with unified context proxy
        const rawContext = this._createComponentContext(element, state, stateManager, instanceId, parentInstance);
        const context = createContextProxy(rawContext, stateManager);
        patchSelfReferences(rawContext, context, stateManager);
        if (__DEV__) warnCollisions(stateManager, componentName, definition.computed);

        // Create instance using helper (handles type inference internally)
        const instance = this._createComponentInstance({
            instanceId, componentName, element, state, stateManager,
            definition, parentInstance, context
        });

        // Store instance
        this.componentInstances.set(instanceId, instance);

        // Add direct element reference for quick lookup
        Object.defineProperty(element, '_wfComponent', {
            value: instance,
            enumerable: false,
            configurable: true
        });

        // Bind methods from definition to context
        this._bindMethods(instance);

        // Initialize props BEFORE computed properties (computed may depend on props)
        this._initializeProps(instance, element, parentInstance);

        // Setup hierarchy tracking using helper
        this._setupHierarchyTracking(instanceId, parentId, parentInstance, instance);

        // Register in context system using helper
        this._registerComponentInContextSystem(instance, parentInstance, parentId, element, componentName);

        // Declaration order: a component ancestor with no instance yet means the
        // parent's definition registers later. Park the link on that element;
        // _adoptPendingChildren drains it once the parent finishes initializing.
        if (parentElement && !parentId) {
            this._deferParentLink(parentElement, instance);
        }

        // Apply services from providers (uses: [...]) - only if plugin system is loaded
        if (__FEATURE_PLUGINS__ && definition.uses && this._useServices) {
            this._useServices(instance, definition.uses, /* applyToContext */ true);
        }

        return instance;
    },
    /**
     * Create component instance without calling init() - for batch initialization.
     * Used by _scanForComponents for page-load batch processing.
     * @private
     */
    _createComponentWithoutInit(element, componentName) {
        return this._createComponentCore(element, componentName, {
            ssrEnhance: true
        });
    },
    /**
     * Order components by hierarchy for initialization
     * Leverages existing context parent-child relationships
     * @private
     */
    _orderComponentsByHierarchy(components) {
        const result = [];
        const visited = new Set();

        // Find root components (those with no parent)
        const rootComponents = components.filter(comp => !comp.parent);

        // Recursive function to visit components in hierarchy order
        const visitComponent = (component) => {
            if (visited.has(component.id)) return;
            visited.add(component.id);

            // Add this component
            result.push(component);

            // Visit children
            for (const childComponent of component.children) {
                visitComponent(childComponent);
            }
        };

        // Start with root components
        for (const rootComponent of rootComponents) {
            visitComponent(rootComponent);
        }

        // Handle any orphaned components
        for (const component of components) {
            if (!visited.has(component.id)) {
                visitComponent(component);
            }
        }

        return result;
    },
    /**
     * Manually initialize the framework.
     *
     * Use this method when `data-auto-init="false"` is set on the script tag
     * to control initialization timing. This is useful for:
     * - Waiting for async data before initializing components
     * - Custom loading sequences
     * - Ensuring plugins are registered before component scanning
     *
     * If the framework has already been initialized, this method does nothing.
     *
     * @returns {WildflowerJS} Returns this for method chaining
     *
     * @example
     * // In HTML: <script src="wildflower.js" data-auto-init="false"></script>
     *
     * // Register plugins and components first
     * wildflower.plugin({ name: 'my-plugin', install(wf) { ... } });
     * wildflower.component('my-component', { state: { ... } });
     *
     * // Then manually initialize
     * wildflower.init();
     */
    init()
    {
        this._initialize();
        return this;
    },

    /**
     * Cancel any pending garbage collection task
     * @private
     */
    _cancelPendingGC() {
        // Mark any pending GC as cancelled (checked before execution)
        this._gcCancelled = true;
        // Cancel requestIdleCallback if pending (fallback path)
        if (this._gcIdleId) {
            cancelIdleCallback(this._gcIdleId);
            this._gcIdleId = null;
        }
        // Cancel setTimeout if pending (fallback timer)
        if (this._gcTimeout) {
            clearTimeout(this._gcTimeout);
            this._gcTimeout = null;
        }
    },

    /**
     * Schedule garbage collection with background priority.
     * Uses modern Prioritized Task Scheduling API when available,
     * falling back to requestIdleCallback, then setTimeout.
     *
     * Background priority ensures GC runs only when the browser
     * is idle, avoiding interference with user interactions.
     * @private
     */
    _scheduleBackgroundGC() {
        this._gcCancelled = false;

        const runGC = () => {
            // Check if this GC was cancelled (debounced away)
            if (this._gcCancelled) {
                return;
            }
            this.garbageCollect();
        };

        // Modern: scheduler.postTask with 'background' priority (Chrome 94+, Edge 94+)
        // True background priority - only runs when browser is completely idle
        // No TaskController needed - we use a simple boolean flag for cancellation
        if (typeof scheduler !== 'undefined' && scheduler.postTask) {
            scheduler.postTask(runGC, { priority: 'background' }).catch(() => {}); // AbortError on cancellation is expected
            return;
        }

        // Fallback: requestIdleCallback (Safari 16.4+, Firefox 55+, Chrome 47+)
        if (typeof requestIdleCallback !== 'undefined') {
            this._gcIdleId = requestIdleCallback(runGC);
            return;
        }

        // Fallback: setTimeout
        this._gcTimeout = setTimeout(runGC, GC_DELAY_MS);
    }
};
