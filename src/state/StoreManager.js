// ═══════════════════════════════════════════════════════════════════════════════════════
// ES6 MODULE IMPORTS
// ═══════════════════════════════════════════════════════════════════════════════════════

import { WF_ERRORS, objectUtils, wfError, definitionSignature, validateEntityDefinition, warnDefinitionCollisions, PENDING_BINDING, PENDING_STORE_WATCH } from '../core/wfUtils.js';

// Non-function definition keys the store factory actually consumes
// (validateEntityDefinition allowlist — keep in sync with createStoreComponent).
const STORE_CONTRACT_KEYS = ['state', 'computed', 'subscribe', 'storageKey', 'autoSave', 'pools', 'watch'];
import { createStateManager } from './createStateManager.js';
import { reactive as rgReactive, isTracking } from './reactive-graph/core.js';
import { createContextProxy, patchSelfReferences, warnCollisions, RAW_TARGET } from './ContextProxy.js';

// One graph source per entity name (a store, a plugin, a query's store, a
// component). A lookup that finds no entity reads its source, so whatever was
// running (a component's render effect, a list's effect, a computed) depends
// on the arrival; _resolvePendingStoreDependencies writes it when the entity
// registers, and exactly those run again. A lookup that hits never reads it.
const arrivals = rgReactive({});
let arrivalSeq = 0;
// The names a lookup has missed and that have not arrived since. A name is
// kept only for a lookup made by something that can run again, an effect or
// a computed: a lookup from ordinary code has nothing waiting on the arrival.
const missed = new Set();
export const entityMissed = (name) => { if (isTracking()) { missed.add(name); void arrivals[name]; } };
// A component instance is ready under its name. Components mount far more
// often than anything waits for one, so the arrival runs only for a name
// that something missed.
export const componentArrived = (storeManager, name) => {
    if (missed.has(name)) storeManager._resolvePendingStoreDependencies(name);
};

// WF-524 (dev-only): a $name reference found a component of that name while a
// store or query has the same name, so the component is read and the store or
// query is not. A lookup that finds a component records the name with the
// store count it checked against, and checks again when the count changes; a
// store registered under a recorded name while that component exists warns at
// once, as no lookup may follow. Warned once per name.
const _shadowChecked = /*#__PURE__*/ new Map();
const _shadowWarned = /*#__PURE__*/ new Set();
function warnShadow(name) {
    if (_shadowWarned.has(name)) return;
    _shadowWarned.add(name);
    wfError(WF_ERRORS.NAME_SHADOWS_STORE, {
        warn: true,
        context: `$${name} (or external('${name}', …)) reads the component "${name}"; a store or data-query is also named "${name}" and is not read`,
        suggestion: `Give the component another name (data-component="${name}-page") or rename the store or query. To read the component's state, rename the store or query.`
    });
}
export function nameShadowsStoreAtLookup(storeManager, name) {
    const size = storeManager && storeManager._virtualComponents ? storeManager._virtualComponents.size : 0;
    if (_shadowChecked.get(name) === size) return;
    _shadowChecked.set(name, size);
    if (size && storeManager.getStoreComponentByName(name)) warnShadow(name);
}
function nameShadowsStoreAtRegister(storeManager, instanceName) {
    const name = instanceName.replace(/^store-/, '');
    if (!_shadowChecked.has(name) || !storeManager.framework.getComponentsByType(name).length) return;
    _shadowChecked.set(name, storeManager._virtualComponents.size);
    warnShadow(name);
}

/**
 * ═══════════════════════════════════════════════════════════════════════════════════════
 * STORE MANAGER - Global State Management System
 * ═══════════════════════════════════════════════════════════════════════════════════════
 *
 * StoreManager provides global, component-independent state management for WildflowerJS.
 * Stores are reactive data containers that can be accessed from any component via
 * the `external()` method or direct store access.
 *
 * ARCHITECTURE:
 *
 * ┌─────────────────────────────────────────────────────────────────────────────────────┐
 * │                              StoreManager                                            │
 * │  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────────────────────────┐ │
 * │  │  _namedStores   │  │_virtualComponents│  │      Store Instance                 │ │
 * │  │  Map<name,store>│  │ Map<id,instance> │  │  ┌─────────┐  ┌───────────────┐   │ │
 * │  └─────────────────┘  └─────────────────┘  │  │  state  │  │ stateManager  │   │ │
 * │                                             │  └─────────┘  └───────────────┘   │ │
 * │                                             │  ┌─────────┐  ┌───────────────┐   │ │
 * │                                             │  │ context │  │   actions     │   │ │
 * │                                             │  └─────────┘  └───────────────┘   │ │
 * │                                             └─────────────────────────────────────┘ │
 * └─────────────────────────────────────────────────────────────────────────────────────┘
 *
 * STORE TYPES:
 * 1. **Named Stores** - Created via `wildflower.store(name, config)`, accessed by name
 * 2. **Store Components** - Lower-level store instances with full component lifecycle
 *
 * STORE CONTEXT API:
 * - `state` - Reactive state object (Proxy-wrapped, use state.prop to get/set)
 * - `update(pathOrObj, value?)` - Bulk update
 * - `reset()` - Reset to initial state
 * - `subscribe(path, callback, options)` - Watch for changes
 * - `isReady()` - Check if store is initialized
 * - `waitForReady()` - Promise that resolves when ready
 *
 * USAGE PATTERNS:
 *
 * @example
 * // Create a store
 * wildflower.store('user', {
 *   state: {
 *     profile: null,
 *     isLoggedIn: false
 *   },
 *   computed: {
 *     displayName() {
 *       return this.profile?.name || 'Guest';
 *     }
 *   },
 *   async login(credentials) {
 *     const response = await api.login(credentials);
 *     this.profile = response.user;
 *     this.isLoggedIn = true;
 *   },
 *   logout() {
 *     this.profile = null;
 *     this.isLoggedIn = false;
 *   }
 * });
 *
 * @example
 * // Access from component
 * wildflower.component('user-badge', {
 *   computed: {
 *     userName() {
 *       return this.external('user', 'computed:displayName');
 *     }
 *   }
 * });
 *
 * @example
 * // Subscribe to changes
 * const store = wildflower.getStore('user');
 * const unsubscribe = store.subscribe('isLoggedIn', (newVal, oldVal) => {
 *   console.log('Login state changed:', newVal);
 * }, { immediate: true });
 *
 * DESIGN DECISIONS:
 * - Stores use the same ReactiveStateManager as components (unified reactivity)
 * - `_internal.ready` flag ensures stores are fully initialized before use
 * - Actions are bound to store context, enabling `this.state` access
 * - Subscriptions support path-based filtering and immediate execution
 *
 * ═══════════════════════════════════════════════════════════════════════════════════════
 */
export class StoreManager {
    /**
     * Create a new StoreManager instance.
     *
     * @param {WildflowerJS} framework - The main framework instance
     */
    constructor(framework) {
        /** @type {WildflowerJS} Reference to the main framework */
        this.framework = framework;

        /** @type {Map<string, Object>} Named stores by name */
        this._namedStores = new Map();

        /** @type {Map<string, Object>} Store component instances by ID */
        this._virtualComponents = new Map();

        /**
         * Pending store dependencies - tracks components waiting for stores to be created.
         * Map<storeName, Set<"componentId|computedName">>
         *
         * When a component's computed property calls external('storeName') before that store
         * exists, we register the dependency here. When store() is called, we
         * re-evaluate those computed properties to trigger reactive updates.
         */
        this._pendingStoreDependencies = new Map();
    }

