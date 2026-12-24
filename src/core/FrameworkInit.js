/**
 * FrameworkInit - Framework initialization procedures
 *
 * @module
 */
import { ContextRecords } from '../state/ContextRecords.js';
import { listTemplateId, WF_ERRORS, wfError } from './wfUtils.js';

/**
 * WF-525 (dev-only): somebody used an element wired with data-action or
 * data-model, and the component it belongs to is not registered, so nothing
 * ran. Reported on use, when it is known that nothing answered: a component
 * may be registered at any time after its markup arrives. Once per name.
 */
const _unregisteredWarned = /*#__PURE__*/ new Set();
function warnUnregisteredUse(wf, event) {
    const component = wf._attrSelector('component');
    const wired = `${wf._attrSelector('action')},${wf._attrSelector('model')}`;
    const written = (el, base) => {
        const name = el.hasAttribute(`data-wf-${base}`) ? `data-wf-${base}` : `data-${base}`;
        return `${name}="${el.getAttribute(name)}"`;
    };
    const known = root => wf.componentDefinitions.has(wf._getAttr(root, 'component'));
    const above = (el, selector) => el.parentElement && el.parentElement.closest(selector);
    const start = event.target;
    for (let el = start && start.closest && start.closest(wired); el; el = above(el, wired)) {
        const action = wf._getAttr(el, 'action');
        const base = action && wf._parseActions(action).some(a => a.eventType === event.type) ? 'action'
            : wf._getAttr(el, 'model') !== null && (event.type === 'input' || event.type === 'change') ? 'model' : null;
        if (!base) continue;
        // On a component's root, an action is that component's own, and a
        // binding belongs to the component around it.
        const owner = (base === 'model' && above(el, component)) || el.closest(component);
        const name = owner && wf._getAttr(owner, 'component');
        if (!name || known(owner) || _unregisteredWarned.has(name)) continue;
        // A list, query or pool of a registered component runs the actions in
        // its rows, and a portal's content is still its own component's.
        const rows = above(owner, ['list', 'query', 'pool'].map(b => wf._attrSelector(b)).join());
        const rowsOwner = rows && rows.closest(component);
        if ((rowsOwner && known(rowsOwner)) || el.closest('[data-portaled-from]')) continue;
        _unregisteredWarned.add(name);
        const similar = wf._findSimilarPropertyNames(name, [...wf.componentDefinitions.keys()]);
        wfError(WF_ERRORS.COMPONENT_NOT_REGISTERED, {
            warn: true,
            context: `${written(el, base)} (${event.type}) is inside ${written(owner, 'component')}, and no component named "${name}" is registered, so nothing ran`,
            suggestion: `${similar.length ? `Did you mean "${similar[0]}"? ` : ''}Check the name, and that the script calling wildflower.component('${name}', …) is on this page.`
        });
    }
}

/**
 * Methods to be mixed into WildflowerJS.prototype (with FrameworkInitTail below)
 */
