import { WF_ERRORS, wfError, isFormDispatched } from '../core/wfUtils.js';
import { boundActionsCache } from '../core/DomMetadata.js';
import { getContextMethod } from './ContextProxy.js';
import { applyClass } from '../core/BindingWriters.js';

// Attribute prefix helpers
// True when the name is read only as data-wf- (every name in exclusive mode,
// or a name listed in options.wfPrefixNames)
const _isStrict = (name) => !!window.wildflower?._wfOnly?.(name);

function _cmGetAttr(el, name) {
    const val = el.getAttribute(`data-wf-${name}`);
    // If found, or if we are in strict mode, return the wf- value (even if null)
    return (val !== null || _isStrict(name)) ? val : el.getAttribute(`data-${name}`);
}

function _cmHasAttr(el, name) {
    const has = el.hasAttribute(`data-wf-${name}`);
    // If found, or if we are in strict mode, return the wf- result
    return (has || _isStrict(name)) ? has : el.hasAttribute(`data-${name}`);
}

function _cmAttrSelector(name, val) {
    // Build array of attributes to query based on mode
    const attrs = _isStrict(name) ? [`data-wf-${name}`] : [`data-${name}`, `data-wf-${name}`];
    // Map to selector strings and join
    return attrs.map(attr => val !== undefined ? `[${attr}="${val}"]` : `[${attr}]`).join(',');
}

/**
 * RenderRecord: plain (non-registered) carrier for a data-render conditional.
 *
 * data-render toggles an element's presence in the DOM (insert/remove), unlike
 * data-show which toggles display. The condition read is driven by the component
 * render effect (a `type:'render'` effect-meta whose `context` is this record);
 * the effect calls `_updateConditionalElement` to apply the verdict. The record
 * is held by `instance._renderContexts` / `itemEl._renderContexts` and the effect
 * meta, so it GCs with the element/effect; it is NOT registered anywhere
 * (nothing looks render records up by element or type). The insert/remove
 * machinery below was lifted off the old Context class verbatim.
 */
class RenderRecord
{
    constructor(path, componentInstance, element, parentIndex, wf, factory)
    {
        this.type = 'render';
        this.mode = 'render';
        this.path = path;
        this.componentInstance = componentInstance;
        this.element = element;
        this._parentIndex = parentIndex;
        this._wf = wf;
        this._factory = factory;
        // Set externally by the creation sites (_processDataRenderElement /
        // _processListItemDataRender) and by the insert/remove machinery.
        this.templateClone = null;
        this.isRendered = false;
        this.placeholder = null;
        this.itemData = undefined;
        this._ownerItemEl = undefined;
        // Whether the element is a list row (_ownerItemEl) itself.
        if (__FEATURE_LISTS__) this._rowRoot = false;
        // The slot (data-with) the section is in, when that is its row.
        if (__FEATURE_LISTS__) this._slot = undefined;
    }

    /**
     * Apply the condition verdict: insert/remove from DOM.
     * @private
     */
    _updateConditionalElement(isVisible)
    {
        this._updateRenderConditional(isVisible);
    }

    /**
     * Update DOM for render mode conditional (data-render)
     * Inserts/removes element from DOM rather than toggling visibility
     * @private
     */
    _updateRenderConditional(shouldRender)
    {
        const wasRendered = this.isRendered;

        // No change needed
        if (shouldRender === wasRendered) return;

        if (shouldRender && !wasRendered) {
            // Insert element into DOM
            this._insertRenderElement();
        } else if (!shouldRender && wasRendered) {
            // Remove element from DOM
            this._removeRenderElement();
        }

        // List-item data-render: a structural toggle here recreates (or drops)
        // the row's subtree, so the owning per-item effect's cached element
        // arrays now point at stale/detached nodes. Invalidate them so the next
        // per-item re-bind rebuilds against the live DOM. Required when this
        // toggle is driven by the reconcile's position-frame re-eval
        // (_reEvalListItemComputedConditionals) rather than the per-item effect
        // itself, so the effect would otherwise see "no render change" on its
        // next run and write to stale nodes.
        if (this._ownerItemEl) {
            this._ownerItemEl._cachedElementsArray = null;
            this._ownerItemEl._bindingElements = null;
        }

        this.isRendered = shouldRender;
    }