    // =========================================================================
    // PENDING STORE DEPENDENCIES
    // =========================================================================
    // These methods handle the case where a component's computed property
    // references a store via external() before the store exists.

    /**
     * Register a pending dependency on a store that doesn't exist yet.
     * Called from external() when a store lookup fails.
     *
     * @param {string} storeName - Name of the store being waited for
     * @param {string} componentId - ID of the component that needs the store
     * @param {string} computedName - Name of the computed property that needs re-evaluation
     */
    registerPendingStoreDependency(storeName, componentId, computedName) {
        // Kept whoever is asking: the entry below waits on the arrival.
        missed.add(storeName);
        void arrivals[storeName];
        if (!this._pendingStoreDependencies.has(storeName)) {
            this._pendingStoreDependencies.set(storeName, new Set());
        }

        // Composite string key for Set deduplication.
        this._pendingStoreDependencies.get(storeName).add(`${componentId}|${computedName}`);
    }

    /**
     * Re-evaluate a component's cached work after an entity it referenced
     * finally registered. Its computed caches were filled with the misses
     * (external() returns null for an absent entity), so they are dropped
     * rather than merely marked dirty. A list the component has mounted is
     * left as it is: the effects in it that missed the entity read its
     * arrival source (entityMissed) and run again by themselves, so its rows
     * stay the same nodes, with what was typed or focused in them.
     *
     * Shared by the deferred-subscribe path and the pending-binding path: the
     * two arrive for different reasons and need identical recovery.
     *
     * @param {Object} instance - The component instance to wake
     * @private
     */
    _wakeComponentForLateEntity(instance) {
        if (!instance || !instance.stateManager) return;
        // Invalidate ALL computeds so they re-evaluate with the now-available store,
        // and re-evaluate the observed ones now, so what follows them (a watch:,
        // a subscribe(), a binding elsewhere) hears the store and its later changes.
        // The arrival is a real input change, not a nudge: an async computed whose
        // request is running relaunches, since that request ran without the store.
        const sm = instance.stateManager;
        if (sm._invalidateCachedComputed) {
            for (const name of sm.getComputedPropertyNames()) sm._invalidateCachedComputed(name, true);
            sm._reevaluateObserved();
        }
        // A mounted list reads its array again, in place (the reconciler
        // keeps its rows by key). A list not mounted yet (server rows adopted
        // and waiting, or no data until now) renders with the entity there.
        if (__FEATURE_LISTS__ && instance.element && this.framework._renderList) {
            const listEls = instance.element.querySelectorAll('[data-list],[data-wf-list]');
            for (const listEl of listEls) {
                // A server-rendered list waiting on a late-declared query keeps
                // its server rows: the query's drain adopts them into the new
                // store, then renders the list (_queryDrainLate).
                if (__FEATURE_QUERY__ && this.framework._queryLateSSRWaiting && this.framework._queryLateSSRWaiting(listEl)) continue;
                if (listEl._mapArrayInitialized) {
                    if (listEl._refreshMapArray) listEl._refreshMapArray();
                    continue;
                }
                const ctx = listEl._listContext;
                if (ctx) {
                    this.framework._renderList(listEl, null, ctx, instance);
                }
            }
        }
    }

    /**
     * Resolve pending dependencies when a store is created.
     * Re-evaluates computed properties and triggers list re-renders.
     *
     * @param {string} storeName - Name of the store that was just created
     */
    _resolvePendingStoreDependencies(storeName) {
        // Every effect and computed that missed this name runs again.
        missed.delete(storeName);
        arrivals[storeName] = ++arrivalSeq;
        const pendingSet = this._pendingStoreDependencies.get(storeName);
        if (!pendingSet || pendingSet.size === 0) {
            return;
        }

        // Process each pending dependency
        pendingSet.forEach(dedupKey => {
            const sepIdx = dedupKey.indexOf('|');
            const componentId = dedupKey.slice(0, sepIdx);
            const computedName = dedupKey.slice(sepIdx + 1);

            // Get the component instance
            const instance = this.framework.componentInstances.get(componentId);
            if (!instance) {
                return; // Component no longer exists
            }

            // Deferred subscribe: set up path subscriptions that failed at init time
            if (computedName === '_subscribe_' && instance.definition?.subscribe) {
                const parsed = this._parseSubscribeDeclaration(instance.definition.subscribe);
                const paths = parsed[storeName];
                if (paths) {
                    const pathsArray = Array.isArray(paths) ? paths : [paths];
                    for (const path of pathsArray) {
                        if (path) {
                            const success = this.subscribePath(storeName, path, instance);
                            if (success) {
                                instance._storeSubscriptions = instance._storeSubscriptions || [];
                                instance._storeSubscriptions.push({ storeName, path });
                            }
                        }
                    }
                }
                // PROD PARITY: complete the entity-dependent registration that
                // _setupStoreSubscriptions deferred because the store didn't
                // exist yet (see the matching registration there — dev builds
                // masked this via the dev-only computed-tracking marker).
                // A component's only: a store's _setupStoreSubscriptions makes
                // neither this registration nor the query activation below.
                const subTarget = this.framework._externalFindTarget
                    ? this.framework._externalFindTarget(storeName) : null;
                if (!instance.isVirtual && subTarget && subTarget.id && this.framework._registerEntityDependent) {
                    this.framework._registerEntityDependent(subTarget.id, componentId);
                }
                // The same observer edge _setupStoreSubscriptions adds when the
                // query already exists: without it a late query never fetches.
                const fw = this.framework;
                if (__FEATURE_QUERY__ && !instance.isVirtual && fw._queryControllers && fw._queryControllers.has(storeName)) {
                    const qc = fw._queryControllers.get(storeName);
                    if (instance.element) fw._queryObserve(qc, instance.element);
                    fw._queryActivate(qc);
                }
                this._wakeComponentForLateEntity(instance);
            }

            // A binding that referenced this entity before it existed. There is
            // no computed to re-evaluate; the bindings themselves are what went
            // stale, so the component gets the same wake a deferred subscribe
            // gets. The render-effect re-run below covers the non-list bindings.
            if (computedName === PENDING_BINDING) {
                // A query counts as observed once a shorthand binding that
                // reads it is evaluated. This binding was evaluated before
                // the query existed, and a record in a list row is not
                // evaluated again, so the query is marked as observed here.
                if (__FEATURE_QUERY__ && this.framework._queryTouchByShorthand) {
                    this.framework._queryTouchByShorthand(storeName);
                }
                this._wakeComponentForLateEntity(instance);
            }

            // 'store:' watchers left behind when this name was unregistered
            // (see _queueReattach) attach to the new store.
            if (computedName === PENDING_STORE_WATCH && instance._storeWatchPending) {
                const waiting = instance._storeWatchPending;
                instance._storeWatchPending = waiting.filter((s) => s.storeName !== storeName);
                for (const s of waiting) {
                    if (s.storeName === storeName) this.framework._setupStoreWatcher(instance, s.fullPath, s.handler, false);
                }
            }

            // Re-evaluate the computed property to get fresh data
            if (computedName && instance.stateManager) {
                try {
                    // Invalidate the cached computed value so it will be re-evaluated,
                    // at once if something observes it, the arrival counting as a
                    // real input change (see _wakeComponentForLateEntity)
                    if (instance.stateManager._invalidateCachedComputed) {
                        instance.stateManager._invalidateCachedComputed(computedName, true);
                        instance.stateManager._reevaluateObserved(computedName);
                    }

                    // Re-run the render effect so it picks up the new store value
                    const effect = instance._renderEffect?._effect;
                    if (effect && !effect.disposed) {
                        effect.dirty = true;
                        instance.stateManager._runEffect(effect);
                    }
                } catch (error) {
                    if (__DEV__) console.warn(`[StoreManager] Error resolving pending dependency for ${computedName}:`, error);
                }
            }
        });

        // Clear the pending dependencies for this store
        this._pendingStoreDependencies.delete(storeName);
    }