const FrameworkInitHead = {
/**
     * Initialize the framework
     * @private
     */
    _initialize()
    {
        if (this._hasInitialized)
        {
            // Expected when MutationObserver triggers init before DOMContentLoaded
            // The guard prevents double work - this is not an error
            return;
        }
        this._hasInitialized = true;

        if (__DEV__) this._log('info', 'Initializing WildflowerJS');

        this._ensureContextSystem();

        // Per-instance mutable state (avoids prototype sharing across instances)
        this._reusableListContext = { _index: 0, _length: 0, _first: false, _last: false };

        // Initialize SSR support (SSRManager attached by entry points that include it)
        if (__FEATURE_SSR__ && this.SSRManager) {
            this.ssrManager = new this.SSRManager(this);
        }

        this._initPhase = 'templates';

        // Store templates first
        this._initializeTemplates();

        // Initialize DOM events
        this._initPhase = 'events';
        this._initializeEventHandling();

        this._initPhase = 'stores';

        // Create default app-store if not disabled
        if (this.options.disableDefaultStore !== true)
        {
            this.storeManager.createDefaultStore();
            if (__DEV__) this._log('info', 'Default app-store initialized');
        }

        // Apply any pending store updates that were queued
        if (this._pendingStoreUpdates && this._pendingStoreUpdates.length > 0)
        {
            this.storeManager._applyPendingStoreUpdates();
        }

        // Update to component initialization phase
        this._initPhase = 'components';

        // Scan for components with auto-init
        // Use ASYNC batch mode to reduce Total Blocking Time (TBT)
        // This allows the browser to handle input/rendering between component batches
        if (this.options.autoInit)
        {
            // whenIdle() covers this scan via the constructor's pending count.
            this._scanForComponentsAsync().then(() => {
                this._completeInitialization();
            }).catch(error => {
                this._log('error', 'Component scanning failed:', error);
                // Still complete initialization so the framework is usable
                this._completeInitialization();
            });
        }
        else
        {
            this._completeInitialization();
        }
    },

    /**
     * Complete initialization after component scanning
     * Extracted to support both sync and async init paths
     * @private
     */
    _completeInitialization()
    {
        // WF-963: orphan [data-query] sweep for the auto-init path (the
        // manual/observer path sweeps in _scanForDynamicComponents).
        if (__DEV__ && this._queryOrphanSweep) this._queryOrphanSweep(this.root);

        if (__FEATURE_LISTS__) {
            this._mountLists(this.domElements.lists);
        }

        this._processDeferredDependencies();

        // Set up event delegation for lists
        if (__FEATURE_LISTS__) {
            this.domElements.lists.forEach(list =>
            {
                const instance = this.componentInstances.get(list.componentId);
                if (instance && list.element)
                {
                    this._ensureListEventDelegation(list.element, instance, list.path);
                }
            });
        }

        // Framework is now fully initialized
        this._initPhase = 'ready';

        // Remove data-cloak attributes after first render pass completes
        // Users add [data-cloak] { display: none; } in <head> CSS to prevent FOUC
        // Framework removes the attribute after processing, making elements visible
        // IMPORTANT: Must use RAF because _scheduleRender (which evaluates data-show/
        // data-render conditionals) is itself deferred via requestAnimationFrame.
        // With autoSave restoring state (e.g., localStorage), stripping cloaks
        // synchronously here would expose elements for 1 frame before conditionals
        // hide them, defeating the purpose of data-cloak.
        //
        // Before removing the attribute we commit a visibility verdict for any
        // element that also carries data-show. This closes the Chrome-observed
        // race where the cloak strip lands before the data-show binding effect
        // has run (or has finished re-running after init-time state mutations).
        // The verdict uses the same evaluator the render effect uses, so a
        // subsequent effect re-run writes the same value (idempotent).
        requestAnimationFrame(() => {
            document.querySelectorAll(this._attrSelector('cloak')).forEach(el => {
                this._stripCloakWithVerdict(el);
            });
        });

        // SSR: Activate all SSR components for exact functional equivalence
        // This must happen AFTER initialization is complete but BEFORE user interactions
        if (__FEATURE_SSR__ && this.ssrManager) {
            // Use setTimeout to ensure activation happens on next tick after all initialization
            setTimeout(() => {
                const activatedCount = this.ssrManager.activateAllComponents();
                __DEV__ && this._log('SSR activation complete: ' + activatedCount + ' components now have exact equivalence to dynamic components');
            }, 0);
        }

        // Dispatch ready event
        const readyEvent = new CustomEvent('wildflower:ready', {
            bubbles: true,
            detail: {instance: this}
        });
        document.dispatchEvent(readyEvent);

        // Release the constructor's pending count: idle fires after ready.
        if (this._initIdleRelease)
        {
            const release = this._initIdleRelease;
            this._initIdleRelease = null;
            release();
        }
    },
    /**
     * Resolves once no deferred initialization work is pending: the page-load
     * scan and the chunked remainder of any late registration (a component
     * registered after the scan that matched more elements than its
     * synchronous budget covered). Resolves immediately when nothing is
     * pending. The same moment is announced as a `wildflower:idle` event on
     * document, for code that listens rather than awaits.
     *
     * Small pages never need it: a late registration of up to
     * LATE_INIT_SYNC_FLOOR elements is complete when component() returns.
     *
     * @returns {Promise<void>}
     */
    whenIdle()
    {
        if (!this._idlePending)
        {
            return Promise.resolve();
        }
        return new Promise(resolve => {
            (this._idleResolvers || (this._idleResolvers = [])).push(resolve);
        });
    },
    /**
     * Resolves once no component has a deferred init() sequence pending:
     * scheduled, waiting on its subscribed stores (up to subscribeTimeout),
     * or running through the afterInit hook and the work an async init()
     * awaits. Resolves immediately when none
     * is pending. An init scheduled from inside another init() is covered,
     * since it is counted before the outer one finishes. Separate from
     * whenIdle(), which covers the scan and chunked late registrations; on
     * page load, await whenIdle() and then this.
     *
     * @returns {Promise<void>}
     */
    whenInitialized()
    {
        // A component mounted by markup alone is counted when the observer's
        // callback runs, a microtask after the change; take its records now.
        const observer = this._mutationObserver;
        if (observer)
        {
            const records = observer.takeRecords();
            if (records.length) this._onMutations(records);
        }
        if (!this._initsPending)
        {
            return Promise.resolve();
        }
        return new Promise(resolve => {
            (this._initResolvers || (this._initResolvers = [])).push(resolve);
        });
    },
    /**
     * One deferred init sequence finished (or was skipped): count it down,
     * and resolve the whenInitialized() waiters at 0.
     * @private
     */
    _initDone()
    {
        if (--this._initsPending === 0 && this._initResolvers)
        {
            const resolvers = this._initResolvers;
            this._initResolvers = null;
            for (let i = 0; i < resolvers.length; i++) resolvers[i]();
        }
    },
    /**
     * Count a piece of deferred work toward whenIdle(). When the count
     * returns to zero every waiter is resolved and `wildflower:idle` fires.
     * A rejected promise is logged and still counted as finished, so a
     * failure inside one chunk cannot leave whenIdle() hanging.
     * @param {Promise} promise
     * @returns {Promise}
     * @private
     */
    _trackIdle(promise)
    {
        this._idlePending = (this._idlePending || 0) + 1;
        const done = () => {
            this._idlePending--;
            if (this._idlePending === 0)
            {
                const resolvers = this._idleResolvers || [];
                this._idleResolvers = [];
                resolvers.forEach(resolve => resolve());
                document.dispatchEvent(new CustomEvent('wildflower:idle', {
                    bubbles: true,
                    detail: { instance: this }
                }));
            }
        };
        return promise.then(done, error => {
            this._log('error', 'Deferred initialization failed:', error);
            done();
        });
    },
    _ensureContextSystem()
    {
        if (this._contextSystemInitialized)
        {
            return;
        }

        this._contextRecords = new ContextRecords(this);
        this._contextSystemInitialized = true;
    },
// EVENT SYSTEM INITIALIZATION
    _initializeEventHandling()
    {
        this._setupFormHandling();
    },
// FORM HANDLING INITIALIZATION
    _setupFormHandling()
    {

        // Form submission handling
        document.addEventListener('submit', this._handleFormSubmit.bind(this), true);


        // Input change handling for automatic state sync
        document.addEventListener('input', this._handleInputChange.bind(this), true);
        document.addEventListener('change', this._handleInputChange.bind(this), true);
        // Blur handling for data-model-lazy (capture phase since blur doesn't bubble)
        document.addEventListener('blur', this._handleInputChange.bind(this), true);
        // Blur validation for forms with data-validate-on including "blur"
        const boundValidationBlur = this._handleValidationBlur.bind(this);
        document.addEventListener('focusout', boundValidationBlur, true);
        // Also validate on change; clears errors immediately for selects, checkboxes, radios
        document.addEventListener('change', boundValidationBlur, true);

        if (__DEV__) {
            for (const type of ['click', 'input', 'change', 'submit']) {
                document.addEventListener(type, event => warnUnregisteredUse(this, event), true);
            }
        }
    },
};