    /**
     * Insert the render element at the placeholder position
     * Note: this.templateClone is assigned externally by wildflowerJS._processDataRenderElement()
     * @private
     */
    _insertRenderElement()
    {
        if (!this.placeholder || !this.templateClone) return;
        if (!this.placeholder.parentNode) return this._dropRecord();

        // Clone the template (templateClone set by _processDataRenderElement in wildflowerJS.js)
        let newElement = this.templateClone.cloneNode(true);
        if (__FEATURE_LISTS__ && this._rowRoot) {
            // The list knows a row by its element: that one goes back, with
            // the clone's content. The row's own bindings follow (applyRow).
            this._ownerItemEl.replaceChildren(...newElement.childNodes);
            newElement = this._ownerItemEl;
        }
        // Bound here, below: the document observer leaves it alone.
        newElement._wfInserted = true;

        // Insert the element at the placeholder position
        this.placeholder.parentNode.insertBefore(newElement, this.placeholder);

        // Remove the placeholder
        this.placeholder.parentNode.removeChild(this.placeholder);
        this.placeholder = null;

        // Update record element reference
        this.element = newElement;

        const wildflower = this._wf;
        if (wildflower) {
            // The component's effect is rebuilt over the whole component
            // below. An empty pending list tells the scan's claim of a child
            // root in the section to add to it instead of rebuilding first.
            const owner = this._parentIndex === undefined && this.componentInstance;
            if (owner && !owner._effectMeta) owner._effectMeta = [];

            // Scan for nested components first (uses correct initialization
            // path). scan() looks below its scope, so a section that is itself
            // a child component's root (a data-render the parent wrote on the
            // child's tag) is scanned from its parent; that also clears the id
            // the clone carries from the generation that left with the section.
            wildflower.scan((this._parentIndex === undefined || (__FEATURE_LISTS__ && this._rowRoot)) && _cmHasAttr(newElement, 'component')
                ? newElement.parentNode : newElement);

            const instance = this.componentInstance;
            const componentLevel = !!instance && this._parentIndex === undefined;

            // The init pipeline, in init order, for the clone: the query
            // transform (scope markers, observation, activation), then the
            // nested data-render records, both BEFORE the render effect is
            // recreated so the fresh metadata drives them. A nested section
            // that is false now leaves now, as at init, so its bindings are
            // never collected.
            if (componentLevel) this._prepareInsertedSubtree(wildflower);

            // Recreate the component's render effect BEFORE processing inserted
            // lists and actions, so its metadata is collected against the
            // subtree as inserted.
            if (componentLevel && wildflower._disposeComponentRenderEffect && wildflower._createComponentRenderEffect) {
                // Bump the render token BEFORE recreating: an in-progress render
                // effect that triggered this insert reads the token after its
                // _executeRenderForEffect call and bails the stale meta loop, so
                // the freshly created effect below owns the remaining bindings.
                instance._renderToken = (instance._renderToken | 0) + 1;
                // Records of earlier generations (a nested section of a subtree
                // that has since been removed) point into detached DOM; drop
                // them so the rescan neither drives nor retains them.
                this._pruneRenderContexts(instance);
                // Re-scan DOM for effect metadata (can't reuse init-time _effectMeta
                // because only the data-render subtree was re-inserted; the full
                // component needs a fresh scan)
                instance._effectMeta = wildflower._collectComponentBindingMeta(instance);
                wildflower._disposeComponentRenderEffect(instance);
                wildflower._createComponentRenderEffect(instance);
            }

            // Process lists, actions and pools within the new element
            this._processInsertedElement(wildflower);

            // Process custom directives on the entire re-inserted subtree (only if plugin system is loaded)
            if (wildflower._processCustomDirectivesInSubtree && wildflower._customDirectives && wildflower._customDirectives.size > 0) {
                wildflower._processCustomDirectivesInSubtree(newElement, this.componentInstance);
            }

            // Portals are set up at component init only. A portal inside this
            // subtree teleports now (after the effect collected its content's
            // bindings in place), and its conditions follow the component's
            // state from here on.
            if (__FEATURE_PORTALS__ && componentLevel && wildflower._processPortalsInSubtree) {
                wildflower._processPortalsInSubtree(newElement, instance);
            }
        }
    }