    /**
     * Remove all pending dependencies for a component that's being destroyed.
     * Called from component cleanup.
     *
     * @param {string} componentId - ID of the component being destroyed
     */
    removePendingDependencies(componentId) {
        this._pendingStoreDependencies.forEach((pendingSet, storeName) => {
            const toRemove = [];

            pendingSet.forEach(dedupKey => {
                const keyComponentId = dedupKey.split('|')[0];
                if (keyComponentId === componentId) {
                    toRemove.push(dedupKey);
                }
            });

            toRemove.forEach(key => pendingSet.delete(key));

            // Clean up empty sets
            if (pendingSet.size === 0) {
                this._pendingStoreDependencies.delete(storeName);
            }
        });
    }

    /**
     * Creates a store component (previously known as a virtual component)
     *
     * UNIFIED ENTITY SYSTEM:
     * Stores now use the same patterns as components:
     * - Uses _createBaseEntityContext() for shared context creation
     * - Uses _bindEntityMethods() to bind methods BEFORE init()
     * - Uses _handleEntityStateChange() for unified state change notification
     * - Bidirectional context reference for proper dependency tracking
     *
     * @param {string} name - The name of the store component
     * @param {Object} definition - The component definition with state and computed properties
     * @returns {Object} The created store component instance
     */
    createStoreComponent(name, definition) {
        // Validate inputs
        if (!name || typeof name !== 'string') {
            this.framework._error(WF_ERRORS.STORE_NAME_INVALID, {
                ...(__DEV__ && { suggestion: 'Provide a string name as the first argument to store()' })
            });
            return null;
        }

        if (!definition || typeof definition !== 'object') {
            this.framework._error(WF_ERRORS.STORE_DEF_INVALID, {
                ...(__DEV__ && { context: name, suggestion: 'Provide an object with state and optional computed properties' })
            });
            return null;
        }

        // Create a unique ID for this component instance
        const instanceId = this._generateInstanceId(name);

        try {
            // Create ReactiveStateManager with UNIFIED state change handler
            // Support storageKey and autoSave for localStorage persistence (like components)
            const stateManager = createStateManager({
                onStateChange: (path, newValue, oldValue) => {
                    // Use unified entity state change handler
                    this.framework._handleEntityStateChange(instanceId, path, newValue, oldValue);
                },
                wf: this.framework,
                component: {id: instanceId, name: name, isVirtual: true},
                storageKey: definition.storageKey || null,
                autoSave: definition.autoSave || false
            });

            // Create state from definition
            const state = stateManager.createState(definition.state || {});

            // Create context using unified base entity context factory
            const rawContext = this.framework._createBaseEntityContext(
                instanceId,
                state,
                stateManager,
                { type: 'store' }
            );

            // Add store-specific context properties
            rawContext.framework = this.framework;

            // Add stores container for subscribe: {} support (like components)
            // This enables store-to-store communication via this.stores.otherStore
            rawContext.stores = {};

            // Add reset method (store-specific)
            rawContext.reset = function() {
                const initialState = definition.state || {};

                // Clear current state (except internal properties)
                Object.keys(state).forEach(key => {
                    if (key !== '_internal') {
                        delete state[key];
                    }
                });

                // Add initial state values
                Object.entries(initialState).forEach(([key, value]) => {
                    if (key !== '_internal') {
                        state[key] = objectUtils.deepClone(value);
                    }
                });

                // Back to the definition, and the definition's pools are empty
                // (onClear fires). init() is not re-run, for state or pools.
                const pools = context.pools;
                if (pools) for (const poolName in pools) pools[poolName].clear();

                return this;
            };

            // Wrap context with unified context proxy for shorthand access
            const context = createContextProxy(rawContext, stateManager);
            patchSelfReferences(rawContext, context, stateManager);
            if (__DEV__) warnCollisions(stateManager, name, definition.computed);

            // BIND METHODS BEFORE INIT
            // This ensures methods are available in init()
            this.framework._bindEntityMethods(definition, context);

            // Attach teardown lifecycle hooks explicitly. _bindEntityMethods
            // deliberately skips lifecycle names (framework-driven, not
            // user-callable actions), and unlike components — whose
            // _bindMethods copies every definition function onto the context —
            // nothing else attached them for stores. destroyComponent's
            // `context.destroy` / _callBeforeDestroyHook's
            // `context.beforeDestroy` checks therefore found nothing, and
            // store teardown silently skipped user cleanup: intervals started
            // in init() leaked as zombies on every unregister (the docs
            // Store Lifecycle demo's exact bug). Bound to the proxied context
            // so `this` resolves state/computed/methods like every other hook.
            if (typeof definition.beforeDestroy === 'function') {
                rawContext.beforeDestroy = function() {
                    return definition.beforeDestroy.call(context);
                };
            }
            if (typeof definition.destroy === 'function') {
                rawContext.destroy = function() {
                    return definition.destroy.call(context);
                };
            }

            // Add computed properties: bind to context but let errors propagate
            // so ComputedPropertyManager can set the ERRORED sentinel for caching
            if (definition.computed && Object.keys(definition.computed).length > 0) {
                const boundComputedProps = {};
                const framework = this.framework;
                Object.entries(definition.computed).forEach(([propName, fn]) => {
                    // The author's exception is reported (onError handlers,
                    // else the console, in every build) and re-thrown, so the
                    // graph still caches the errored state.
                    const wrapped = function() {
                        try {
                            return fn.call(context);
                        } catch (error) {
                            framework._handleError(`Error in store '${name}' computed '${propName}'`, error,
                                framework.componentInstances.get(instanceId) || null, { lifecycle: 'computed', computedName: propName });
                            throw error;
                        }
                    };
                    // Expose the original user function so computed analysis can
                    // inspect the real body, not this call wrapper (whose
                    // `fn.call(...)` would otherwise read as a function call).
                    wrapped._wfOriginalFn = fn;
                    boundComputedProps[propName] = wrapped;
                });

                stateManager.addComputed(boundComputedProps);
            }

            // Create the component instance
            const instance = {
                id: instanceId,
                name,
                state,
                stateManager,
                definition,
                context,
                isVirtual: true,
                // Path-based subscription system for declarative subscribe: {} feature
                _pathSubscribers: new Map(),  // Map<path, Set<componentInstance>>
                _hasPathSubscribers: false    // V8 optimization flag for fast skip
            };

            // Store the instance in framework components
            this.framework.componentInstances.set(instanceId, instance);

            // Store in our local map
            this._virtualComponents.set(instanceId, instance);
            if (__DEV__) nameShadowsStoreAtRegister(this, name);

            // Pools: a store has no DOM, so its pools are data only (the same
            // pool handle a component gets, without the rendering half). Set up
            // before init() so init can populate them. Guarded: the pool module
            // is absent from tiers without pools (see the tick() twin below).
            const fw = this.framework;
            if (__FEATURE_POOLS__ && fw._setupDataPools) {
                rawContext.getPool = function(poolName, options) {
                    const handle = (instance._pools && instance._pools.get(poolName)) || null;
                    if (handle && options) fw._applyPoolHooks(handle, options, instance.context);
                    return handle;
                };
            }
            if (definition.pools) {
                if (__FEATURE_POOLS__ && fw._setupDataPools) {
                    fw._setupDataPools(instance, definition.pools);
                    // Pool entities are plain objects nothing tracks, so
                    // autoSave cannot see them change; storageKey is for state.
                    if (__DEV__ && definition.storageKey) {
                        wfError(WF_ERRORS.STORE_POOLS_NOT_PERSISTED, {
                            warn: true,
                            context: `store '${name}' (storageKey '${definition.storageKey}', pools: ${Object.keys(definition.pools).map(p => `'${p}'`).join(', ')})`,
                            suggestion: 'Copy what must survive a reload into state before it is saved, and refill the pool from that state in init().'
                        });
                    }
                } else if (__DEV__) {
                    wfError(WF_ERRORS.FEATURE_NOT_IN_BUILD, {
                        warn: true,
                        context: `Store '${name}': pools are declared, but this build does not include pools (pool module excluded from this tier); this.pools has no handles`
                    });
                }
            }


            // Setup store-to-store subscriptions (subscribe: {} support)
            // This must happen BEFORE init() so this.stores is available
            this._setupStoreSubscriptions(instance);

            // watch: {} with a component's semantics, set up before init() as a
            // component's is, so a write in init() is heard.
            if (definition.watch && fw._setupWatchers) fw._setupWatchers(instance);

            // Initialize - call init hook from definition
            // Methods are NOW AVAILABLE in init() due to _bindEntityMethods above
            if (typeof definition.init === 'function') {
                try {
                    const initResult = definition.init.call(context);
                    // Capture promise if init is async (for subscribe-wait feature)
                    if (initResult && typeof initResult.then === 'function') {
                        instance._initPromise = initResult;
                    }
                } catch (error) {
                    this._reportInitError(name, instance, error);
                }
            }

            // SIGNAL PROMOTION: Eagerly evaluate computeds to discover external
            // dependencies and trigger signal promotion before any state changes fire.
            //
            // Two-pass approach:
            //   Pass 1: Evaluate ALL computeds once. This discovers which ones have
            //           external deps (reading from other stores via getStore tracking).
            //           _computedsWithExternalDeps is empty before this pass.
            //   Pass 2: Evaluate external-dep computeds a second time to trigger
            //           signal promotion (hadDeps=true on 2nd eval).
            {
                const sm = instance.stateManager;
                const computedNames = sm.getComputedPropertyNames();

                // Pass 1: discover external deps
                for (const compName of computedNames)
                {
                    try { sm.evaluateComputed(compName); } catch (e) {
                        if (__DEV__) console.warn(`[WF] Store '${name}' computed '${compName}' error during init:`, e.message);
                    }
                }

                // Pass 2: promote external-dep computeds (now discovered)
                if (sm._computedsWithExternalDeps && sm._computedsWithExternalDeps.size > 0)
                {
                    for (const compName of sm._computedsWithExternalDeps)
                    {
                        try { sm.evaluateComputed(compName); } catch (e) {
                            if (__DEV__) console.warn(`[WF] Store '${name}' computed '${compName}' error during promotion:`, e.message);
                        }
                    }
                }
            }

            // Set up: a subscription to a computed now takes its baseline when
            // it is made (see EntityHandle._wireComputedNotifiers).
            stateManager._wireComputedNotifiers();

            // Register tick lifecycle hook if defined (shared rAF loop with
            // components). Guarded: the frame loop lives in the pool module,
            // absent from tiers without pools (see ComponentLifecycle twin).
            if (typeof definition.tick === 'function') {
                const fw = this.framework;
                if (__FEATURE_POOLS__ && fw._startPoolLoop) {
                    instance._tickFn = definition.tick.bind(context);
                    if (!fw._tickableInstances) fw._tickableInstances = [];
                    fw._tickableInstances.push(instance);
                    fw._startPoolLoop();
                } else if (__DEV__) {
                    wfError(WF_ERRORS.FEATURE_NOT_IN_BUILD, {
                        warn: true,
                        context: `Store '${name}': tick() is defined, but this build does not include the frame loop (pool module excluded from this tier); tick will never run`
                    });
                }
            }

            return instance;
        } catch (error) {
            this.framework._error(WF_ERRORS.STORE_CREATE_ERROR, {
                ...(__DEV__ && { context: name, suggestion: 'Check the store definition for errors' }),
                cause: error
            });
            // A throw part way through (an arrow-function entity method in a
            // pool, say) must not leave a half-built store registered: nothing
            // could unregister it, and getStore() would return it.
            const partial = this.framework.componentInstances.get(instanceId);
            if (partial) {
                if (__FEATURE_POOLS__ && this.framework._cleanupPools) this.framework._cleanupPools(partial);
                this.framework.componentInstances.delete(instanceId);
            }
            if (this._virtualComponents) this._virtualComponents.delete(instanceId);
            // Nor a wait for a store its subscribe: names that is not registered yet.
            this.removePendingDependencies(instanceId);
            return null;
        }
    }