/**
 * List contexts (list renderer only). Spread into ListSharedMethods, so the
 * tiers without lists (nano, mini-pool) do not ship them.
 */
export const ListContextMethods = {
// GLOBAL EVENT BINDING
    _createListContext(path, data, componentInstance, parentContext = null, itemIndex = undefined, register = true)
    {
        // Ensure the records factory (id generator) is initialized
        this._ensureContextSystem();

        // Build the list context as a PLAIN object. A list context is only ever
        // reached via element._listContext / instance._listContexts, and
        // _listContextMethods below provide everything it needs. Top-level lists
        // have no parent list (parent === null); _propagateToParent only acts when
        // the parent is itself a list, so a null parent is correct here.
        // Only pass itemIndex for nested lists (when parentContext exists and itemIndex is a number)
        const parentIndex = (parentContext && typeof itemIndex === 'number') ? itemIndex : undefined;
        const parent = parentContext || null;
        // Unique id (nested form encodes parent + index)
        const baseId = this._contextRecords._generateContextId(path, { type: 'list' });
        const id = (parent?.id && parentIndex !== undefined)
            ? `${parent.id}[${parentIndex}]:${path}:${baseId}`
            : baseId;
        const context = Object.assign({
            id,
            path,
            parent,
            children: new Map(),
            data: Array.isArray(data) ? data : [],
            element: null,
            componentInstance,
            // Framework instance reference so _listContextMethods can avoid window.wildflower
            _wf: this,
            type: 'list'
        }, this._listContextMethods);
        if (parentIndex !== undefined) context._parentIndex = parentIndex;

        // Store reference in component instance for lookup
        if (!componentInstance._listContexts)
        {
            componentInstance._listContexts = new Map();
        }

        // Store context by path for easy lookup
        // UNIFIED APPROACH: Use unique key for nested contexts to prevent collision
        let contextKey = path;
        if (parentContext && itemIndex != null) {
            // For nested lists, create unique key using parent path and item index
            contextKey = `${parentContext.path}[${itemIndex}].${path}`;
        }
        // register=false: a second top-level list over the same path keeps
        // its own context and leaves the path's entry with the first.
        if (register) componentInstance._listContexts.set(contextKey, context);

        // Ensure parent-child relationship is correctly established
        if (parentContext && context._parentIndex === undefined)
        {
            context._parentIndex = parentContext.children.size;
            parentContext.children.set(context._parentIndex, context);
        }

        return context;
    },
    _listContextMethods: {
        // Get item at a specific index
        getItemData(index)
        {
            if (!this.data || !Array.isArray(this.data) || index >= this.data.length)
            {
                return null;
            }
            return this.data[index];
        },

        createChildContext(index, childPath)
        {
            // Get the parent item data
            const parentItem = this.getItemData(index);
            if (!parentItem)
            {
                return null;
            }

            // Get child data array from parent item
            const childData = parentItem[childPath];
            if (!Array.isArray(childData))
            {
                return null;
            }

            // Create new context with explicit parent-child relationship
            const childContext = this._wf._createListContext(
                childPath,
                childData,
                this.componentInstance,
                this,  // Pass this context as parent
                index  // Pass item index for unique key generation
            );

            // Store explicit parent-child relationship
            childContext._parentIndex = index;

            // Store in parent's children map
            if (!this.children)
            {
                this.children = new Map();
            }
            this.children.set(index, childContext);
            return childContext;
        },

        _propagateToParent(newData)
        {
            if (!this.parent || this.parent.type !== 'list' || this._parentIndex === undefined)
            {
                return false;
            }

            try
            {
                // Get parent data using resolveData for reliability
                const parentData = this.parent.resolveData();

                if (Array.isArray(parentData) && this._parentIndex < parentData.length)
                {
                    // Create immutable copies
                    const updatedParentData = [...parentData];

                    // Copy the parent item to modify
                    updatedParentData[this._parentIndex] = {
                        ...updatedParentData[this._parentIndex]
                    };

                    // Update the nested property
                    updatedParentData[this._parentIndex][this.path] = newData;

                    // Update parent context recursively
                    this.parent.updateData(updatedParentData);
                    return true;
                }
            } catch (e)
            {
                if (__DEV__) wfWarn(`Failed to propagate nested list update: ${e.message}`);
            }

            return false;
        },

        // Update context with new data
        updateData(newData)
        {
            if (!Array.isArray(newData)) return false;

            // Check if data has actually changed using shallow equality (fast!)
            const oldData = this.data || [];
            let hasChanged = false;

            // CRITICAL OPTIMIZATION: For direct mutations (splice, push, etc.),
            // oldData === newData (same array reference). Skip expensive comparison!
            if (oldData === newData) {
                // Same reference means direct mutation - always consider changed
                hasChanged = true;
            }
            else if (oldData.length !== newData.length)
            {
                hasChanged = true;
            }
            else
            {
                // Shallow equality check - compare item references (immutable case)
                for (let i = 0; i < oldData.length; i++)
                {
                    if (oldData[i] !== newData[i])
                    {
                        hasChanged = true;
                        break;
                    }
                }
            }

            if (hasChanged)
            {
                this.data = newData;

                if (this.parent && this.parent.type === 'list' &&
                    this._parentIndex !== undefined && this.path)
                {
                    this._propagateToParent(newData);
                }

                if (this.componentInstance)
                {
                    if (!this._wf._componentsToUpdate)
                    {
                        this._wf._componentsToUpdate = new Set();
                    }
                    this._wf._componentsToUpdate.add(this.componentInstance.id);

                    // Schedule render
                    this._wf._scheduleRender();
                }
            }

            return hasChanged;
        },

        getFullPath()
        {

            if (!this.parent || this.parent.type === 'root')
            {
                return this.path;
            }

            // For nested contexts, construct the full path
            const parentPath = this.parent.getFullPath();

            if (this.type === 'list' && this._parentIndex !== undefined)
            {
                return parentPath ? `${parentPath}[${this._parentIndex}].${this.path}` : `${this.path}`;
            } else if (this.type === 'item' && this._parentIndex !== undefined)
            {
                return parentPath ? `${parentPath}[${this._parentIndex}]` : `${this.path}`;
            } else if (this.type === 'action' && this._parentIndex !== undefined)
            {
                return parentPath ? `${parentPath}[${this._parentIndex}].${this.path}` : `${this.path}`;
            }

            return parentPath ? `${parentPath}.${this.path}` : this.path;
        },

        resolveData()
        {
            // For top-level lists, get data directly from component state
            if (!this.parent || this.parent.type === 'root')
            {
                if (this.componentInstance)
                {
                    // Normalize $store.path shorthand to external() before processing
                    const wf = this._wf;
                    const normalizedPath = this.path.includes('$') && wf && wf._normalizeStoreShorthands
                        ? wf._normalizeStoreShorthands(this.path)
                        : this.path;

                    // A computed: path (dotted or not) reads through getValue
                    // below, without the prefix: computed:a.b reads a.b.
                    if (normalizedPath.includes('external('))
                    {
                        // Handle external() expressions for store data
                        if (wf && wf._getExternalFn) {
                            try {
                                const result = wf.evaluateExpression(normalizedPath, this.componentInstance.state, {
                                    cacheKey: 'listResolve',
                                    additionalContext: { external: wf._getExternalFn(this.componentInstance) }
                                });
                                return Array.isArray(result) ? result : [];
                            } catch (error) {
                                if (__DEV__) console.warn(`Error evaluating external list path "${normalizedPath}":`, error);
                                return Array.isArray(this.data) ? this.data : [];
                            }
                        }
                        return Array.isArray(this.data) ? this.data : [];
                    } else
                    {
                        return this.componentInstance.stateManager.getValue(
                            normalizedPath.startsWith('computed:') ? normalizedPath.slice(9) : normalizedPath);
                    }
                }
            }
            // For nested lists, resolve through parent context
            else
            {
                // Make sure we get fresh data from parent context
                const parentData = this.parent.resolveData();

                if (Array.isArray(parentData) && this._parentIndex !== undefined)
                {
                    const parentItem = parentData[this._parentIndex];
                    if (parentItem && typeof parentItem === 'object')
                    {
                        // If parent item has an own field of that name, use it
                        const nestedList = parentItem[this.path];
                        if (Array.isArray(nestedList)) return nestedList;

                        // Otherwise evaluate the path as an item-level computed
                        // on the parent item's shape, so nested lists whose
                        // source is a computed (not a stored field) resolve
                        // the same array here as during rendering.
                        const wf = this._wf;
                        if (wf && wf._resolveRawBinding)
                        {
                            try
                            {
                                const scope = {
                                    componentState: this.componentInstance?.state || {},
                                    componentInstance: this.componentInstance,
                                    itemIndex: this._parentIndex,
                                    listLength: parentData.length,
                                    listContext: this.parent,
                                    propsData: this.componentInstance?._propsData
                                };
                                const computed = wf._resolveRawBinding(this.path, parentItem, scope);
                                if (Array.isArray(computed)) return computed;
                            } catch (e)
                            {
                                if (__DEV__) wfWarn(`Failed to evaluate item-level computed for nested list "${this.path}": ${e.message}`);
                            }
                        }

                        return [];
                    }
                }
            }

            // Return the cached data as fallback
            return Array.isArray(this.data) ? this.data : [];
        }
    },
};