    /**
     * Bind markup another library put into the component (an htmx swap, a
     * Turbo Frame or Stream, an Unpoly fragment, a Datastar patch) as the
     * component's own: the steps an inserted section takes below, for an
     * element already in place. Called on one of the records for all the
     * pieces one batch put into this component: every piece is prepared (a
     * data-query list in it transformed and, in a server-rendered component,
     * adopted as a server render) before the render effect is rebuilt over
     * the component, once, so no piece's bindings are collected before its
     * query list is set apart.
     * @param {RenderRecord[]} group - This component's records, this one included
     * @private
     */
    _bindForeignMarkup(group)
    {
        const wildflower = this._wf;
        const instance = this.componentInstance;
        if (!wildflower || !instance) return;
        const live = (record) => record.element && record.element.isConnected;
        for (const record of group) {
            if (!live(record)) continue;
            // Markup let go earlier and put back is bound as new.
            const root = record.element;
            root._wfReleased = root._wfRenderHidden = false;
            record._prepareInsertedSubtree(wildflower);
            // The root's own data-render (the steps above take its descendants).
            if (root.isConnected && _cmHasAttr(root, 'render')) {
                const ctx = wildflower._processDataRenderElement(root, _cmGetAttr(root, 'render'), instance);
                if (ctx) (instance._renderContexts || (instance._renderContexts = [])).push(ctx);
            }
        }
        if (wildflower._disposeComponentRenderEffect && wildflower._createComponentRenderEffect) {
            instance._renderToken = (instance._renderToken | 0) + 1;
            this._pruneRenderContexts(instance);
            instance._effectMeta = wildflower._collectComponentBindingMeta(instance);
            wildflower._disposeComponentRenderEffect(instance);
            wildflower._createComponentRenderEffect(instance);
        }
        const directives = wildflower._processCustomDirectivesInSubtree && wildflower._customDirectives && wildflower._customDirectives.size > 0;
        for (const record of group) {
            if (!live(record)) continue;
            record._processInsertedElement(wildflower);
            if (directives) wildflower._processCustomDirectivesInSubtree(record.element, instance);
            if (__FEATURE_PORTALS__ && wildflower._processPortalsInSubtree) {
                wildflower._processPortalsInSubtree(record.element, instance);
            }
        }
    }

    /**
     * Let go of markup another library took out of the component: its render
     * effect entries, lists, action listeners, nested components and
     * directives, as a removed section's. The markup is marked let go, so
     * the same nodes put back are bound as new whatever their lists still
     * carry.
     * @private
     */
    _releaseForeignMarkup()
    {
        const wildflower = this._wf;
        if (!wildflower || !this.element) return;
        if (wildflower._markHiddenRenderMetas) wildflower._markHiddenRenderMetas(this.componentInstance, this.element);
        this._cleanupNestedContent(wildflower);
        if (wildflower._cleanupCustomDirectivesInSubtree) wildflower._cleanupCustomDirectivesInSubtree(this.element);
        this.element._wfReleased = true;
    }

    /**
     * The parts of the init pipeline a re-inserted subtree needs before the
     * render effect is recreated: the data-query transform and the nested
     * data-render records. Mirrors _processComponentBindings (transform) and
     * _processConditionalElements (records pushed to instance._renderContexts
     * so _collectComponentBindingMeta drives them). Without this, a nested
     * section was created by _processRenderElement and then dropped, frozen
     * at its insertion-time verdict, and a record-shape query lost the scope
     * marker its clone does not carry.
     * @private
     */
    _prepareInsertedSubtree(wildflower) {
        const root = this.element;
        const instance = this.componentInstance;
        if (!root || !instance) return;

        if (__FEATURE_QUERY__ && wildflower._transformQueryElements) {
            wildflower._transformQueryElements(root, instance);
        }

        const listSelector = _cmAttrSelector('list');
        const renderEls = root.querySelectorAll(_cmAttrSelector('render'));
        for (const el of renderEls) {
            // Document order puts an outer nested section before the ones
            // inside it; once it evaluated false and left, skip those.
            if (!el.isConnected) continue;
            // Owned by this component (not by a nested component), not slot
            // content, not a row-level conditional (item-scoped, list-owned).
            const closest = wildflower._getComponentElement(el);
            if (closest && closest !== instance.element && root.contains(closest)) continue;
            if (wildflower._inSlotOf(el, instance.element)) continue;
            const container = el.parentElement ? el.parentElement.closest(listSelector) : null;
            if (container && instance.element.contains(container)) continue;
            const path = _cmGetAttr(el, 'render');
            if (!path) continue;
            const ctx = wildflower._processDataRenderElement(el, path, instance);
            if (ctx) (instance._renderContexts || (instance._renderContexts = [])).push(ctx);
        }
    }

    /**
     * Drop render records that belong to a removed generation: their element
     * or placeholder sits under a subtree data-render took out (marked
     * _wfRenderHidden at removal), so they are outside the component now.
     * A section detached by other code carries no mark and keeps its record.
     * @private
     */
    _pruneRenderContexts(instance) {
        const list = instance._renderContexts;
        if (!list || list.length === 0) return;
        const rootEl = instance.element;
        const stale = (ctx) => {
            const node = ctx && (ctx.element || ctx.placeholder);
            if (!node || node === rootEl || rootEl.contains(node)) return false;
            for (let cur = node; cur; cur = cur.parentNode) {
                if (cur._wfRenderHidden) return true;
            }
            return false;
        };
        let write = 0;
        for (let i = 0; i < list.length; i++) {
            if (!stale(list[i])) list[write++] = list[i];
        }
        list.length = write;
    }