    /**
     * Generate a unique ID for a store component
     * @private
     */
    _generateInstanceId(componentName) {
        if (!this._instanceIdCounter) this._instanceIdCounter = 0;
        return `${componentName}-${++this._instanceIdCounter}`;
    }

    // =========================================================================
    // PATH SUBSCRIPTION SYSTEM (for subscribe: {} declarative feature)
    // =========================================================================

    /**
     * Subscribe a component instance to a store path for onStoreUpdate notifications.
     * Called from ComponentLifecycle._setupStoreSubscriptions().
     *
     * @param {string} storeName - Name of the store
     * @param {string} path - Path within the store to watch
     * @param {Object} componentInstance - The subscribing component instance
     * @returns {boolean} True if subscription was successful
     */
    subscribePath(storeName, path, componentInstance) {
        const store = this._namedStores.get(storeName);
        if (!store) {
            if (__DEV__) wfError(WF_ERRORS.STORE_NEVER_REGISTERED, { warn: true, context: `Store '${storeName}' not found for path subscription` });
            return false;
        }

        // Initialize path subscribers set if needed
        if (!store._pathSubscribers.has(path)) {
            store._pathSubscribers.set(path, new Set());
        }

        store._pathSubscribers.get(path).add(componentInstance);
        store._hasPathSubscribers = true;
        // A path naming a computed needs that computed's change notifier
        // (lazy by default), with or without the computed: prefix. Harmless
        // for a plain state path: the notifier only exists for a computed.
        if (store.stateManager?._ensureComputedNotifier) {
            store.stateManager._ensureComputedNotifier(path.startsWith('computed:') ? path.slice(9) : path);
        }
        // Invalidate the EntitySystem fast-exit cache. Without this, a store
        // whose first state-change fired before any subscriber registered
        // (e.g. the synthetic `_internal.ready` write done at end of
        // createStoreComponent) leaves _hasNotifyTargets locked at false,
        // and subsequent mutations short-circuit without dispatching to
        // path subscribers. Mirrors _registerEntityDependent's invalidation.
        store._hasNotifyTargets = true;

        // ENTITY-DEP REGISTRATION: also register the component as an entity
        // dependent of this store. The path-subscriber dispatch only fires
        // the user's onStoreUpdate(); computed dirty-marking + binding-effect
        // wakeup happens in the entity-dependent dispatch loop in
        // _handleEntityStateChange (which iterates _getEntityDependents).
        // Without this registration, mutations to a subscribed path correctly
        // call onStoreUpdate but never invalidate computeds that read that
        // path; DOM bindings stay on their stale cached values.
        //
        // Previously this happened only as a side effect of the tracking
        // proxy when a computed read store state during _evaluateComputedFull.
        // That path is unreliable: in Chrome, microtask ordering can leave
        // _currentIssue's first eval taking the early-return branch (before
        // the cross-store read), and subsequent re-evals can hit the
        // cross-store cache-hit fast path which doesn't re-track. Result was
        // the PM-demo blank-detail-pane bug on soft reload (Chrome only;
        // Firefox's timing happened to register pm consistently).
        //
        // The path-scoped invalidation gate (_entityPathAffectsDependent in
        // EntitySystem.js) checks `_storeSubscriptions` first, so this
        // registration doesn't widen the invalidation surface; only
        // mutations to subscribed paths will dirty the component's computeds.
        if (componentInstance && componentInstance.id && this.framework._registerEntityDependent) {
            this.framework._registerEntityDependent(store.id, componentInstance.id);
        }

        return true;
    }