/**
 * Methods to be mixed into WildflowerJS.prototype
 */
export const FrameworkInitMethods = {
    ...FrameworkInitHead,

// TEMPLATE DISCOVERY AND PROCESSING
    /**
     * Find all HTML5 templates in the document and cache them
     * @private
     */
    _initializeTemplates()
    {
        const listSel = this._attrSelector('list');
        const compSel = this._attrSelector('component');
        const listKeyFor = (listEl, fallbackType) => {
            if (listEl._wfTplKey !== undefined) return listEl._wfTplKey;
            const listName = this._getAttr(listEl, 'list');
            const compEl = listEl.closest(compSel);
            const type = (compEl && this._getAttr(compEl, 'component')) || fallbackType;
            const parentList = listEl.parentElement && listEl.parentElement.closest(listSel);
            const key = (parentList && parentList.closest(compSel) === compEl)
                ? `${listKeyFor(parentList)}>${listName}${listTemplateId(listEl)}`
                : (type ? `${type}:${listName}` : listName) + listTemplateId(listEl);
            listEl._wfTplKey = key;
            return key;
        };
        // Give every nested list inside a template its own template id
        // (data-wftpl), before the content is extracted: the rows cloned from
        // it then carry the id and never hash (see _listTemplateKey). Each
        // level is stamped before the levels inside it.
        const stampNested = (tpl) => {
            const content = tpl.content;
            if (!content) return;
            content.querySelectorAll(listSel).forEach(nested => {
                listTemplateId(nested);
                const kids = nested.children;
                for (let i = 0; i < kids.length; i++) {
                    if (kids[i].localName === 'template') stampNested(kids[i]);
                }
            });
        };
        // Find all HTML5 template elements
        this.root.querySelectorAll('template').forEach(template =>
        {
            // Determine component type based on template
            let componentType = this._getAttr(template, 'component');

            // Check if it's a list template
            const listElement = template.closest(this._attrSelector('list'));
            const isList = !!listElement;

            // For list templates, compile and cache for performance
            // SKIP: Configurable template references (data-use-template) - these are resolved dynamically
            // when the component instance exists and should not be cached as empty templates
            // Only the list renderer reads these caches, so a tier without
            // lists skips the compile and keying.
            const isConfigurableTemplateRef = this._hasAttr(template, 'use-template');
            if (__FEATURE_LISTS__ && isList && listElement && !isConfigurableTemplateRef)
            {
                const listName = this._getAttr(listElement, 'list');

                // COMPILE TEMPLATE: Extract binding metadata at initialization
                // The same key the list renderer derives (_listTemplateKey):
                // `component:path` plus a hash of the list's template markup
                // for a top-level list, `parentKey>path` for a list inside
                // another list's rows (server-rendered rows carry those in
                // the light DOM). Kept on the element; a polymorphic list's
                // several templates share its one key.
                const compilationKey = listKeyFor(listElement, componentType);
                stampNested(template);

                // Store reference using composite key (no need to clone - HTML5 templates stay in DOM)
                this._templateCache.lists.set(compilationKey, template);
                if (!this._templateCache.compiled.has(compilationKey)) {
                    const compiledMetadata = this._compileTemplate(template, listName);
                    if (compiledMetadata) {
                        this._templateCache.compiled.set(compilationKey, compiledMetadata);
                    }
                }

                // EXTRACT TEMPLATE CONTENT: Store extracted content for fast cloning
                if (!this._templateCache.extracted.has(compilationKey)) {
                    const extractedContent = this._extractTemplateContent(template);
                    this._templateCache.extracted.set(compilationKey, extractedContent);
                }
            }
        });
    }
};