    /**
     * Remove the render element from DOM and insert placeholder
     * @private
     */
    _removeRenderElement()
    {
        if (!this.element) return;

        // Create placeholder comment (include index if in list context for proper identification)
        const indexSuffix = typeof this._parentIndex !== 'undefined' ? ` [${this._parentIndex}]` : '';
        const placeholder = document.createComment(` data-render: ${this.path}${indexSuffix} `);
        this.placeholder = placeholder;

        // Clean up nested components and directives before removing
        const wildflower = this._wf;
        if (wildflower) {
            // The render effect keeps evaluating the bindings of this subtree
            // until insertion re-creates it; mark them so it skips them.
            if (wildflower._markHiddenRenderMetas) wildflower._markHiddenRenderMetas(this.componentInstance, this.element);
            this._cleanupNestedContent(wildflower);
            // Clean up custom directives on this element and its children
            if (wildflower._cleanupCustomDirectivesInSubtree) {
                wildflower._cleanupCustomDirectivesInSubtree(this.element);
            }
        }

        // The cleanup above ran either way (nested lists disposed, nested
        // components destroyed); a section other code already took out of
        // the page has nowhere to leave a placeholder.
        if (!this.element.parentNode) return this._dropRecord();

        // Insert placeholder and remove element
        const section = this.element, owner = __FEATURE_LISTS__ && this._ownerItemEl;
        section.parentNode.insertBefore(placeholder, section);
        section.parentNode.removeChild(section);
        this.element = null;

        // The conditions inside a row's section go with it, and are bound
        // again when it is back. A run over the old array skips them.
        if (owner && !this._rowRoot) {
            owner._renderContexts = owner._renderContexts.filter((rc) => {
                const gone = section.contains(rc.context.element || rc.context.placeholder);
                if (gone) rc.context = null;
                return !gone;
            });
        }

        // A row's content is made again when it comes back, and the
        // conditions inside it with it.
        if (__FEATURE_LISTS__ && this._rowRoot) {
            const row = this._ownerItemEl;
            row.replaceChildren();
            const records = row._renderContexts;
            records.splice(0, records.length, ...records.filter((rc) => rc.context === this));
        }
    }

    /**
     * Other code took the section (or its placeholder) out of the page, so
     * there is nowhere to remove it from or put it back. Retire the record:
     * throwing here would stop the component's render effect part-way, and
     * every binding after this one would stop updating. The record leaves
     * the component's sections and its effect entry is hidden.
     * @private
     */
    _dropRecord()
    {
        this.element = this.placeholder = this.templateClone = null;
        const instance = this.componentInstance;
        if (!instance || this._parentIndex !== undefined) return;
        if (instance._renderContexts) instance._renderContexts = instance._renderContexts.filter(ctx => ctx !== this);
        if (this._wf) this._wf._hideMetas(instance, meta => meta.context === this);
    }

    /** Process bindings/actions/conditionals in newly inserted render element. @private */
    _processInsertedElement(wildflower) {
        if (!this.element || !this.componentInstance) return;
        const instance = this.componentInstance;

        // Only process bindings the render effect does NOT handle.
        // The effect (recreated before this method) owns: bind, bind-html,
        // show, class, style, attr, model, and (component level) the nested
        // data-render records _prepareInsertedSubtree registered. We only
        // need to set up list, action (event handlers) and pool here; a
        // row-level record still creates its nested render records here.
        const componentLevel = this._parentIndex === undefined;
        const selector = _cmAttrSelector('render') + ', ' + _cmAttrSelector('list') + ', ' + _cmAttrSelector('action') +
            (__FEATURE_POOLS__ ? ', ' + _cmAttrSelector('pool') : '');
        const queried = this.element.querySelectorAll(selector);
        // The list row the section is in, or is.
        const row = __FEATURE_LISTS__ && !componentLevel && this._ownerItemEl;

        const processEl = (el) => {
            // Skip elements belonging to nested components
            const closest = wildflower._getComponentElement(el);
            if (closest && closest !== instance.element && this.element.contains(closest)) return;

            if (!componentLevel && !row && _cmHasAttr(el, 'render')) this._processRenderElement(el, wildflower);
            if (_cmHasAttr(el, 'list') && !(row && el._listContext)) this._processListElement(el, wildflower);
            if (_cmHasAttr(el, 'action')) this._processActionElement(el, wildflower);
            if (__FEATURE_POOLS__ && _cmHasAttr(el, 'pool')) this._processPoolElement(el);
        };

        // What a row's list binds when it makes the row, for the part that is
        // back: conditions and nested lists read the row's item. Untracked:
        // the row's effect runs this, and what a child reads is the child's.
        if (row && this._slot) {
            wildflower._bindSlotSection(this._slot, row, this._rowRoot ? null : this.element);
            return;
        }
        if (row) {
            const list = row._rowList, sm = instance.stateManager, section = this._rowRoot ? null : this.element;
            const item = sm.reactive ? sm.reactive(row._itemData) : row._itemData;
            sm.untrack(() => {
                wildflower._bindListItemConditionals(row, instance, list.path, row._listIndex, item, list.element, list, section);
                wildflower._processNestedListsForItem(row, item, row._listIndex, list, instance, section);
                queried.forEach(processEl);
                wildflower._initializeNestedComponentsInItem(this.element);
            });
            return;
        }
        processEl(this.element);
        queried.forEach(processEl);

        if (wildflower._processSlotTemplates) wildflower._processSlotTemplates(instance);
    }