    /**
     * Unsubscribe a component instance from a store path.
     * Called from component cleanup.
     *
     * @param {string} storeName - Name of the store
     * @param {string} path - Path within the store
     * @param {Object} componentInstance - The component to unsubscribe
     */
    unsubscribePath(storeName, path, componentInstance) {
        const store = this._namedStores.get(storeName);
        if (!store || !store._pathSubscribers) {
            return;
        }

        const subscribers = store._pathSubscribers.get(path);
        if (subscribers) {
            subscribers.delete(componentInstance);

            // Clean up empty sets
            if (subscribers.size === 0) {
                store._pathSubscribers.delete(path);
            }
        }

        // Update optimization flag
        store._hasPathSubscribers = store._pathSubscribers.size > 0;
    }

    /**
     * Get all path subscribers for a store and path.
     * Called from EntitySystem._handleEntityStateChange().
     *
     * @param {string} storeName - Name of the store
     * @param {string} path - Changed path
     * @returns {Set<Object>|null} Set of subscribed component instances, or null
     */
    getPathSubscribers(storeName, path) {
        const store = this._namedStores.get(storeName);
        if (!store || !store._hasPathSubscribers) {
            return null;
        }

        return store._pathSubscribers.get(path) || null;
    }

    /**
     * All of a store's path subscribers, keyed by path, or null when it has
     * none. EntitySystem reads it to find subscribers below a replaced object.
     *
     * @param {string} storeName - Name of the store
     * @returns {Map<string, Set<Object>>|null}
     */
    getPathSubscriberMap(storeName) {
        const store = this._namedStores.get(storeName);
        if (!store || !store._hasPathSubscribers) return null;
        return store._pathSubscribers;
    }

    /**
     * Check if a store has any path subscribers (for V8 optimization).
     *
     * @param {string} storeName - Name of the store
     * @returns {boolean} True if store has any path subscribers
     */
    hasPathSubscribers(storeName) {
        const store = this._namedStores.get(storeName);
        return store ? store._hasPathSubscribers : false;
    }

    /**
     * Unsubscribe a component from all store paths.
     * Called from component destroy cleanup.
     *
     * @param {Object} componentInstance - The component being destroyed
     */
    unsubscribeAllPaths(componentInstance) {
        // Check if component has tracked subscriptions
        if (!componentInstance._storeSubscriptions || componentInstance._storeSubscriptions.length === 0) {
            return;
        }

        // Unsubscribe from each tracked path
        for (const { storeName, path } of componentInstance._storeSubscriptions) {
            this.unsubscribePath(storeName, path, componentInstance);
        }

        // Clear the tracking array
        componentInstance._storeSubscriptions = [];
    }

    // =========================================================================
    // STORE-TO-STORE SUBSCRIPTIONS (subscribe: {} support for stores)
    // =========================================================================

    /**
     * Parse a subscribe declaration into normalized format.
     * Supports both array and object syntax:
     *   - ['store1', 'store2'] -> { store1: [], store2: [] }
     *   - { store1: ['path1'], store2: [] } -> as-is
     *
     * @param {Array|Object} subscribe - The subscribe declaration
     * @returns {Object} Normalized { storeName: [paths] } format
     * @private
     */
    _parseSubscribeDeclaration(subscribe) {
        if (!subscribe) return {};

        // Array syntax: ['store1', 'store2'] - wait only, no paths
        if (Array.isArray(subscribe)) {
            const result = {};
            for (const storeName of subscribe) {
                result[storeName] = [];
            }
            return result;
        }

        // Object syntax: { storeName: ['path1', 'path2'] }
        if (typeof subscribe === 'object') {
            return subscribe;
        }

        return {};
    }

    /**
     * Set up store-to-store subscriptions for a store instance.
     * Enables stores to use subscribe: {} and this.stores like components.
     *
     * @param {Object} instance - The store instance
     * @private
     */
    _setupStoreSubscriptions(instance) {
        const { definition, context } = instance;

        // Early exit if no subscribe declaration
        if (!definition.subscribe) {
            return;
        }

        // Parse the subscribe declaration
        const parsed = this._parseSubscribeDeclaration(definition.subscribe);

        // Initialize tracking array for cleanup on destroy
        instance._storeSubscriptions = instance._storeSubscriptions || [];

        // Track which stores this store subscribes to
        instance._subscribedStores = Object.keys(parsed);

        // Auto-inject store references into this.stores
        // Caching getter with two modes:
        //   1. During _evaluateComputedFull (tracking context set): return tracking
        //      proxy from getStore() for entity dependency registration. Don't cache.
        //   2. Outside tracking context: cache a LEAN store-read proxy that bypasses
        //      the full ContextProxy resolution chain (6 checks → 2 checks).
        //      The lean proxy only needs: computed check → direct state access.
        //      This eliminates one proxy layer from every cross-store property read.
        // Each getter is kept, so an unregister of the store it names can put it
        // back in place of a proxy cached for the discarded instance (_queueReattach).
        const self = this;
        const refs = instance._storeRefs = {};
        for (const storeName of Object.keys(parsed)) {
            const ref = refs[storeName] = {
                get() {
                    const store = self.framework.getStore(storeName);
                    if (store && !self.framework._computedTrackingContext) {
                        // Cache a lean store-read proxy. Check order optimized for
                        // computed function hot path (state/computed reads are common,
                        // method access is rare):
                        //   1. Computed check (precedence over state)
                        //   2. State via reactive proxy (1 proxy trap; hot path)
                        //   3. Methods/framework props via rawContext (cold path)
                        const sm = store.stateManager;
                        if (sm) {
                            // sm._state is itself a reactive Proxy, so wrapping it would
                            // double-proxy every cross-store read (two get traps instead of
                            // one). The lean proxy is only used outside a tracking context,
                            // where the inner proxy's tracking is a no-op, so target the RAW
                            // state object directly. Halves the per-read proxy cost (~222ns ->
                            // ~55ns, faster than Vue). (It read sm._originalState, which no
                            // state manager sets, so this has always been sm._state.)
                            const storeState = sm._state;
                            const storeComputed = sm.computed;
                            const rawCtx = store[RAW_TARGET];
                            const leanProxy = new Proxy(storeState, {
                                get(target, prop, receiver) {
                                    if (typeof prop === 'symbol') return Reflect.get(target, prop, receiver);
                                    // Computed takes precedence. (A direct node-getter
                                    // fast path here measured ZERO in production A/B —
                                    // V8 inlines the evaluateComputed frame; don't
                                    // re-attempt.)
                                    if (storeComputed && storeComputed[prop]) {
                                        return sm.evaluateComputed(prop);
                                    }
                                    // State read (hot path)
                                    return target[prop];
                                },
                                // has trap: support `prop in store` and `for..in`
                                has(target, prop) {
                                    if (storeComputed && storeComputed[prop]) return true;
                                    if (prop in target) return true;
                                    return false;
                                }
                            });
                            // Expose methods via defineProperty on the lean proxy itself
                            // so they're accessible without adding to the hot GET path
                            if (rawCtx) {
                                const methodNames = Object.keys(rawCtx).filter(k =>
                                    typeof rawCtx[k] === 'function' && k !== 'reset'
                                );
                                for (const methodName of methodNames) {
                                    Object.defineProperty(leanProxy, methodName, {
                                        value: rawCtx[methodName],
                                        enumerable: false,
                                        configurable: true
                                    });
                                }
                                // Also expose 'state' and 'stateManager' for explicit access
                                Object.defineProperty(leanProxy, 'state', {
                                    value: storeState,
                                    enumerable: false,
                                    configurable: true
                                });
                                Object.defineProperty(leanProxy, 'stateManager', {
                                    value: sm,
                                    enumerable: false,
                                    configurable: true
                                });
                                // And the store's pools, so this.stores.other.pools.x works
                                // in a store as it does in a component. An object, so the
                                // function filter above skips it; pool.length stays reactive
                                // through the pool itself, whichever proxy reached it.
                                const storePools = store.pools;
                                if (storePools) {
                                    Object.defineProperty(leanProxy, 'pools', {
                                        value: storePools,
                                        enumerable: false,
                                        configurable: true
                                    });
                                }
                            }
                            Object.defineProperty(context.stores, storeName, {
                                value: leanProxy,
                                writable: false,
                                enumerable: true,
                                configurable: true
                            });
                            return leanProxy;
                        }
                        // Fallback: cache the ContextProxy directly
                        Object.defineProperty(context.stores, storeName, {
                            value: store,
                            writable: false,
                            enumerable: true,
                            configurable: true
                        });
                    }
                    return store;
                },
                enumerable: true,
                configurable: true
            };
            Object.defineProperty(context.stores, storeName, ref);
        }

        // Process each store subscription for path notifications
        for (const [storeName, paths] of Object.entries(parsed)) {
            // Not registered yet: wait for it, as a component does. Its arrival
            // subscribes the paths below and wakes this store's computeds
            // (_resolvePendingStoreDependencies).
            if (!this.getStore(storeName)) {
                this.registerPendingStoreDependency(storeName, instance.id, '_subscribe_');
            }
            const pathsArray = Array.isArray(paths) ? paths : [paths];

            // Subscribe to specific paths (empty array = no path notifications)
            for (const path of pathsArray) {
                if (path) {  // Skip empty strings
                    const success = this.subscribePath(storeName, path, instance);
                    if (success) {
                        instance._storeSubscriptions.push({ storeName, path });
                    }
                }
            }
        }
    }