    /**
     * Re-bind a data-pool container inside a re-inserted data-render block.
     * Pools are set up once at component init (_setupPools) and the handle
     * keeps rendering into the container it was given, so after a toggle the
     * entities lived in the detached first-generation element and the fresh
     * clone stayed empty. The handle already compiled the template, so drop
     * the clone's copy and adopt the live entity elements in order (the pool
     * addresses its children by index).
     * @private
     */
    _processPoolElement(el) {
        if (!__FEATURE_POOLS__) return;
        const path = _cmGetAttr(el, 'pool');
        const instance = this.componentInstance;
        const handle = path && instance && instance._pools && instance._pools.get(path);
        if (!handle || !handle._container || handle._container === el) return;
        const template = el.querySelector(':scope > template');
        if (template) template.remove();
        const previous = handle._container;
        while (previous.firstChild) el.appendChild(previous.firstChild);
        handle._container = el;
    }

    /**
     * Process a data-list element inside a re-inserted data-render block.
     * @private
     */
    _processListElement(el, wildflower) {
        if (!__FEATURE_LISTS__) return;
        const listPath = _cmGetAttr(el, 'list');
        if (!listPath) return;

        const instance = this.componentInstance;
        const listEntry = {
            element: el,
            path: listPath,
            componentId: instance.id
        };

        // Register in domElements so the list system can find it. Prune this
        // component's entries whose element has left the document first: each
        // reveal registers a fresh entry for the cloned subtree, and every
        // later scan re-walks the whole registry (_mountLists), so without
        // the prune the registry grew by one detached list per toggle.
        if (!wildflower.domElements.lists) wildflower.domElements.lists = [];
        const lists = wildflower.domElements.lists;
        let write = 0;
        for (let i = 0; i < lists.length; i++) {
            const entry = lists[i];
            const stale = entry && entry.componentId === instance.id &&
                entry.element && !entry.element.isConnected;
            if (!stale) lists[write++] = entry;
        }
        lists.length = write;
        lists.push(listEntry);

        // Trigger list mounting
        wildflower._mountLists([listEntry], instance);
    }

    /**
     * Process a data-action element. In a slot a bare name runs on
     * `bareType`, the event the element is for, and not on a click.
     * @private
     */
    _processActionElement(el, wildflower, bareType) {
        const instance = this.componentInstance;
        const actionAttr = _cmGetAttr(el, 'action');
        const actionDefs = wildflower._parseActions(actionAttr);
        if (bareType && /^\s*[\w$]+\s*(\(|$)/.test(actionAttr)) actionDefs[0].eventType = bareType;

        // A form's submit and submit-invalid actions, and a bare name, which
        // parses as a click, are the submit dispatcher's
        // (FormHandling._handleFormSubmit). Bound here as well, a bare name
        // would run on every click inside a form re-inserted by data-render.
        // Its other actions are bound below.

        // An outside action runs on clicks everywhere EXCEPT its element, so
        // a listener on the element is the wrong thing: it goes in the
        // outside-click registry, as the component's binder does. The
        // registry drops an entry once its element leaves the document, so
        // this runs on every insertion (before the duplicate guard below).
        const outside = _cmHasAttr(el, 'event-outside');
        // In a list row the handler is told which row, as it is for an
        // outside action the row's own builder registers.
        let outsideRow = null;
        if (__FEATURE_LISTS__ && outside) {
            const row = wildflower._findListItemAncestor(el);
            if (row && row._rowList) outsideRow = { item: row._itemData, index: row._listIndex, listContext: row._rowList };
        }

        for (const {methodName, eventType, args} of actionDefs) {
            if (isFormDispatched(el, eventType)) continue;
            if (methodName && getContextMethod(instance.context, methodName)) {
                if (outside) {
                    wildflower._setupOutsideClickHandler(el, instance, methodName, outsideRow);
                    continue;
                }
                // GUARD: Prevent duplicate event binding (same guard used by EventSystem._bindComponentActions)
                let elBoundActions = boundActionsCache.get(el);
                if (!elBoundActions) {
                    elBoundActions = new Set();
                    boundActionsCache.set(el, elBoundActions);
                }
                const bindingKey = `${eventType}-${methodName}`;
                if (elBoundActions.has(bindingKey)) {
                    continue; // Already bound this action/event combination
                }
                elBoundActions.add(bindingKey);

                const actionContext = this._factory.createActionContext(methodName, instance, el, eventType, args);

                if (actionContext) {
                    const handler = (event) => {
                        wildflower._handleActionWithContext(actionContext, event);
                    };
                    el.addEventListener(eventType, handler);

                    // Store handler reference for cleanup
                    // Unique per binding: destroy removes each listener by this key.
                    const handlerKey = `action-${instance.id}-${methodName}-${eventType}-render-${wildflower._handlerKeySeq = (wildflower._handlerKeySeq || 0) + 1}`;
                    wildflower.eventHandlers.set(handlerKey, {
                        target: el,
                        event: eventType,
                        handler: handler,
                        componentId: instance.id,
                        bindingKey
                    });
                }
            }
        }
    }

    /**
     * Process a nested data-render element
     * @private
     */
    _processRenderElement(el, wildflower) {
        if (el === this.element) return; // Skip self

        const renderPath = _cmGetAttr(el, 'render');
        wildflower._processDataRenderElement(el, renderPath, this.componentInstance);
    }

    /**
     * Clean up nested components and contexts before removing element
     * @private
     */
    _cleanupNestedContent(wildflower)
    {
        if (!this.element) return;

        // Withdraw this component's portals whose source sits in the removed
        // subtree. The teleported content would otherwise stay on the page
        // after the section left, and re-insertion would teleport the
        // clone's copy beside it.
        if (__FEATURE_PORTALS__ && wildflower._withdrawPortalsInSubtree) {
            wildflower._withdrawPortalsInSubtree(this.element, this.componentInstance);
        }

        wildflower._dropSlotsIn(this.componentInstance, this.element);

        // Find and destroy nested components, and the section's own when it
        // is a child component's root (a data-render the parent wrote on the
        // child's tag).
        const nestedComponents = [this.element, ...this.element.querySelectorAll('[data-component-id]')];
        nestedComponents.forEach(compEl => {
            const compId = compEl.dataset.componentId;
            if (compId && wildflower.hasComponentInstance(compId)) {
                wildflower._destroyComponentQuiet(compId);
            }
        });

        // Dispose the data-list reconcilers in this subtree, the element itself
        // included. Re-insertion clones the template and mounts a fresh list,
        // so a removed list's structural effect would otherwise stay subscribed
        // to its source and reconcile off-DOM for the life of the component
        // (one orphaned effect per toggle; for a data-query list, one that
        // re-stamps the query as observed and keeps it polling). The wrapped
        // dispose cascades into nested lists; the component-destroy cleanups
        // registered at list init are idempotent, so running them later is safe.
        // Lists of the nested components destroyed above are already gone.
        const listSelector = _cmAttrSelector('list');
        const listEls = this.element.querySelectorAll(listSelector);
        const disposeList = (listEl) => {
            if (!listEl._disposeMapArray) return;
            try { listEl._disposeMapArray(); } catch (e) { /* already gone */ }
            listEl._mapArrayInitialized = false;
            listEl._disposeMapArray = null;
        };
        if (this.element.matches && this.element.matches(listSelector)) disposeList(this.element);
        listEls.forEach(disposeList);

        // Clean up action records for elements within this render element - respects useWfPrefixOnly mode
        const cleanupSelector = [
            _cmAttrSelector('bind'),
            _cmAttrSelector('action'),
            _cmAttrSelector('show'),
            _cmAttrSelector('render'),
            _cmAttrSelector('model')
        ].join(', ');
        // The element itself too: a section, or markup another library swapped
        // out whole, can be the action element.
        const allContextElements = [...this.element.querySelectorAll(cleanupSelector)];
        if (this.element.matches && this.element.matches(cleanupSelector)) allContextElements.push(this.element);

        allContextElements.forEach(el => {
            // Action records live on the element; clean up their DOM listeners
            // here, keyed by target element. The element no longer counts as
            // bound, so the same node put back is bound again.
            if (el._actionContext && wildflower.eventHandlers) {
                wildflower.eventHandlers.forEach((handler, key) => {
                    if (handler && handler.target === el) {
                        el.removeEventListener(handler.event, handler.handler);
                        wildflower.eventHandlers.delete(key);
                    }
                });
                el._actionContext = null;
                boundActionsCache.delete(el);
            }
            // No registry contexts to remove; bindings/conditionals are
            // effect-driven + element-local and GC with the removed element.
        });
    }
}


/**
 * PortalBindingRecord: a plain, non-registered carrier for a portal's binding.
 * Portaled content is teleported outside the component tree, so its bindings are
 * tracked off the owning instance (`instance._portalBindingRecords`) and painted
 * by PortalSystem. Component-level portal bindings are driven by the component
 * render effect (via deferred effect meta); these records carry the LIST-ITEM
 * bindings the effect can't reach, plus the class/style/html binding writers. The
 * class writer is lifted verbatim off the old `Context` class so a plain record
 * can paint a `data-bind-class` portal binding.
 */
class PortalBindingRecord
{
    constructor(path, componentInstance, element, parent = null, parentIndex = undefined)
    {
        this.type = 'binding';
        this.path = path;
        this.componentInstance = componentInstance;
        this.element = element;
        this.parent = parent;
        this._parentIndex = parentIndex;
        // Set externally by PortalSystem (binding-kind flags + list-item linkage).
        this._isClassBinding = false;
        this._isStyleBinding = false;
    }