    // NOTE: _createStoreComponentContext() has been removed
    // Stores now use the unified _createBaseEntityContext() from wildflowerJS.js
    // This eliminates duplicate code and ensures stores have the same context
    // capabilities as components.

    /**
     * Creates a named store
     *
     * UNIFIED ENTITY SYSTEM:
     * Store definitions now follow component patterns - methods at top level,
     * NOT in separate actions/methods blocks. Methods are bound BEFORE init()
     * so they're available during initialization.
     *
     * @example
     * // NEW (unified) - methods at top level like components:
     * wildflower.store('counter', {
     *   state: { count: 0 },
     *   increment() { this.state.count++; },  // Top level
     *   getCount() { return this.state.count; },  // Top level
     *   init() {
     *     this.increment();  // Works! Methods available in init
     *   }
     * });
     *
     * @param {string} name - Store name
     * @param {Object} config - Store configuration (methods at top level)
     * @returns {Object} - The store context for chaining
     */
    store(name, config = {}) {
        // Prevent overwriting existing stores
        if (this._namedStores && this._namedStores.has(name)) {
            const existing = this._namedStores.get(name);
            // WF-215 (dev): re-registering an existing store name with a
            // DIFFERENT definition is an accidental collision; the original is
            // kept. Unregister first (wildflower.unregister) to replace it.
            if (__DEV__ && existing._wfDefSig !== undefined && existing._wfDefSig !== definitionSignature(config)) {
                wfError(WF_ERRORS.DUPLICATE_REGISTRATION_CONFLICT, {
                    warn: true,
                    context: `store "${name}"`,
                    suggestion: `Call wildflower.unregister('${name}') before re-registering, or use a distinct name`
                });
            }
            return existing.context;
        }

        // Contract check on the RAW user config (createStoreComponent receives a
        // rebuilt definition with placeholder keys, so it cannot be checked there).
        if (__DEV__) validateEntityDefinition('Store', name, config, STORE_CONTRACT_KEYS);
        if (__DEV__) warnDefinitionCollisions('Store', name, config);
        // Component render hooks: a store has no render, so they are dropped.
        if (__DEV__) {
            for (const hook of ['beforeInit', 'beforeUpdate', 'onUpdate']) {
                if (typeof config[hook] === 'function') wfError(WF_ERRORS.DEFINITION_KEY_IGNORED, {
                    warn: true,
                    context: `Store '${name}': ${hook}() is a component render hook; a store has no render, so it is never called`,
                    suggestion: 'Put setup in init(). To react to a change in the store, use watch: { path() {} }.'
                });
            }
        }

        // Extract special properties from config
        // storageKey and autoSave enable localStorage persistence (like components)
        // subscribe and onStoreUpdate enable store-to-store subscriptions (like components)
        const { state, computed, init, storageKey, autoSave, subscribe, onStoreUpdate, watch, ...methods } = config;

        // Format the store definition with methods at top level
        // Methods are extracted from config and added directly to definition
        const definition = {
            state: {
                ...state || {},
                _internal: {
                    ready: false
                }
            },
            computed: {...computed || {}},
            init: init,  // Pass init hook if provided
            storageKey: storageKey || null,  // localStorage key for persistence
            autoSave: autoSave || false,      // Auto-save on every state change
            subscribe: subscribe || null,     // Store-to-store subscriptions
            onStoreUpdate: onStoreUpdate || null,  // Store-to-store update handler
            watch: watch || null,             // Watchers, as a component's
            ...methods  // All other properties are methods (bound before init)
        };

        const storeName = `store-${name}`;
        const store = this.createStoreComponent(storeName, definition);

        if (!store) {
            return null;
        }

        // NOTE: No longer need to manually bind actions/methods here
        // _bindEntityMethods() in createStoreComponent handles this BEFORE init()

        // Register in named stores
        if (!this._namedStores) {
            this._namedStores = new Map();
        }
        this._namedStores.set(name, store);
        // Dev-only signature of the ORIGINAL config, so a later re-registration
        // under this name can be compared for WF-215.
        if (__DEV__) store._wfDefSig = definitionSignature(config);

        // Helper to finalize store readiness
        const finalizeStore = () => {
            store.stateManager.setValue('_internal.ready', true);
            this._dispatchStoreReadyEvent(name);
            // Resolve any pending dependencies waiting for this store
            this._resolvePendingStoreDependencies(name);
        };

        // Check if init returned a Promise (async init)
        // The init was already called in createStoreComponent, but we need to
        // check if there's a pending async operation
        if (store._initPromise && typeof store._initPromise.then === 'function') {
            // Async init - wait for it to complete before marking ready
            store._initPromise
                .then(() => finalizeStore())
                .catch((error) => {
                    this._reportInitError(name, store, error);
                    // Still mark as ready so waiting components don't hang forever
                    finalizeStore();
                });
        } else {
            // Synchronous init - mark ready immediately
            finalizeStore();
        }

        return store.context;
    }

    /**
     * Get a named store created with store()
     * @param {string} name - Store name (without 'store-' prefix)
     * @returns {Object|null} - The store context or null if not found
     */
    getStoreByName(name) {
        if (!this._namedStores || !this._namedStores.has(name)) {
            return null;
        }
        return this._namedStores.get(name).context;
    }