    isElementAttached()
    {
        return this.element && document.body.contains(this.element);
    }
}

// The class writer exists only in tiers with portals: PortalSystem is its one
// caller. Assigned here rather than declared in the class body so the other
// tiers drop it.
if (__FEATURE_PORTALS__)
{
    /**
     * Update DOM element for class binding context. Lifted verbatim off the old
     * Context class so a non-registered portal record can paint `data-bind-class`.
     * @private
     */
    PortalBindingRecord.prototype._updateClassBindingElement = function (newValue)
    {
        if (!this.element || !this.isElementAttached()) return;

        // Friendly dev-mode shape check, once per binding record (WF-505, as
        // RenderingCore._executeClassBindForEffect gives it).
        if (typeof __DEV__ !== 'undefined' && __DEV__ && !this._classBindingShapeWarned
            && newValue != null && typeof newValue !== 'string') {
            if (typeof newValue !== 'object') {
                // Numbers, booleans, etc.
                this._classBindingShapeWarned = true;
                wfError(WF_ERRORS.CLASS_BINDING_SHAPE, {
                    context: `expected string, got ${typeof newValue}; coercing`,
                    warn: true
                });
            } else if (!(typeof this.path === 'string' && this.path.trim().charAt(0) === '{')) {
                // An inline {'is-active': cond} expression is the documented
                // object form, so only a named computed returning an object
                // is reported.
                this._classBindingShapeWarned = true;
                wfError(WF_ERRORS.CLASS_BINDING_SHAPE, {
                    context: 'computed returned an object; coercing truthy keys to a class string',
                    suggestion: 'A computed should return a string. For inline expressions, write `data-bind-class="{\'is-active\': cond}"`.',
                    warn: true
                });
            }
        }

        // The one class writer, as for every other data-bind-class: a string,
        // an array or an object, with the classes this binding put on tracked
        // on the element and the others left alone. (This path had its own
        // copy, which took strings only: an array's indexes became classes.)
        applyClass(this.element, newValue);
    };
}


/**
 * ContextRecords: the surviving record factory after the context-registry
 * teardown. It mints the only records the framework still needs:
 *   - action records (plain element-local dispatch records on el._actionContext),
 *   - data-render RenderRecords,
 *   - portal PortalBindingRecords,
 * plus list-template relationship detection and the list-context id generator.
 * There is NO context registry: bindings/conditionals are effect-driven, list
 * contexts are plain objects on the element/instance, and every record GCs with
 * its owning element / instance / effect.
 */
export class ContextRecords
{
    constructor(wf) {
        // Framework instance reference; avoids window.wildflower global lookups
        this._wf = wf || null;
        this._uid = 0;
    }

    /** No registry maps or GC interval to tear down. */
    dispose() {}

    /**
     * Generate an id (used for plain list contexts; base 36 for compactness).
     * @private
     */
    _generateContextId(path, options = {}) {
        // Only list contexts ask (_createListContext).
        if (!__FEATURE_LISTS__) return;
        // Preserve component IDs for easy lookup
        if (options.type === 'component' && options.componentInstance) {
            return options.componentInstance.id;
        }

        // Everything else gets a simple unique ID
        return 'c' + (this._uid++).toString(36);
    }

    /**
     * Create a non-registered RenderRecord for a data-render conditional.
     * @returns {RenderRecord} The render record
     */
    createRenderRecord(path, componentInstance, element, parentIndex = undefined)
    {
        return new RenderRecord(path, componentInstance, element, parentIndex, this._wf, this);
    }

    /**
     * Create a non-registered portal binding record. Mirrors the old
     * createBindingContext use-template-rendered skip so portal records match the
     * prior behavior, but the record never enters any registry; PortalSystem
     * tracks it on the owning instance and paints it directly.
     */
    createPortalBindingRecord(path, componentInstance, element, parent = null, parentIndex = undefined)
    {
        // Skip elements rendered by data-use-template (they have their own binding system)
        if (element && element.closest && element.closest('[data-use-template-rendered]')) {
            return null;
        }
        return new PortalBindingRecord(path, componentInstance, element, parent, parentIndex);
    }