    /**
     * Unregister a named store: dispose its reactive resources and remove it so
     * the name is free to re-register. The store is a virtual component in the
     * framework's componentInstances, so destroyComponent tears down its state
     * manager, effects, and subscriptions; the remaining maps and pending
     * cross-store dependency records for this name are then cleared.
     *
     * @param {string} name - Store name (without 'store-' prefix)
     * @returns {boolean} True if a store existed and was removed
     */
    unregisterStore(name) {
        if (!this._namedStores || !this._namedStores.has(name)) return false;
        const store = this._namedStores.get(name);
        const fw = this.framework;
        const readers = new Set();
        if (store && store.id) {
            for (const map of [fw._entityDependents, fw._externalDependencies]) {
                const ids = map && map.get(store.id);
                if (ids) ids.forEach((id) => readers.add(id));
            }
            if (fw.destroyComponent) fw.destroyComponent(store.id);
            if (this._virtualComponents) this._virtualComponents.delete(store.id);
        }
        this._namedStores.delete(name);
        if (this._pendingStoreDependencies) this._pendingStoreDependencies.delete(name);
        this._queueReattach(name, store && store.id);
        // Whatever read this instance reads the name again: its computeds are
        // dropped and its effects run again, on the next flush. A store
        // registered under the name by then is the one they read; until one
        // is, they miss, and the miss follows the name's arrival
        // (entityMissed). Without this they stayed on the discarded instance.
        this._wakeReaders(readers);
        return true;
    }

    /**
     * The entity these components read is gone (a store unregistered, a
     * component destroyed): each one still registered drops its computeds
     * and runs its effects again, so it reads the name again.
     *
     * @param {Set<string>} ids - Component ids
     * @private
     */
    _wakeReaders(ids) {
        ids.forEach((id) => {
            const inst = this.framework.componentInstances.get(id);
            if (!inst || !inst.stateManager) return;
            this._wakeComponentForLateEntity(inst);
            inst.stateManager._effects.forEach((effect) => { effect.dirty = true; });
        });
    }

    /**
     * A store init() error, sync or async: to the store's onError when it
     * has one, as a component's init error goes to its own; otherwise
     * WF-903 with the cause, which prints in every build.
     * @private
     */
    _reportInitError(name, instance, error) {
        if (instance && instance.context && typeof instance.context.onError === 'function') {
            this.framework._handleError(`Error in store '${name}' init`, error, instance, { lifecycle: 'init' });
            return;
        }
        this.framework._error(WF_ERRORS.STORE_INIT_ERROR, {
            ...(__DEV__ && { context: name, suggestion: 'Check the init() function in your store definition' }),
            cause: error
        });
    }

    /**
     * Entities attached to a store that was just unregistered (subscribe: {}
     * paths, 'store:' watchers) wait for the name to register again and then
     * re-attach, through the same pending path a subscriber takes when it
     * set up before its store existed. Without this they stayed on the
     * discarded instance and went silent.
     * @private
     */
    _queueReattach(name, storeId) {
        const instances = this.framework.componentInstances;
        if (!instances) return;
        instances.forEach((inst, id) => {
            if (id === storeId) return;
            // The definition, not _storeSubscriptions: the wait-only form
            // (subscribe: { name: [] }) records no paths.
            const declared = inst.definition && inst.definition.subscribe;
            if (declared && this._parseSubscribeDeclaration(declared)[name] !== undefined) {
                // A store's this.stores.<name> may hold a proxy cached for the
                // instance just discarded: put its getter back.
                const ref = inst._storeRefs && inst._storeRefs[name];
                if (ref) Object.defineProperty(inst.context.stores, name, ref);
                if (inst._storeSubscriptions) {
                    inst._storeSubscriptions = inst._storeSubscriptions.filter((s) => s.storeName !== name);
                }
                this.registerPendingStoreDependency(name, id, '_subscribe_');
            }
            const specs = inst._storeWatchSpecs;
            if (specs && specs.some((s) => s.storeName === name)) {
                for (const s of specs) {
                    if (s.storeName !== name) continue;
                    try { s.unsubscribe(); } catch (e) { /* already gone */ }
                    const at = inst._storeWatcherCleanups ? inst._storeWatcherCleanups.indexOf(s.unsubscribe) : -1;
                    if (at !== -1) inst._storeWatcherCleanups.splice(at, 1);
                }
                inst._storeWatchSpecs = specs.filter((s) => s.storeName !== name);
                inst._storeWatchPending = (inst._storeWatchPending || []).concat(specs.filter((s) => s.storeName === name));
                this.registerPendingStoreDependency(name, id, PENDING_STORE_WATCH);
            }
        });
    }

    /**
     * Get a store component by name
     * @param {string} name - Component name
     * @returns {Object|null} - The first store component with the given name
     */
    getStoreComponentByName(name) {
        if (!this._virtualComponents) return null;

        // Look for exact match first
        const exactMatch = Array.from(this._virtualComponents.values())
            .find(component => component.name === name);

        if (exactMatch) return exactMatch;

        // Try with store- prefix if not found
        if (!name.startsWith('store-')) {
            const prefixedName = `store-${name}`;
            return Array.from(this._virtualComponents.values())
                .find(component => component.name === prefixedName);
        }

        return null;
    }

    /**
     * Get a store by name
     * @param {string} name - Store name, defaults to app-store
     * @returns {Object} - The store context (may be wrapped in tracking proxy during computed evaluation)
     */
    getStore(name = 'app-store') {
        // Check named stores
        let storeContext = null;
        let storeId = null;

        if (this._namedStores && this._namedStores.has(name)) {
            const storeData = this._namedStores.get(name);
            storeContext = storeData.context;
            storeId = storeData.id;
        } else {
            // Check store components
            const store = this.getStoreComponentByName(name) ||
                this.getStoreComponentByName(`store-${name}`);
            if (store) {
                storeContext = store.context;
                storeId = store.id;
            }
        }

        if (!storeContext) {
            // A computed or an effect that asked for it runs again when it
            // registers.
            entityMissed(name);
            return null;
        }

        // AUTOMATIC DEPENDENCY TRACKING: If we're inside a computed property evaluation,
        // use the shared tracking proxy to automatically register dependencies
        if (this.framework._computedTrackingContext && storeId) {
            // CROSS-ENTITY REACTIVITY: Mark this computed as having external dependencies.
            // This ensures it will always re-evaluate (skip stale check optimization) since
            // the dirty flag mechanism only works within a single stateManager.
            const trackingContext = this.framework._computedTrackingContext;
            if (trackingContext.stateManager && trackingContext.computedName) {
                const sm = trackingContext.stateManager;
                if (!sm._computedsWithExternalDeps) {
                    sm._computedsWithExternalDeps = new Set();
                }
                sm._computedsWithExternalDeps.add(trackingContext.computedName);
            }
            // TRACKING-PROXY CACHE: reuse the tracking proxy per (reader, store)
            // pair across computed re-evaluations. Building a fresh Proxy on
            // every cross-store hop was the depth-linear cost in cross-store
            // computed chains (1 Proxy alloc per hop per op). Safe to reuse:
            // dependency
            // registration is idempotent and cumulative — _entityDependents /
            // _storeDependencies entries for a live (reader, store) pair are
            // only cleared when the reader is destroyed (which also purges
            // this cache), and entity IDs are counter-unique so a re-created
            // store can never collide with a stale entry.
            const readerId = trackingContext.componentId;
            if (readerId) {
                let cache = this.framework._trackingProxyCache;
                if (!cache) cache = this.framework._trackingProxyCache = new Map();
                let perStore = cache.get(readerId);
                if (!perStore) { perStore = new Map(); cache.set(readerId, perStore); }
                let proxy = perStore.get(storeId);
                if (!proxy) {
                    proxy = this.framework._createEntityTrackingProxy(storeContext, storeId, name, 'store');
                    perStore.set(storeId, proxy);
                }
                return proxy;
            }
            return this.framework._createEntityTrackingProxy(storeContext, storeId, name, 'store');
        }

        return storeContext;
    }

    /**
     * Create the default app-store
     */
    createDefaultStore() {
        // Get default store configuration from options
        const customConfig = this.framework.options.defaultStore || {};

        // Merge with default structure
        const defaultState = {
            _internal: {
                ready: false
            }
        };

        // Create merged state
        const state = this._mergeStoreState(defaultState, customConfig.state || {});

        // Create the store
        const store = this.createStoreComponent('app-store', {
            state,
            computed: customConfig.computed || {}
        });

        if (!store) {
            this.framework._error(WF_ERRORS.STORE_DEFAULT_ERROR, {
                ...(__DEV__ && { suggestion: 'Check the store configuration for errors' })
            });
            return null;
        }

        // Register the store
        if (!this._namedStores) {
            this._namedStores = new Map();
        }
        this._namedStores.set('app-store', store);

        // Mark as ready and notify
        store.stateManager.setValue('_internal.ready', true);
        this._dispatchStoreReadyEvent('app-store');

        return store;
    }

    /**
     * Helper to deep merge store states preserving structure
     * @private
     */
    _mergeStoreState(defaultState, customState) {
        const result = {...defaultState};

        Object.entries(customState).forEach(([key, value]) => {
            // If both are objects, merge recursively
            if (
                value !== null &&
                typeof value === 'object' &&
                !Array.isArray(value) &&
                result[key] !== null &&
                typeof result[key] === 'object' &&
                !Array.isArray(result[key])
            ) {
                result[key] = this._mergeStoreState(result[key], value);
            } else {
                // Otherwise replace
                result[key] = value;
            }
        });

        return result;
    }

    /**
     * Dispatch a store ready event
     * @private
     */
    _dispatchStoreReadyEvent(storeName) {
        if (typeof document === 'undefined') return; // headless host: no document to notify
        const event = new CustomEvent('wildflower:store-ready', {
            bubbles: true,
            detail: {storeName}
        });
        document.dispatchEvent(event);
    }

    /**
     * Wait for a store to be ready with optional timeout.
     * Used by components with subscribe declarations.
     *
     * @param {string} storeName - Name of the store to wait for
     * @param {number} timeout - Timeout in ms (0 = wait indefinitely)
     * @returns {Promise<{ready: boolean, timedOut: boolean}>}
     */
    waitForStoreReady(storeName, timeout = 5000) {
        return new Promise((resolve) => {
            const store = this._namedStores.get(storeName);

            // Store isn't registered yet.
            if (!store) {
                // While the document is still parsing, a <script> later in the
                // page may yet register it. That ordering is ordinary in a
                // streamed response, where a later chunk carries the store.
                // Reporting a permanent miss here would init the component
                // against a store that is about to exist, and it would never
                // recover, since nothing re-runs init once the store lands.
                //
                // Once the document has loaded, an absent store is genuinely
                // absent, so resolve at once and let the caller report it. That
                // keeps a mistyped store name failing fast instead of stalling
                // init for the whole subscribeTimeout.
                if (typeof document === 'undefined' || document.readyState === 'complete') {
                    resolve({ ready: false, timedOut: false, error: 'not_found' });
                    return;
                }
                // Otherwise fall through and wait for it to arrive.
            }
            // Registered and already ready
            else if (!store.state._internal || store.state._internal.ready !== false) {
                resolve({ ready: true, timedOut: false });
                return;
            }

            // Need to wait for ready
            let timeoutId = null;
            let resolved = false;

            const cleanup = () => {
                if (timeoutId) clearTimeout(timeoutId);
                if (typeof document !== 'undefined') document.removeEventListener('wildflower:store-ready', onStoreReady);
            };

            const onStoreReady = (event) => {
                if (event.detail.storeName === storeName && !resolved) {
                    resolved = true;
                    cleanup();
                    resolve({ ready: true, timedOut: false });
                }
            };

            // Listen for store ready event
            if (typeof document !== 'undefined') document.addEventListener('wildflower:store-ready', onStoreReady);

            // Set timeout (unless timeout is 0, which means wait indefinitely)
            if (timeout > 0) {
                timeoutId = setTimeout(() => {
                    if (!resolved) {
                        resolved = true;
                        cleanup();
                        // A store that never registered is a different fault from
                        // one that registered and never became ready. Report it as
                        // not_found so the caller raises the accurate diagnostic.
                        if (!this._namedStores.get(storeName)) {
                            resolve({ ready: false, timedOut: true, error: 'not_found' });
                            return;
                        }
                        resolve({ ready: false, timedOut: true });
                    }
                }, timeout);
            }

            // Poll as fallback: the store-ready event can be missed if the store's
            // init() resolves synchronously before the listener is attached
            const pollInterval = setInterval(() => {
                if (resolved) {
                    clearInterval(pollInterval);
                    return;
                }
                // Re-read the registry: when this wait began for a store that was
                // not registered yet, the captured reference is undefined.
                const current = store || this._namedStores.get(storeName);
                if (current && (!current.state._internal || current.state._internal.ready !== false)) {
                    resolved = true;
                    cleanup();
                    clearInterval(pollInterval);
                    resolve({ ready: true, timedOut: false });
                    return;
                }
                // Still unregistered and the document has finished loading: no
                // more parser-delivered scripts are coming, so the store is
                // genuinely absent. Fail fast rather than running out the full
                // subscribeTimeout — and rather than hanging forever when the
                // timeout is 0 (wait indefinitely), which would otherwise leak
                // this interval and leave init uncalled for good.
                if (!current && (typeof document === 'undefined' || document.readyState === 'complete')) {
                    resolved = true;
                    cleanup();
                    clearInterval(pollInterval);
                    resolve({ ready: false, timedOut: false, error: 'not_found' });
                }
            }, 50);

            // Cleanup poll on timeout/ready
            if (timeout > 0) {
                setTimeout(() => clearInterval(pollInterval), timeout + 100);
            }
        });
    }

    /**
     * Apply any store updates that were queued during initialization
     * @private
     */
    _applyPendingStoreUpdates() {
        // The queue lives on the framework (lazily created when an update is
        // deferred during init; see ComponentLifecycle).
        const updates = this.framework._pendingStoreUpdates;

        if (!updates || updates.length === 0) {
            return;
        }

        // Process each pending update
        updates.forEach(update => {
            const {store, path, value} = update;

            // Find the store - completely generic lookup
            let storeComponent = null;

            if (this._namedStores && this._namedStores.has(store)) {
                storeComponent = this._namedStores.get(store);
            } else {
                storeComponent = this.getStoreComponentByName(`store-${store}`) ||
                    this.getStoreComponentByName(store);
            }

            // If store exists and is ready, apply the update
            if (storeComponent && (!storeComponent.state._internal ||
                storeComponent.state._internal.ready)) {
                storeComponent.stateManager.setValue(path, value);
            } else {
                if (__DEV__) console.warn(`Cannot apply pending update to store "${store}" (not found or not ready)`);
            }
        });

        // Clear the pending updates
        if (this.framework._pendingStoreUpdates) {
            this.framework._pendingStoreUpdates = [];
        }
    }
}

// Browser global exports for backward compatibility
if (typeof window !== 'undefined') {
    window.StoreManager = StoreManager;
}