    /**
     * Create an action record: a plain element-local dispatch record stored on
     * `element._actionContext`. The dispatcher (_handleActionWithContext) reads
     * only .data/.path/.componentInstance/.element; nothing calls a method on it.
     * List-item detail comes from the row element (rowEl._itemData/_listIndex),
     * not the .parent/_parentIndex linkage. (The form-submit routing gate that
     * read `.parent.type === 'list'` is gone: submits are dispatched by
     * FormHandling._handleFormSubmit, which makes no record.)
     */
    createActionContext(path, componentInstance, element, eventType, args, parent = null, parentIndex = null) {
        if (!parent && element) {
            parent = this._findDeepestParentListContext(element);
        }

        const record = {
            type: 'action',
            path,
            componentInstance,
            element,
            parent,
            data: {
                event: eventType,
                // Arguments written in the attribute (setStatus('active')).
                actionArgs: args && args.length ? args : undefined,
                // null until someone gives the record its options: the
                // component's binder does, when it makes one; for every other
                // record the dispatcher works them out on first use
                // (EventSystem._actionOptions). An empty object here read as
                // "has options, all off", and the modifiers on a list row's
                // action were never looked at.
                options: null
            }
        };

        if (element) element._actionContext = record;

        if (parentIndex !== null) {
            record._parentIndex = parentIndex;
        } else {
            this._extractParentIndex(record, element);
        }

        return record;
    }

    /**
     * Find the deepest parent list context for an element
     * Uses the strategy of finding the DIRECT parent list (closest data-list ancestor)
     * @param {HTMLElement} element - Element to find parent for
     * @returns {Object|null} Parent list context or null
     * @private
     */
    _findDeepestParentListContext(element) {
        if (!__FEATURE_LISTS__) return null;
        if (!element) return null;

        // Use JS property-based lookup instead of DOM attribute selector
        const listItem = this._wf?._findListItemAncestor(element);
        if (!listItem) return null;

        // Find the DIRECT parent list using framework helper
        const listElement = this._wf._findRowList(listItem);
        if (listElement && listElement._listContext) {
            return listElement._listContext;
        }

        return null;
    }

    /**
     * Extract and set parent index from nearest list item
     * @param {Object} context - Action record
     * @param {HTMLElement} element - DOM element
     * @private
     */
    _extractParentIndex(context, element) {
        if (!element || !context) return;

        // Use JS property-based lookup instead of DOM attribute selector
        const listItem = __FEATURE_LISTS__ ? this._wf?._findListItemAncestor(element) : null;
        if (listItem) {
            // _listIndex is the canonical row index, kept current by onMove during
            // list operations (_bindItemIndex was a redundant mirror, now retired).
            if (listItem._listIndex !== undefined) {
                context._parentIndex = listItem._listIndex;
            }
        }
    }

    /**
     * Detect parent/child list-template relationships for nested list rendering.
     */
    detectTemplateRelationships(element)
    {
        const relationships = [];
        // ListRenderer is the one caller; a tier without lists keeps the stub.
        if (!__FEATURE_LISTS__) return relationships;

        // Helper to process a single list element
        const processListElement = (listEl, depth = 0) => {
            const listPath = _cmGetAttr(listEl, 'list');

            // Find template inside this list
            const template = listEl.querySelector('template');
            if (template && template.content) {
                // Find nested lists inside the template content (support both prefixes)
                const nestedLists = template.content.querySelectorAll(_cmAttrSelector('list'));

                nestedLists.forEach((nestedListEl) => {
                    const childPath = _cmGetAttr(nestedListEl, 'list');

                    // Skip lists inside nested components; those lists belong
                    // to the child component and will be processed during its
                    // own initialization, not as part of the parent list.
                    const closestComponent = nestedListEl.closest(_cmAttrSelector('component'));
                    if (closestComponent && template.content.contains(closestComponent)) {
                        return;
                    }

                    if (listPath && childPath) {
                        relationships.push({
                            parentPath: listPath,
                            childPath: childPath,
                            parentElement: listEl,
                            childElement: nestedListEl,
                            template: template
                        });
                    }

                    // RECURSIVELY process each nested list for deeper nesting
                    processListElement(nestedListEl, depth + 1);
                });
            }
        };

        // If the input element itself is a list container, process it directly
        if (_cmGetAttr(element, 'list')) {
            processListElement(element, 0);
        }

        // Also search for list containers within descendants (support both prefixes)
        const listContainers = element.querySelectorAll(_cmAttrSelector('list'));
        listContainers.forEach((listEl) => {
            processListElement(listEl, 0);
        });

        return relationships;
    }
}
