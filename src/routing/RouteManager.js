/**
 * RouteManager: Client-side SPA routing with history/hash mode,
 * route guards, lazy loading, and deep framework integration.
 *
 * Architecture:
 *
 *   Browser URL Change                    navigate() Call
 *         │                                     │
 *         ▼                                     ▼
 *   ┌─────────────┐                     ┌─────────────────┐
 *   │ popstate or │                     │ Named route or  │
 *   │ hashchange  │                     │ path string     │
 *   └──────┬──────┘                     └────────┬────────┘
 *          │                                     │
 *          └──────────────┬──────────────────────┘
 *                         ▼
 *              ┌─────────────────────┐
 *              │    URLParser        │
 *              │  parse(location)    │
 *              └──────────┬──────────┘
 *                         ▼
 *              ┌─────────────────────┐
 *              │  _matchAndExecute() │
 *              │  Pattern matching   │
 *              └──────────┬──────────┘
 *                         ▼
 *          ┌──────────────┼──────────────┐
 *          ▼              ▼              ▼
 *   ┌────────────┐ ┌────────────┐ ┌────────────┐
 *   │ beforeEach │ │ beforeEnter│ │  handler() │
 *   │  guards    │ │   guard    │ │ component  │
 *   └────────────┘ └────────────┘ └────────────┘
 *          │              │              │
 *          └──────────────┼──────────────┘
 *                         ▼
 *              ┌─────────────────────┐
 *              │  Update browser     │
 *              │  history/hash       │
 *              └──────────┬──────────┘
 *                         ▼
 *              ┌─────────────────────┐
 *              │  Dispatch events    │
 *              │  route:afterChange  │
 *              └─────────────────────┘
 *
 * Route patterns:
 * - Static:    /users, /about
 * - Dynamic:   /users/:id, /posts/:slug
 * - Optional:  /users/:id?, /docs/:section?
 * - Wildcard:  /docs/*, * (catch-all)
 * - Nested:    /admin { children: [{ path: '/users' }] }
 *
 * Guard system (return-based):
 * - return undefined/true  → Allow navigation
 * - return false           → Block navigation
 * - return '/path'         → Redirect to path
 * - return { path, query } → Redirect with options
 *
 * Events dispatched:
 * - route:beforeChange  → Cancelable via preventDefault()
 * - route:afterChange   → Navigation complete
 * - route:redirect      → Redirect occurred
 * - route:error         → Navigation failed
 *
 * @example Basic Setup:
 * ```javascript
 * const router = new RouteManager({ mode: 'history', base: '/' });
 *
 * router.onRoute('/', { handler: () => showHome() });
 * router.onRoute('/users/:id', {
 *     name: 'user-detail',
 *     handler: ({ params }) => showUser(params.id)
 * });
 *
 * router.init();
 * ```
 *
 * @example Centralized Config (Symfony-style):
 * ```javascript
 * const router = new RouteManager({
 *     routes: [
 *         { path: '/', name: 'home', handler: showHome },
 *         { path: '/users/:id', name: 'user', handler: showUser },
 *         { path: '/admin', beforeEnter: requireAuth, children: [
 *             { path: '/users', name: 'admin-users', handler: showAdminUsers }
 *         ]}
 *     ]
 * });
 * ```
 *
 * @example Route Guards:
 * ```javascript
 * router.beforeEach(({ to, from }) => {
 *     if (to.meta.requiresAuth && !isLoggedIn()) {
 *         return '/login';  // Redirect
 *     }
 *     // Allow navigation (return nothing)
 * });
 *
 * router.onRoute('/admin', {
 *     beforeEnter: ({ to }) => {
 *         if (!isAdmin()) return false;  // Block
 *     }
 * });
 * ```
 *
 * @example Named Navigation:
 * ```javascript
 * router.navigate({ name: 'user-detail', params: { id: 123 } });
 * router.getRouteUrl('user-detail', { id: 123 }, { tab: 'posts' });
 * // → "/users/123?tab=posts"
 * ```
 *
 * @example Component Integration:
 * ```javascript
 * wildflower.component('my-view', {
 *     onRouteChange(to, from) {
 *         // Called on every navigation
 *         this.state.currentPath = to.path;
 *     }
 * });
 * ```
 *
 * @module RouteManager
 * @requires wfUtils.js - Error codes (WF_ERRORS, wfError, wfWarn)
 */
// wfError() reads context and suggestion in development builds only (a
// production build prints the code and the cause), so the router builds that
// text under __DEV__ only.

const NAVIGATION_SETTLE_MS = 50; // Delay for DOM/async operations to settle before navigation

// A malformed escape ('?q=%', '?q=100%') stays as written instead of
// throwing URIError out of init(), navigate() and popstate.
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch (e) { return s; } };

// A path as the browser's URL parser writes it (a space as %20, and so on).
const browserPath = (p) => { try { return new URL(p, 'http://x').pathname; } catch (e) { return p; } };

// The one query serializer (getRouteUrl and URLParser.buildUrl). undefined
// and null drop out: `{ search: term || undefined }` is the ordinary way to
// say "leave this key off". An empty string stays, since `?q=` says
// something different from no `q` at all. An array repeats the key, with the
// same rule per element.
const queryString = (query) => {
    const pairs = [];
    for (const [key, value] of Object.entries(query || {})) {
        for (const v of Array.isArray(value) ? value : [value]) {
            if (v !== undefined && v !== null) pairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(v)}`);
        }
    }
    return pairs.length ? '?' + pairs.join('&') : '';
};
const PUSH_TO_HISTORY = true;
const NO_PUSH_TO_HISTORY = false;

export class RouteManager {
    constructor(options = {}) {
        this.options = {
            mode: 'history',        // 'history' or 'hash'
            base: '/',              // Base path for app
            defaultRoute: '/',      // Fallback route
            scrollBehavior: null,   // Scroll behavior function
            loadingTimeout: 5000,   // Timeout for component loading (ms)
            onLoadingStart: null,   // Callback when component loading starts
            onLoadingEnd: null,     // Callback when component loading ends
            onLoadingError: null,   // Callback when component loading fails
            onLoadingTimeout: null, // Callback when component loading times out
            // View Transitions API options
            viewTransitions: false, // Enable View Transition API integration
            transitionClass: null,  // Custom CSS class for transitions
            transitionDuration: null, // Optional duration hint for transitions
            outlet: null,           // Router outlet selector for content updates
            ...options
        };

        // Route storage
        this._namedRoutes = new Map();  // Named route lookup: name -> route
        this.routeTree = [];            // Priority-ordered routes for matching

        // Public routes Map getter (for API consistency with tests)
        Object.defineProperty(this, 'routes', {
            get: () => this._namedRoutes,
            enumerable: true
        });

        // State
        this.currentRoute = null;       // Current route object
        this.previousRoute = null;      // Previous route for from/to tracking
        this.isInitialized = false;

        // Guards
        this.guards = {
            beforeEach: [],             // Global before guards
            afterEach: []               // Global after hooks
        };

        // Navigation state
        this.isNavigating = false;      // Prevent concurrent navigations
        this._navigationAborted = false; // Abort flag for in-progress navigation
        // The current entry's place in the history list. Each entry the
        // router has been on carries the same number in its state (wfPos).
        this._pos = -1;

        // View Transitions state
        this.currentTransition = null;  // Current ViewTransition object (null when not transitioning)
        this._eventListeners = new Map(); // Event listeners for view transition events

        // URL parser
        this.urlParser = new URLParser(this.options.base, this.options.mode);

        // Bind methods
        this._handlePopState = this._handlePopState.bind(this);
        this._handleHashChange = this._handleHashChange.bind(this);
        this._handleLinkClick = this._handleLinkClick.bind(this);

        // Process centralized route configuration if provided
        if (options.routes && Array.isArray(options.routes)) {
            this.loadRoutes(options.routes);
        }
    }

    /**
     * Load routes from a configuration array (Symfony-style centralized config)
     * @param {Array} routes - Array of route configuration objects
     * @returns {RouteManager} - Returns this for chaining
     *
     * Route config format:
     * {
     *   path: '/users/:id',      // Required: URL pattern
     *   name: 'user-detail',     // Optional: Named route identifier
     *   handler: Function,       // Optional: Route handler function
     *   component: Function,     // Optional: Lazy-loaded component
     *   meta: Object,            // Optional: Route metadata
     *   beforeEnter: Function,   // Optional: Per-route guard
     *   redirect: String,        // Optional: Redirect target
     *   alias: String|Array,     // Optional: Route aliases
     *   defaults: Object,        // Optional: Default parameter values
     *   children: Array          // Optional: Nested routes
     * }
     */
    loadRoutes(routes) {
        for (const routeConfig of routes) {
            if (!routeConfig.path) {
                if (__DEV__) wfWarn('Route config missing "path", skipping', routeConfig);
                continue;
            }

            // Convert path to pattern (routes config uses 'path', onRoute uses pattern)
            const pattern = routeConfig.path;

            // Build config object for onRoute
            const config = {
                name: routeConfig.name,
                handler: routeConfig.handler,
                component: routeConfig.component,
                meta: routeConfig.meta || {},
                beforeEnter: routeConfig.beforeEnter,
                beforeLeave: routeConfig.beforeLeave,
                redirect: routeConfig.redirect,
                alias: routeConfig.alias,
                children: routeConfig.children,
                defaults: routeConfig.defaults,
                transition: routeConfig.transition  // Per-route transition config
            };

            // Register the route
            this.onRoute(pattern, config);
        }

        return this;
    }

    // ==================== VIEW TRANSITIONS API ====================

    /**
     * Check if the View Transition API is available in the browser
     * @returns {boolean} - True if browser supports View Transitions
     */
    get viewTransitionsAvailable() {
        return typeof document !== 'undefined' && typeof document.startViewTransition === 'function';
    }

    /**
     * Check if view transitions are currently enabled
     * This is true only when the option is enabled AND browser supports it
     * @returns {boolean}
     */
    get viewTransitionsEnabled() {
        return this.options.viewTransitions && this.viewTransitionsAvailable;
    }

    /**
     * Enable or disable view transitions at runtime
     * @param {boolean} enabled - Whether to enable view transitions
     */
    setViewTransitions(enabled) {
        this.options.viewTransitions = !!enabled;
    }

    /**
     * Subscribe to router events (e.g., viewTransitionStart, viewTransitionEnd)
     * @param {string} eventName - Event name to subscribe to
     * @param {function} callback - Callback function to invoke
     * @returns {function} - Unsubscribe function
     */
    on(eventName, callback) {
        if (!this._eventListeners.has(eventName)) {
            this._eventListeners.set(eventName, []);
        }
        this._eventListeners.get(eventName).push(callback);

        // Return unsubscribe function
        return () => {
            const listeners = this._eventListeners.get(eventName);
            if (listeners) {
                const index = listeners.indexOf(callback);
                if (index !== -1) {
                    listeners.splice(index, 1);
                }
            }
        };
    }

    /**
     * Emit an event to all subscribers
     * @private
     * @param {string} eventName - Event name to emit
     * @param {object} data - Event data to pass to callbacks
     */
    _emit(eventName, data) {
        const listeners = this._eventListeners.get(eventName);
        if (listeners) {
            for (const callback of listeners) {
                try {
                    callback(data);
                } catch (error) {
                    console.error(`[WF] Error in ${eventName} event handler:`, error);
                }
            }
        }
    }

    /**
     * Execute a DOM update, optionally wrapping it in a view transition
     * @private
     * @param {function} updateFn - Function that performs the DOM update
     * @param {object} options - Transition options
     * @returns {Promise} - Resolves when update (and transition) completes
     */
    async _executeWithViewTransition(updateFn, options = {}) {
        const { from, to, route, skipTransition } = options;

        // Determine if we should use view transitions
        const routeTransition = route?.transition;
        const shouldUseTransition = this.viewTransitionsEnabled &&
                                    !skipTransition &&
                                    routeTransition !== false;

        if (!shouldUseTransition) {
            // Direct DOM update without transition
            await updateFn();
            return;
        }

        // Use View Transition API
        try {
            const transition = document.startViewTransition(async () => {
                await updateFn();
            });

            // Store current transition
            this.currentTransition = transition;

            // Emit viewTransitionStart event
            this._emit('viewTransitionStart', {
                from: from?.path || null,
                to: to?.path || null,
                transition,
                transitionType: routeTransition || 'default'
            });

            // Wait for transition to finish
            await transition.finished;

            // Emit viewTransitionEnd event
            this._emit('viewTransitionEnd', {
                from: from?.path || null,
                to: to?.path || null
            });

        } catch (error) {
            // Emit viewTransitionError event
            this._emit('viewTransitionError', {
                error,
                from: from?.path || null,
                to: to?.path || null
            });

            // Re-throw so caller knows something went wrong
            throw error;
        } finally {
            // Clear current transition
            this.currentTransition = null;
        }
    }

    /**
     * Update the router outlet with new content
     * @private
     * @param {string} content - HTML content to render
     */
    _updateOutlet(content) {
        if (!this.options.outlet) return;

        const outlet = typeof this.options.outlet === 'string'
            ? document.querySelector(this.options.outlet)
            : this.options.outlet;

        if (outlet && content) {
            // Route through framework sanitizer if available
            const wf = typeof wildflower !== 'undefined' ? wildflower : null;
            if (wf && wf._sanitizeOrPassHTML) {
                outlet.innerHTML = wf._sanitizeOrPassHTML(content);
            } else {
                if (typeof __DEV__ !== 'undefined' && __DEV__) {
                    wfError(WF_ERRORS.SEC_SANITIZER, {
                        warn: true,
                        context: 'Router outlet rendering unsanitized HTML',
                        suggestion: 'Configure wildflower.setHtmlSanitizer() to prevent XSS.'
                    });
                }
                outlet.innerHTML = content;
            }
        }
    }

    /**
     * Register a route
     * @param {string} pattern - Route pattern (e.g., "/users/:id")
     * @param {function|object} handlerOrConfig - Handler function or config object
     * @returns {RouteManager} - Returns this for chaining
     */
    onRoute(pattern, handlerOrConfig) {
        // Support both old and new API
        let config;
        if (typeof handlerOrConfig === 'function') {
            // Old API: onRoute(pattern, handler)
            config = { handler: handlerOrConfig };
        } else {
            // New API: onRoute(pattern, { name, meta, beforeEnter, handler, redirect })
            config = handlerOrConfig;
        }

        // Normalize alias to array
        let aliases = [];
        if (config.alias) {
            aliases = Array.isArray(config.alias) ? config.alias : [config.alias];
        }

        const route = {
            pattern,
            path: pattern,                        // Alias for pattern (for API consistency)
            regex: this._patternToRegex(pattern),
            paramNames: this._extractParamNames(pattern),
            name: config.name || null,
            meta: config.meta || {},
            beforeEnter: config.beforeEnter || null,
            beforeLeave: config.beforeLeave || null,
            handler: config.handler || null,
            component: config.component || null,  // Lazy-loadable component
            redirect: config.redirect || null,
            alias: aliases,
            children: config.children || [],
            defaults: config.defaults || {},      // Default parameter values
            transition: config.transition,        // Per-route transition config (string, false, or undefined)
            parent: null  // Will be set for child routes
        };

        // Check if there's an index child (empty path)
        const hasIndexChild = config.children && config.children.some(child => !child.path || child.path === '');

        // Only add parent route to tree if it doesn't have an index child
        // (index child will handle the parent path)
        if (!hasIndexChild) {
            this.routeTree.push(route);
        }

        // Store in named route map if it has a name
        if (route.name) {
            if (__DEV__ && this._namedRoutes.has(route.name)) {
                wfWarn(`Route name "${route.name}" is already registered`);
            }
            this._namedRoutes.set(route.name, route);
        }

        // Handle aliases
        if (Array.isArray(route.alias) && route.alias.length > 0) {
            route.alias.forEach(aliasPattern => {
                this.routeTree.push({
                    ...route,
                    pattern: aliasPattern,
                    regex: this._patternToRegex(aliasPattern),
                    isAlias: true
                });
            });
        }

        // Process children recursively
        if (config.children && config.children.length > 0) {
            this._registerChildren(route, config.children, pattern);
        }

        return this; // Enable chaining
    }

    /**
     * Register child routes recursively
     * @private
     */
    _registerChildren(parentRoute, children, parentPath) {
        children.forEach(childConfig => {
            // Build full path by combining parent and child paths
            const childPath = childConfig.path || '';
            const fullPath = this._combinePaths(parentPath, childPath);

            const childRoute = {
                pattern: fullPath,
                path: fullPath,                           // Alias for pattern (API consistency)
                regex: this._patternToRegex(fullPath),
                paramNames: this._extractParamNames(fullPath),
                name: childConfig.name || null,
                meta: { ...parentRoute.meta, ...(childConfig.meta || {}) },
                beforeEnter: childConfig.beforeEnter || null,
                beforeLeave: childConfig.beforeLeave || null,
                handler: childConfig.handler || null,
                component: childConfig.component || null,  // Lazy-loadable component
                defaults: childConfig.defaults || {},
                redirect: childConfig.redirect || null,
                alias: [],
                children: childConfig.children || [],
                transition: childConfig.transition,        // Per-route transition config
                parent: parentRoute  // Reference to parent route
            };

            // Store in route tree
            this.routeTree.push(childRoute);

            // Store in named route map if it has a name
            if (childRoute.name) {
                if (__DEV__ && this._namedRoutes.has(childRoute.name)) {
                    wfWarn(`Route name "${childRoute.name}" is already registered`);
                }
                this._namedRoutes.set(childRoute.name, childRoute);
            }

            // Process grandchildren recursively
            if (childConfig.children && childConfig.children.length > 0) {
                this._registerChildren(childRoute, childConfig.children, fullPath);
            }
        });
    }

    /**
     * Combine parent and child paths
     * @private
     */
    _combinePaths(parent, child) {
        // Remove trailing slash from parent
        const parentPath = parent.endsWith('/') ? parent.slice(0, -1) : parent;

        // Handle empty child path (index route)
        if (!child || child === '') {
            return parentPath;
        }

        // Add leading slash to child if missing
        const childPath = child.startsWith('/') ? child : '/' + child;

        return parentPath + childPath;
    }

    /**
     * Register a global beforeEach guard (return-based)
     * @param {function} guard - Guard function ({ to, from }) => result
     *   Return values:
     *     - undefined/null/true: Allow navigation
     *     - false: Block navigation
     *     - string: Redirect to path
     *     - object: Redirect with options
     * @example
     *   router.beforeEach(({ to, from }) => {
     *     if (!isAuthenticated) return '/login';  // Redirect
     *     if (to.meta.requiresAdmin && !isAdmin) return false;  // Block
     *     // Return nothing = allow
     *   });
     */
    beforeEach(guard) {
        if (__DEV__ && this.isInitialized) {
            wfWarn('beforeEach() was called after the router started, so this guard did not run for the page it started on. ' +
                'To guard the first page, call createRouter() without routes, then beforeEach(), loadRoutes(routes) and init().');
        }
        this.guards.beforeEach.push(guard);
    }

    /**
     * Register a global afterEach hook
     * @param {function} hook - Hook function ({ to, from }) => {}
     */
    afterEach(hook) {
        this.guards.afterEach.push(hook);
    }

    /**
     * Register an alias for an existing route
     * @param {string} aliasPath - The alias path
     * @param {string} targetPath - The target route pattern
     * @returns {RouteManager} - Returns this for chaining
     */
    alias(aliasPath, targetPath) {
        // Find the target route
        const targetRoute = this.routeTree.find(route => route.pattern === targetPath);

        if (!targetRoute) {
            wfError(WF_ERRORS.ROUTE_ALIAS_ERROR, { ...(__DEV__ && {
                context: `${aliasPath} -> ${targetPath}`,
                suggestion: 'Register the target route before creating the alias'
            }) });
            return this;
        }

        // Create an alias route entry
        this.routeTree.push({
            ...targetRoute,
            pattern: aliasPath,
            regex: this._patternToRegex(aliasPath),
            paramNames: this._extractParamNames(aliasPath),
            isAlias: true
        });

        return this;
    }

    /**
     * Initialize the router
     */
    init() {
        if (this.isInitialized) {
            if (__DEV__) wfWarn('Router already initialized');
            return;
        }


        // Listen for browser back/forward or hash changes
        if (this.options.mode === 'hash') {
            window.addEventListener('hashchange', this._handleHashChange);
        } else {
            window.addEventListener('popstate', this._handlePopState);
        }

        // Intercept clicks on internal links for SPA navigation
        this._setupLinkInterception();

        // Number the entry the page loaded on, whether or not its route
        // can be entered.
        this._pos = this._entryPos();

        // Handle initial route
        const initialLocation = this.urlParser.parse(window.location);

        // Initial route load should not use view transitions (skip for initial render)
        this._matchAndExecute(initialLocation, NO_PUSH_TO_HISTORY, [], { skipTransition: true });

        this.isInitialized = true;
    }

    /**
     * The place in the history list of the entry the browser is on. An
     * entry the router has been on carries its number. One the browser
     * made (a hash link, a typed hash) is one step past the router's own,
     * and is numbered here.
     */
    _entryPos() {
        const state = window.history.state;
        if (state && state.wfPos != null) return state.wfPos;
        const pos = this._pos + 1;
        window.history.replaceState({ ...state, wfPos: pos }, '');
        return pos;
    }

    /**
     * Step the history to the entry the view is on, after the browser
     * moved the address to one the router did not go to.
     */
    _stepToCurrent() {
        const delta = this._pos - this._entryPos();
        if (delta) window.history.go(delta);
    }

    /**
     * Set up click interception for internal links
     * Enables SPA-style navigation without full page reloads
     */
    _setupLinkInterception() {
        document.addEventListener('click', this._handleLinkClick);
    }

    /**
     * Handle link clicks for SPA navigation
     * @param {Event} event - Click event
     */
    _handleLinkClick(event) {
        // A handler that ran first cancelled the click: the link is not
        // followed, by the browser or by the router.
        if (event.defaultPrevented) return;

        // Find the closest anchor element
        const link = event.target.closest('a[href]');
        if (!link) return;

        // Skip if modifier keys are pressed (allow open in new tab, etc.)
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

        // Skip if link has target="_blank" or other targets
        if (link.target && link.target !== '_self') return;

        // Skip if link has download attribute
        if (link.hasAttribute('download')) return;

        // Skip if link has data-no-router (or data-wf-no-router: through the
        // framework's prefix helper when the router runs beside it)
        const wf = typeof wildflower !== 'undefined' ? wildflower : null;
        if (wf && wf._hasAttr ? wf._hasAttr(link, 'no-router') : link.hasAttribute('data-no-router')) return;

        // Get the href attribute (not the resolved href property)
        const href = link.getAttribute('href');
        if (!href) return;

        // Skip javascript:, mailto:, tel:, hash-only links
        if (/^(javascript:|mailto:|tel:|#)/.test(href)) return;

        // Skip absolute URLs with protocol (external links)
        if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return;

        // Skip protocol-relative URLs (//example.com)
        if (href.startsWith('//')) return;

        // The browser decides where the link goes: '/\host', a leading
        // space or tab, and a cross-origin <base> all leave the origin
        // although the checks above pass them.
        let url;
        try { url = new URL(link.href); } catch (e) { return; }
        if (url.origin !== window.location.origin) return;

        event.preventDefault();
        this.navigate(url.pathname + url.search + url.hash);
    }

    /**
     * Navigate to a location
     * @param {string|object} to - Path string or { name, params, query }
     * @param {object} options - Navigation options { query, replace, _visitedPaths }
     * @returns {Promise} - Resolves when navigation completes
     */
    async navigate(to, options = {}) {
        // Normalize input
        let location;
        let hash = options.hash || '';
        if (typeof to === 'string') {
            // Extract hash fragment first (before query splitting)
            const hashIndex = to.indexOf('#');
            if (hashIndex >= 0) {
                hash = hash || to.slice(hashIndex);
                to = to.slice(0, hashIndex);
            }
            // Split path and query string if present
            const queryIndex = to.indexOf('?');
            const pathname = queryIndex >= 0 ? to.slice(0, queryIndex) : to;
            const search = queryIndex >= 0 ? to.slice(queryIndex) : '';
            location = this.urlParser.parse({ pathname, search });
            if (options.query) {
                location.query = { ...location.query, ...options.query };
            }
        } else if (to.name) {
            // Named route navigation
            location = this._resolveNamedRoute(to.name, to.params, to.query);
            // A refused param (WF-713): stay on the current route.
            if (!location) {
                this._dispatchError(new Error('WF-713: a route param holds a value no URL can carry'), to, this.currentRoute);
                return;
            }
        } else {
            location = to;
        }


        // Attach hash to location, with the '#' the address gives it
        location.hash = hash && hash[0] !== '#' ? '#' + hash : hash;

        // Circular redirect detection
        const visitedPaths = options._visitedPaths || [];
        if (visitedPaths.includes(location.pathname)) {
            const chain = [...visitedPaths, location.pathname].join(' → ');
            wfError(WF_ERRORS.CIRCULAR_DEPENDENCY, { ...(__DEV__ && {
                context: `Route redirect chain: ${chain}`,
                suggestion: 'Check route redirects and beforeEnter guards for circular references'
            }) });
            throw new Error(`Circular redirect detected: ${chain}`);
        }

        // Check if already at this location
        if (this.currentRoute && this._isSameLocation(this.currentRoute, location)) {
            // A redirect back to the route on screen, from an address the
            // browser had already moved to.
            if (options._moved) this._stepToCurrent();
            return;
        }

        // Prevent concurrent navigations - queue with retry limit
        if (this.isNavigating) {
            const retryCount = options._retryCount || 0;
            if (retryCount >= 10) {
                wfError(WF_ERRORS.ROUTE_NAVIGATION_ERROR, { ...(__DEV__ && {
                    suggestion: 'Check for circular redirects or slow route guards'
                }) });
                return;
            }
            if (__DEV__) wfWarn('Navigation already in progress, queuing...');
            await new Promise(resolve => setTimeout(resolve, NAVIGATION_SETTLE_MS));
            return this.navigate(to, { ...options, _retryCount: retryCount + 1 });
        }

        this.isNavigating = true;
        this._navigationAborted = false;

        try {
            // Pass visited paths to track redirect chains and transition options
            await this._matchAndExecute(location, !options.replace, visitedPaths, {
                skipTransition: options.skipTransition,
                _state: options.state,
                _replace: options.replace,
                _moved: options._moved
            });
        } finally {
            this.isNavigating = false;
            this._navigationAborted = false;
        }
    }

    /**
     * Abort an in-progress navigation
     * Sets a flag that is checked in _matchAndExecute to cancel navigation
     */
    abortNavigation() {
        if (this.isNavigating) {
            this._navigationAborted = true;
        }
    }

    /**
     * Get URL for a named route
     * @param {string} name - Route name
     * @param {object} params - Route parameters
     * @param {object} query - Query parameters
     * @returns {string} - Generated URL
     */
    getRouteUrl(name, params = {}, query = {}, hash = '') {
        const route = this._namedRoutes.get(name);
        if (!route) {
            wfError(WF_ERRORS.NAMED_ROUTE_NOT_FOUND, { ...(__DEV__ && {
                context: name,
                suggestion: 'Check route name spelling or register the route'
            }) });
            return '/';
        }

        let path = this._fillPattern(route, params);
        if (path === null) return null;

        path += queryString(query);

        // Add hash fragment
        if (hash) {
            path += hash.startsWith('#') ? hash : '#' + hash;
        }

        return path;
    }

    /**
     * Check if a route is currently active
     * @param {string} pattern - Route pattern or path
     * @param {object} options - { exact: boolean }
     * @returns {boolean}
     */
    isActive(pattern, options = {}) {
        if (!this.currentRoute) {
            return false;
        }

        const currentPath = this.currentRoute.path;

        if (options.exact) {
            return currentPath === pattern;
        }

        // Fuzzy matching: current path starts with pattern
        // /docs matches /docs, /docs/, /docs/api, etc.
        if (currentPath === pattern) {
            return true;
        }
        // Check if current path is under the pattern (parent path matching)
        return currentPath.startsWith(pattern + '/') || currentPath.startsWith(pattern + '?');
    }

    /**
     * Get current route information
     * @returns {object|null}
     */
    getCurrentRoute() {
        return this.currentRoute;
    }

    /**
     * Destroy the router
     */
    destroy() {
        // Remove appropriate event listener based on mode
        if (this.options.mode === 'hash') {
            window.removeEventListener('hashchange', this._handleHashChange);
        } else {
            window.removeEventListener('popstate', this._handlePopState);
        }

        // Remove link click interception listener
        document.removeEventListener('click', this._handleLinkClick);

        this._namedRoutes.clear();
        this.routeTree = [];
        this.guards = { beforeEach: [], afterEach: [] };
        if (this._eventListeners) this._eventListeners.clear();
        if (this._scrollHashTimerId) clearTimeout(this._scrollHashTimerId);
        this.isInitialized = false;
    }

    // ==================== EVENT DISPATCHING ====================

    /**
     * Dispatch a route event on the document
     * @param {string} eventName - Event name (e.g., 'route:beforeChange')
     * @param {object} detail - Event detail object
     * @param {boolean} cancelable - Whether the event can be canceled
     * @returns {boolean} - Returns false if event was cancelled, true otherwise
     */
    _dispatchRouteEvent(eventName, detail, cancelable = false) {
        const event = new CustomEvent(eventName, {
            detail,
            bubbles: true,
            cancelable
        });
        const dispatched = document.dispatchEvent(event);
        // dispatchEvent returns false if preventDefault was called
        return dispatched;
    }

    /**
     * Dispatch route:beforeChange event (cancelable)
     * @param {object} to - Target route
     * @param {object} from - Source route
     * @returns {boolean} - Returns false if navigation should be blocked
     */
    _dispatchBeforeChange(to, from) {
        return this._dispatchRouteEvent('route:beforeChange', { to, from }, true);
    }

    /**
     * Dispatch route:afterChange event
     * @param {object} to - Target route
     * @param {object} from - Source route
     */
    _dispatchAfterChange(to, from) {
        this._dispatchRouteEvent('route:afterChange', { to, from }, false);
    }

    /**
     * Dispatch route:redirect event
     * @param {string} from - Original path
     * @param {string} to - Redirect target path
     */
    _dispatchRedirect(from, to) {
        this._dispatchRouteEvent('route:redirect', { from, to }, false);
    }

    /**
     * Dispatch route:error event
     * @param {Error} error - The error that occurred
     * @param {object} to - Target route (if available)
     * @param {object} from - Source route (if available)
     */
    _dispatchError(error, to = null, from = null) {
        this._dispatchRouteEvent('route:error', { error, to, from }, false);
    }

    // ==================== INTERNAL METHODS ====================

    /**
     * Handle browser back/forward
     */
    _handlePopState(event) {
        // Ignore if we're currently navigating (prevents concurrent _matchAndExecute)
        if (this.isNavigating) {
            return;
        }
        const location = this.urlParser.parse(window.location);

        // Skip if we're already at this location (prevents duplicate navigation)
        if (this.currentRoute && this._isSameLocation(this.currentRoute, location)) {
            return;
        }

        // Extract saved scroll position from history state (for back/forward)
        const savedPosition = event.state && event.state.scrollX !== undefined
            ? { x: event.state.scrollX, y: event.state.scrollY }
            : null;

        this._matchAndExecute(location, NO_PUSH_TO_HISTORY, [], { _savedPosition: savedPosition });
    }

    /**
     * Handle hash changes
     */
    _handleHashChange(event) {
        // Ignore if we're currently navigating (prevents recursive calls)
        if (this.isNavigating) {
            return;
        }
        const location = this.urlParser.parse(window.location);

        // Skip if we're already at this location (prevents duplicate navigation
        // when hashchange fires after programmatic navigation)
        if (this.currentRoute && this._isSameLocation(this.currentRoute, location)) {
            return;
        }

        // Extract saved scroll position from history state (for back/forward in hash mode)
        const state = window.history.state;
        const savedPosition = state && state.scrollX !== undefined
            ? { x: state.scrollX, y: state.scrollY }
            : null;

        this._matchAndExecute(location, NO_PUSH_TO_HISTORY, [], { _savedPosition: savedPosition });
    }

    /**
     * Match location against routes and execute handler
     * @param {object} location - Parsed location object
     * @param {boolean} pushState - Whether to push to browser history
     * @param {array} visitedPaths - Paths visited in redirect chain (for circular detection)
     * @param {object} transitionOptions - View transition options { skipTransition }
     */
    async _matchAndExecute(location, pushState = true, visitedPaths = [], transitionOptions = {}) {
        // Check abort flag
        if (this._navigationAborted) {
            this._navigationAborted = false;
            return;
        }

        // Normalize trailing slash (strip unless root path)
        if (location.pathname !== '/' && location.pathname.endsWith('/')) {
            location.pathname = location.pathname.slice(0, -1);
        }

        // True when the browser moved the address before the router heard
        // of it: the first load, Back, Forward, a hash link.
        const moved = transitionOptions._moved || (!pushState && !transitionOptions._replace);

        // Send the visitor on to another path. When the browser is already
        // on the address being left, the target is written over it, so the
        // history holds no entry that only sends the visitor on again.
        const redirect = (path, query, hash) => this.navigate(path, {
            hash,
            _visitedPaths: [...visitedPaths, location.pathname],
            skipTransition: transitionOptions.skipTransition,
            replace: moved,
            _moved: moved,
            ...(query && { query })
        });

        // Find matching route
        let matchedRoute = null;
        let params = {};

        for (const route of this.routeTree) {
            const match = location.pathname.match(route.regex);
            if (match) {

                // Extract parameters and apply defaults
                params = this._extractParams(route.paramNames, match, route.defaults);
                matchedRoute = route;
                break;
            }
        }

        if (!matchedRoute) {
            wfWarn(`No route matched for path: ${location.pathname}`);

            // Dispatch route:notFound event
            this._dispatchRouteEvent('route:notFound', {
                path: location.pathname,
                query: location.query
            }, false);

            // Try default route - but only if:
            // 1. Default route is configured
            // 2. We're not already at the default route
            // 3. We haven't already tried the default route (prevent loops)
            // 4. A route is actually registered for the default path
            if (this.options.defaultRoute &&
                location.pathname !== this.options.defaultRoute &&
                !visitedPaths.includes(this.options.defaultRoute)) {

                // Check if default route is actually registered
                const defaultRouteExists = this.routeTree.some(route => {
                    const regex = route.regex;
                    return regex.test(this.options.defaultRoute);
                });

                if (defaultRouteExists) {
                    // The redirect is a navigation of its own: this one gives
                    // up the lock first, as the other redirects do, or the
                    // new one would wait for it until its retries ran out.
                    this.isNavigating = false;
                    return redirect(this.options.defaultRoute);
                } else {
                    if (__DEV__) wfWarn('Default route not registered, cannot redirect');
                }
            }
            return;
        }

        // Handle redirects
        if (matchedRoute.redirect) {
            // Substitute parameters in redirect path (e.g., /users/:id -> /users/123)
            let redirectPath = matchedRoute.redirect;
            if (params && Object.keys(params).length > 0) {
                Object.keys(params).forEach(key => {
                    // (?!\w): ':it' must not match inside ':item'
                    redirectPath = redirectPath.replace(new RegExp(`:${key}(?!\\w)`), () => params[key]);
                });
            }


            // Dispatch redirect event
            this._dispatchRedirect(location.pathname, redirectPath);

            // Clear isNavigating flag before redirect to prevent infinite loop
            this.isNavigating = false;
            // The query and the hash go along, unless the redirect names a
            // hash of its own
            return redirect(redirectPath, location.query,
                redirectPath.includes('#') ? '' : location.hash);
        }

        // Build route object
        const to = {
            path: location.pathname,
            hash: location.hash || '',
            params,
            query: location.query,
            meta: matchedRoute.meta,
            name: matchedRoute.name,
            matched: matchedRoute
        };

        const from = this.currentRoute;

        // A blocked navigation stays on the current route. navigate() has
        // not written the address yet, so there is nothing to undo. Back,
        // Forward and a hash link moved the address before the router heard
        // of it: step the history to the entry the view is on.
        const stay = () => {
            if (moved && from) this._stepToCurrent();
        };

        // An abort asked for while a guard was deciding ends the navigation
        // before the guard's answer is acted on, before the address or the
        // current route is written, as a guard that says no does.
        const aborted = () => {
            if (!this._navigationAborted) return false;
            this._navigationAborted = false;
            stay();
            return true;
        };

        // An object with no path, such as { name: 'login' }, is an answer the
        // router cannot act on. The guard did not say yes, so it blocks.
        const refused = (answer, context) => {
            if (!answer || typeof answer !== 'object') return false;
            wfError(WF_ERRORS.ROUTE_GUARD_ERROR, { ...(__DEV__ && {
                context: `${context} answered with an object that has no path, so the navigation was blocked`,
                suggestion: "Return true to allow, false to block, '/path' or { path: '/path', query } to redirect"
            }) });
            stay();
            return true;
        };

        // Run beforeLeave guard on current route (if any)
        if (from && from.matched && from.matched.beforeLeave) {
            try {
                const leaveResult = await from.matched.beforeLeave({ to, from });
                if (aborted()) return;
                if (leaveResult === false) {
                    return stay();
                }
                if (typeof leaveResult === 'string') {
                    this.isNavigating = false;
                    return redirect(leaveResult);
                }
                if (leaveResult && typeof leaveResult === 'object' && leaveResult.path) {
                    this.isNavigating = false;
                    return redirect(leaveResult.path, leaveResult.query);
                }
                if (refused(leaveResult, __DEV__ && `beforeLeave guard for ${from.path}`)) return;
            } catch (error) {
                wfError(WF_ERRORS.ROUTE_GUARD_ERROR, {
                    ...(__DEV__ && { context: `beforeLeave guard for ${from.path}` }),
                    cause: error
                });
                this._dispatchError(error, to, from);
                throw error;
            }
        }

        // Dispatch route:beforeChange event (cancelable via preventDefault)
        const shouldProceed = this._dispatchBeforeChange(to, from);
        if (!shouldProceed) {
            return stay();
        }

        // Shared guard result processing: false blocks, string redirects.
        // Returns true if navigation should stop (aborted, blocked or redirected).
        const processGuardResult = async (guardPromise, errorContext) => {
            try {
                const result = await guardPromise;
                if (aborted()) return true;
                if (result === false) {
                    stay();
                    return true;
                }
                if (typeof result === 'string') {
                    this.isNavigating = false;
                    await redirect(result);
                    return true;
                }
                if (result && typeof result === 'object' && result.path) {
                    this.isNavigating = false;
                    await redirect(result.path, result.query);
                    return true;
                }
                if (refused(result, errorContext)) return true;
            } catch (error) {
                wfError(WF_ERRORS.ROUTE_GUARD_ERROR, {
                    ...(__DEV__ && { context: errorContext }),
                    cause: error
                });
                this._dispatchError(error, to, from);
                throw error;
            }
            return false;
        };

        // Run beforeEach guards
        if (await processGuardResult(
            this._runBeforeGuards(to, from), 'beforeEach guard'
        )) return;

        // Run per-route beforeEnter guard
        if (matchedRoute.beforeEnter) {
            if (await processGuardResult(
                this._runBeforeEnter(matchedRoute.beforeEnter, to, from),
                `beforeEnter guard for ${matchedRoute.pattern}`
            )) return;
        }

        // Nothing below this point awaits before the handlers run.
        if (aborted()) return;

        // Take the place of the entry the browser is on. For navigate() it
        // is the entry being left, and the number is already this._pos. For
        // the first load, Back, Forward and a hash link it is the entry
        // arrived at, whose address is already right.
        this._pos = this._entryPos();

        // Update browser history or hash
        if (pushState) {
            // Save scroll position before navigation
            const scrollState = {
                scrollX: window.scrollX,
                scrollY: window.scrollY
            };

            // Build history state: scroll position + custom state from options
            const historyState = {
                path: location.pathname,
                ...scrollState,
                ...(transitionOptions._state || {}),
                wfPos: ++this._pos
            };

            const url = this.urlParser.buildUrl(location);

            if (this.options.mode === 'hash') {
                // In hash mode, update the hash (strip leading # since it's auto-added)
                const hashValue = url.startsWith('#') ? url.slice(1) : url;
                window.location.hash = hashValue;
                // Use replaceState to store scroll position and custom state
                // (setting hash directly doesn't preserve history.state)
                window.history.replaceState(historyState, '');
            } else {
                // In history mode, use pushState
                window.history.pushState(historyState, '', url);
            }
        } else if (transitionOptions._replace) {
            // navigate(path, { replace: true }): update the address bar in
            // place, without adding a history entry. pushState === false also
            // covers initial load and popstate, where the URL is already
            // correct and must be left untouched; hence the explicit
            // _replace flag rather than an unconditional else branch.
            const url = this.urlParser.buildUrl(location);
            const historyState = {
                path: location.pathname,
                ...(transitionOptions._state || {}),
                wfPos: this._pos
            };
            if (this.options.mode === 'hash') {
                // location.replace() writes over the current entry; setting
                // location.hash would add one. The full address keeps a
                // <base> element from moving the page.
                const hashValue = url.startsWith('#') ? url.slice(1) : url;
                window.location.replace(window.location.href.split('#')[0] + '#' + hashValue);
                window.history.replaceState(historyState, '');
            } else {
                window.history.replaceState(historyState, '', url);
            }
        }

        // Update current route
        this.previousRoute = this.currentRoute;
        this.currentRoute = to;

        // Execute handlers with optional view transition
        await this._executeWithViewTransition(
            async () => {
                // Execute parent handlers first, then child handler
                await this._executeHandlerChain(matchedRoute, to, from);
            },
            {
                from,
                to,
                route: matchedRoute,
                skipTransition: transitionOptions.skipTransition
            }
        );

        // Run afterEach hooks
        this._runAfterHooks(to, from);

        // Dispatch route:afterChange event (not cancelable)
        this._dispatchAfterChange(to, from);

        // Handle scroll behavior (pass savedPosition from popstate or hash)
        this._handleScrollBehavior(to, from, transitionOptions._savedPosition || null);
    }

    /**
     * Run beforeEach guards (return-based API)
     * Guards return:
     *   - undefined/null/true = allow navigation
     *   - false = block navigation
     *   - string = redirect to that path
     *   - object = redirect with { path, query, ... }
     */
    async _runBeforeGuards(to, from) {
        for (const guard of this.guards.beforeEach) {
            try {
                // Call guard and get return value
                const result = await guard({ to, from });

                // Handle guard result
                if (result === false) {
                    return false; // Block navigation
                }
                if (typeof result === 'string') {
                    return result; // Redirect to path
                }
                if (result && typeof result === 'object') {
                    return result; // Redirect with options
                }
                // undefined, null, or true = continue to next guard
            } catch (error) {
                wfError(WF_ERRORS.ROUTE_GUARD_ERROR, {
                    ...(__DEV__ && { context: 'beforeEach guard' }),
                    cause: error
                });
                throw error;
            }
        }

        return true; // All guards passed, allow navigation
    }

    /**
     * Run beforeEnter guard (return-based API)
     * Guard returns:
     *   - undefined/null/true = allow navigation
     *   - false = block navigation
     *   - string = redirect to that path
     *   - object = redirect with options
     */
    async _runBeforeEnter(guard, to, from) {
        try {
            // Call guard and get return value
            const result = await guard({ to, from, params: to.params, query: to.query });
            return result; // Return whatever the guard returned
        } catch (error) {
            wfError(WF_ERRORS.ROUTE_GUARD_ERROR, {
                ...(__DEV__ && { context: `beforeEnter guard for ${to.path}` }),
                cause: error
            });
            throw error;
        }
    }

    /**
     * Run afterEach hooks
     */
    _runAfterHooks(to, from) {
        this.guards.afterEach.forEach(hook => {
            try {
                hook({ to, from });
            } catch (error) {
                wfError(WF_ERRORS.ROUTE_HOOK_ERROR, {
                    ...(__DEV__ && { context: 'afterEach hook' }),
                    cause: error
                });
            }
        });
    }

    /**
     * Handle scroll behavior
     * @param {object} to - Target route
     * @param {object} from - Source route
     * @param {object|null} savedPosition - Saved scroll position from history state ({ x, y })
     */
    _handleScrollBehavior(to, from, savedPosition = null) {
        if (!this.options.scrollBehavior) {
            // Default behavior: hash fragment scrolling, then scroll to top
            if (to.hash) {
                this._scrollToHash(to.hash);
                return;
            }
            window.scrollTo(0, 0);
            return;
        }

        try {
            const position = this.options.scrollBehavior(to, from, savedPosition);
            if (position) {
                if (position.selector || position.el) {
                    const selector = position.selector || position.el;
                    const element = document.querySelector(selector);
                    if (element) {
                        element.scrollIntoView({ behavior: 'smooth' });
                    }
                } else {
                    window.scrollTo(position.x || 0, position.y || 0);
                }
            }
        } catch (error) {
            wfError(WF_ERRORS.ROUTE_SCROLL_ERROR, {
                cause: error
            });
        }
    }

    /**
     * Scroll to a hash fragment element, with deferred retry if element doesn't exist yet
     * (handles async content loading where target element may not be in DOM immediately)
     * @private
     * @param {string} hash - Hash selector (e.g., '#section-id')
     * @param {number} retries - Number of retries remaining
     */
    _scrollToHash(hash, retries = 10) {
        try {
            const el = document.querySelector(hash);
            if (el) {
                el.scrollIntoView({ behavior: 'smooth' });
                return;
            }
        } catch (e) {
            // Invalid selector; don't retry
            return;
        }

        // Element not found yet; retry after content may have loaded
        if (retries > 0) {
            this._scrollHashTimerId = setTimeout(() => this._scrollToHash(hash, retries - 1), 100);
        }
    }

    /**
     * Execute handler chain (parent handlers first, then child)
     * @private
     */
    async _executeHandlerChain(matchedRoute, to, from) {
        // Build chain of routes from root to leaf
        const chain = [];
        let currentRoute = matchedRoute;

        while (currentRoute) {
            chain.unshift(currentRoute); // Add to beginning of array
            currentRoute = currentRoute.parent;
        }

        // Execute handlers in order (parent to child)
        let lastContent = null;
        for (const route of chain) {
            if (route.handler) {
                try {
                    const result = await route.handler({
                        params: to.params,
                        query: to.query,
                        path: to.path,
                        hash: to.hash,
                        meta: to.meta,
                        from
                    });

                    // If handler returns content (string), store it for outlet update
                    if (typeof result === 'string') {
                        lastContent = result;
                    }
                } catch (error) {
                    wfError(WF_ERRORS.ROUTE_HANDLER_ERROR, {
                        ...(__DEV__ && { context: `Route handler for "${route.pattern}"` }),
                        cause: error
                    });
                }
            }

            // Handle component loading
            if (route.component) {
                await this._loadComponent(route, to, from);
            }
        }

        // Update outlet with the last content returned by handlers
        if (lastContent !== null) {
            this._updateOutlet(lastContent);
        }
    }

    /**
     * Load a lazy component with timeout and error handling
     * @private
     */
    async _loadComponent(route, to, from) {
        // Call onLoadingStart callback
        if (this.options.onLoadingStart) {
            try {
                this.options.onLoadingStart(to, from);
            } catch (error) {
                wfError(WF_ERRORS.ROUTE_HOOK_ERROR, {
                    ...(__DEV__ && { context: 'onLoadingStart callback' }),
                    cause: error
                });
            }
        }

        let timeoutId = null;

        try {
            // Set up timeout callback if configured
            if (this.options.loadingTimeout > 0) {
                timeoutId = setTimeout(() => {
                    if (this.options.onLoadingTimeout) {
                        try {
                            this.options.onLoadingTimeout(to, from);
                        } catch (error) {
                            wfError(WF_ERRORS.ROUTE_HOOK_ERROR, {
                                ...(__DEV__ && { context: 'onLoadingTimeout callback' }),
                                cause: error
                            });
                        }
                    }
                }, this.options.loadingTimeout);
            }

            // Load the component
            const componentPromise = typeof route.component === 'function'
                ? route.component()
                : Promise.resolve(route.component);

            // Wait for component to load (timeout doesn't reject, just fires callback)
            const componentModule = await componentPromise;

            // Clear timeout if it hasn't fired
            if (timeoutId) {
                clearTimeout(timeoutId);
            }

            // Call onLoadingEnd callback
            if (this.options.onLoadingEnd) {
                try {
                    this.options.onLoadingEnd(to, from);
                } catch (error) {
                    wfError(WF_ERRORS.ROUTE_HOOK_ERROR, {
                        ...(__DEV__ && { context: 'onLoadingEnd callback' }),
                        cause: error
                    });
                }
            }

            // Initialize the component if it has an init method
            if (componentModule && componentModule.default && componentModule.default.init) {
                try {
                    await componentModule.default.init({
                        params: to.params,
                        query: to.query,
                        path: to.path,
                        hash: to.hash,
                        meta: to.meta,
                        from
                    });
                } catch (error) {
                    wfError(WF_ERRORS.ROUTE_COMPONENT_ERROR, {
                        ...(__DEV__ && { context: `Component init for "${route.pattern}"` }),
                        cause: error
                    });
                }
            }

        } catch (error) {
            // Clear timeout on error
            if (timeoutId) {
                clearTimeout(timeoutId);
            }

            // Call onLoadingError callback
            if (this.options.onLoadingError) {
                try {
                    this.options.onLoadingError(to, error);
                } catch (cbError) {
                    wfError(WF_ERRORS.ROUTE_HOOK_ERROR, {
                        ...(__DEV__ && { context: 'onLoadingError callback' }),
                        cause: cbError
                    });
                }
            }

            wfError(WF_ERRORS.ROUTE_COMPONENT_ERROR, {
                ...(__DEV__ && { context: `Loading component for "${route.pattern}"` }),
                cause: error
            });

            // Re-throw to prevent navigation completion if component fails to load
            throw error;
        }
    }

    /**
     * Resolve named route to location
     */
    _resolveNamedRoute(name, params = {}, query = {}) {
        const route = this._namedRoutes.get(name);
        if (!route) {
            let suggestion;
            if (__DEV__) {
                // Suggest similar route names
                const suggestions = findSimilarRouteNames(this._namedRoutes, name);
                suggestion = 'Check route name spelling or register the route';

                if (suggestions.length > 0) {
                    suggestion = `Did you mean: ${suggestions.join(', ')}?`;
                } else if (this._namedRoutes.size > 0) {
                    const allNames = Array.from(this._namedRoutes.keys()).slice(0, 5);
                    suggestion = `Available routes: ${allNames.join(', ')}`;
                }
            }

            wfError(WF_ERRORS.NAMED_ROUTE_NOT_FOUND, { ...(__DEV__ && {
                context: name,
                suggestion
            }) });
            return { pathname: '/', query: {} };
        }

        const pathname = this._fillPattern(route, params);
        if (pathname === null) return null;

        return { pathname, query: query || {} };
    }

    /**
     * Fill a route pattern's :params. Returns null, with a warning, for a
     * value no URL can carry: a required param that is missing, null or
     * empty, an object or array, or '.' / '..' (the URL parser reads those,
     * and '%2e' spellings of them, as path navigation, not as a segment).
     * An optional param with no value drops its segment.
     * @private
     */
    _fillPattern(route, params = {}) {
        let path = route.pattern;
        for (const name of route.paramNames) {
            const slot = new RegExp(`:${name}(\\?)?(?!\\w)`);
            const found = path.match(slot);
            if (!found) continue; // wildcard pathMatch has no :slot
            const value = params ? params[name] : undefined;
            if (value === undefined || value === null || value === '') {
                if (found[1]) {
                    path = path.replace(`/:${name}?`, '').replace(`:${name}?`, '');
                    continue;
                }
            } else if (typeof value !== 'object' && value !== '.' && value !== '..') {
                const text = encodeURIComponent(value);
                path = path.replace(slot, () => text);
                continue;
            }
            wfError(WF_ERRORS.ROUTE_PARAM_REFUSED, {
                warn: true,
                ...(__DEV__ && {
                    context: `Route "${route.name || route.pattern}": param "${name}" is ${value === undefined ? 'missing'
                        : value !== null && typeof value === 'object' ? 'an object' : JSON.stringify(value)}; no URL was built`,
                    suggestion: 'A required param needs a value a path segment can hold: text or a number, and not "." or ".."'
                })
            });
            return null;
        }
        return path;
    }

    /**
     * Check if two locations are the same
     */
    _isSameLocation(route1, route2) {
        // Compared as the browser writes a path: navigate('/users/a b') and
        // the '/users/a%20b' the address bar reports for it are one place
        // (in hash mode the handler ran twice, once for each spelling).
        const samePath = browserPath(route1.path) === browserPath(route2.pathname || route2.path);
        const sameHash = (route1.hash || '') === (route2.hash || '');
        if (!samePath || !sameHash) return false;

        // Key-order-insensitive query comparison
        const q1 = route1.query || {};
        const q2 = route2.query || {};
        const keys1 = Object.keys(q1);
        const keys2 = Object.keys(q2);
        if (keys1.length !== keys2.length) return false;
        for (const key of keys1) {
            if (q1[key] !== q2[key]) return false;
        }
        return true;
    }

    /**
     * Convert route pattern to regex (reused from Router.js)
     */
    _patternToRegex(pattern) {
        if (pattern === '/') {
            return /^\/$/;
        }

        // Handle wildcards
        if (pattern === '*') {
            return /.+/; // Match any non-empty path (catch-all / 404)
        }

        if (pattern.includes('*')) {
            // Convert /docs/* to regex; capture rest of path
            const regexPattern = pattern
                .replace(/\//g, '\\/')
                .replace(/\*/g, '(.+)');
            return new RegExp(`^${regexPattern}$`);
        }

        // Convert :param and :param? to capture groups
        // Order matters: escape slashes first, then handle parameters
        let regexPattern = pattern
            .replace(/\//g, '\\/')                           // Escape slashes first
            .replace(/\\\/:(\w+)\?/g, '(?:\\/([^/]+))?')     // Optional param with slash: \/:param? -> (?:\/([^/]+))?
            .replace(/:(\w+)\?/g, '([^/]*)')                 // Optional param without slash: :param? -> ([^/]*)
            .replace(/:(\w+)/g, '([^/]+)');                  // Required param :param -> ([^/]+)

        return new RegExp(`^${regexPattern}$`);
    }

    /**
     * Extract parameter names from pattern
     */
    _extractParamNames(pattern) {
        const names = [];
        const regex = /:(\w+)/g;
        let match;
        while ((match = regex.exec(pattern)) !== null) {
            names.push(match[1]);
        }

        // Handle wildcard
        if (pattern.includes('*')) {
            names.push('pathMatch');
        }

        return names;
    }

    /**
     * Extract parameter values from regex match, applying defaults for missing values
     * @param {Array} paramNames - Parameter names from pattern
     * @param {Array} match - Regex match result
     * @param {Object} defaults - Default parameter values
     * @returns {Object} - Extracted parameters with defaults applied
     */
    _extractParams(paramNames, match, defaults = {}) {
        const params = {};

        for (let i = 0; i < paramNames.length; i++) {
            const paramName = paramNames[i];
            const matchedValue = match[i + 1]; // match[0] is full match

            // Use matched value if present, otherwise fall back to default
            // Decoded, so a handler gets the value whichever way the
            // navigation arrived (a page load and history hand over the
            // percent-encoded path; navigate('/users/a b') does not), and a
            // value round-trips through getRouteUrl.
            if (matchedValue !== undefined && matchedValue !== '') {
                params[paramName] = safeDecode(matchedValue);
            } else if (defaults[paramName] !== undefined) {
                params[paramName] = defaults[paramName];
            }
        }

        return params;
    }
}

/**
 * Find similar route names using simple string matching (development
 * builds only: the names feed a wfError suggestion)
 * @private
 */
function findSimilarRouteNames(namedRoutes, targetName, maxSuggestions = 3) {
    const allNames = Array.from(namedRoutes.keys());
    const suggestions = [];

    for (const name of allNames) {
        // Calculate similarity score (0-1)
        const similarity = calculateStringSimilarity(targetName, name);

        // Consider names with >40% similarity
        if (similarity > 0.4) {
            suggestions.push({ name, similarity });
        }
    }

    // Sort by similarity and return top N
    return suggestions
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, maxSuggestions)
        .map(s => s.name);
}

/**
 * Calculate string similarity using simple character matching
 * @private
 */
function calculateStringSimilarity(str1, str2) {
    str1 = str1.toLowerCase();
    str2 = str2.toLowerCase();

    // Exact match
    if (str1 === str2) return 1.0;

    // Check if one contains the other
    if (str1.includes(str2) || str2.includes(str1)) {
        return 0.8;
    }

    // Calculate character overlap
    const chars1 = new Set(str1.split(''));
    const chars2 = new Set(str2.split(''));

    let overlap = 0;
    for (const char of chars1) {
        if (chars2.has(char)) overlap++;
    }

    const maxLength = Math.max(str1.length, str2.length);
    return overlap / maxLength;
}

/**
 * URLParser - URL Parsing and Building Utility
 *
 * Handles both history mode (pathname) and hash mode (#/path) URLs,
 * providing a unified interface for the RouteManager.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * URL MODES
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * History Mode (mode: 'history'):
 *   URL: https://example.com/users/123?tab=posts
 *   Parsed: { pathname: '/users/123', query: { tab: 'posts' } }
 *
 * Hash Mode (mode: 'hash'):
 *   URL: https://example.com/#/users/123?tab=posts
 *   Parsed: { pathname: '/users/123', query: { tab: 'posts' } }
 *
 * In both modes a fragment after the route is parsed as `hash`:
 *   /users/123?tab=posts#top and #/users/123?tab=posts#top → hash: '#top'
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * BASE PATH HANDLING
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * When base is set (e.g., '/app'), it's stripped during parsing:
 *   URL: /app/users/123 → pathname: /users/123
 *
 * And prepended during building:
 *   pathname: /users/123 → URL: /app/users/123
 *
 * @class URLParser
 */
class URLParser {
    constructor(base = '/', mode = 'history') {
        this.base = base;
        this.mode = mode;
    }

    /**
     * Parse location object or URL
     */
    parse(location) {
        let pathname, search, fragment = '';

        // Hash mode: the whole route is inside the address's hash. Its own
        // fragment starts at the next '#', and its query at the first '?'
        // before that.
        const fromHash = (hash) => {
            [, pathname, search = '', fragment = ''] = /^#?([^?#]*)(\?[^#]*)?(#.*)?/.exec(hash);
            pathname = pathname || '/';
        };

        if (typeof location === 'string') {
            const url = new URL(location, window.location.origin);
            if (this.mode === 'hash') {
                fromHash(url.hash);
            } else {
                pathname = url.pathname;
                search = url.search;
                fragment = url.hash || '';
            }
        } else if (location.pathname !== undefined) {
            // Check if this is window.location (has .hash property) or a plain object
            if (this.mode === 'hash' && location.hash !== undefined) {
                // Parsing from window.location in hash mode - use hash
                fromHash(location.hash);
            } else {
                // Parsing from plain object or history mode - use pathname
                pathname = location.pathname;
                search = location.search || '';
                fragment = location.hash || '';
            }
        } else {
            pathname = '/';
            search = '';
        }

        // In hash mode, extract fragment hash from within the pathname (e.g. /page#section)
        if (this.mode === 'hash') {
            const fragIdx = pathname.indexOf('#');
            if (fragIdx >= 0) {
                fragment = pathname.slice(fragIdx);
                pathname = pathname.slice(0, fragIdx);
            }
        }

        // Strip base path if present, at a segment boundary: base '/app'
        // owns '/app' and '/app/x', not '/application'
        const b = this.base;
        if (b !== '/' && pathname.startsWith(b) &&
            (b.endsWith('/') || pathname.length === b.length || pathname[b.length] === '/')) {
            pathname = pathname.slice(this.base.length) || '/';
        }

        // Parse query parameters
        const query = this._parseQuery(search);

        return {
            pathname,
            query,
            hash: fragment
        };
    }

    /**
     * Build URL from location
     */
    buildUrl(location) {
        let url = this.base !== '/' ? this.base + location.pathname : location.pathname;

        url += queryString(location.query);

        // Add hash fragment
        if (location.hash) {
            url += location.hash.startsWith('#') ? location.hash : '#' + location.hash;
        }

        // In hash mode, prefix with #
        if (this.mode === 'hash') {
            return '#' + url;
        }

        return url;
    }

    /**
     * Parse query string into object
     * Supports array params: tags[]=a&tags[]=b and duplicate keys: tag=a&tag=b
     */
    _parseQuery(search) {
        const query = {};

        if (!search || search === '?') {
            return query;
        }

        // Remove leading '?'
        const queryString = search.startsWith('?') ? search.slice(1) : search;

        // Parse parameters (handle duplicates → arrays). A plus in a query
        // is a space, as a GET form writes it. A literal plus arrives as
        // %2B, which the replacement leaves alone and the decode below
        // turns back into a plus.
        queryString.split('+').join(' ').split('&').forEach(pair => {
            const eqIndex = pair.indexOf('=');
            const key = eqIndex >= 0 ? pair.slice(0, eqIndex) : pair;
            const value = eqIndex >= 0 ? pair.slice(eqIndex + 1) : '';
            if (key) {
                const decodedKey = safeDecode(key);
                const decodedValue = safeDecode(value);
                // Own keys only: `in` also finds Object.prototype's members,
                // so `?toString=a` read as a second occurrence.
                if (Object.prototype.hasOwnProperty.call(query, decodedKey)) {
                    // Convert to array on second occurrence
                    if (Array.isArray(query[decodedKey])) {
                        query[decodedKey].push(decodedValue);
                    } else {
                        query[decodedKey] = [query[decodedKey], decodedValue];
                    }
                } else if (decodedKey === '__proto__') {
                    // Assigning would replace the object's prototype; keep
                    // the URL's key as a key.
                    Object.defineProperty(query, decodedKey, { value: decodedValue, enumerable: true, writable: true, configurable: true });
                } else {
                    query[decodedKey] = decodedValue;
                }
            }
        });

        return query;
    }
}

// ==================== WILDFLOWERJS INTEGRATION ====================

/**
 * Framework Integration - Automatic onRouteChange Hook Support
 *
 * Provides seamless integration between RouteManager and WildflowerJS components
 * by listening for framework lifecycle events and wiring up route change handlers.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * HOW IT WORKS
 * ─────────────────────────────────────────────────────────────────────────────
 *
 *   Component Definition                    RouteManager
 *         │                                      │
 *         ▼                                      │
 *   ┌─────────────────┐                          │
 *   │ onRouteChange() │                          │
 *   │ defined in      │                          │
 *   │ component       │                          │
 *   └────────┬────────┘                          │
 *            │                                   │
 *            ▼ wildflower:componentInit          │
 *   ┌────────────────────────────────────────────┼────────┐
 *   │  setupRouteListener(instance)              │        │
 *   │  • Checks if onRouteChange exists          │        │
 *   │  • Creates bound handler                   │        │
 *   │  • Adds route:afterChange listener         │        │
 *   └────────────────────────────────────────────┼────────┘
 *            │                                   │
 *            │    Navigation occurs              │
 *            │◀──────────────────────────────────┤
 *            │    route:afterChange dispatched   │
 *            ▼                                   │
 *   ┌────────────────────────────────────────────┐
 *   │  Component's onRouteChange(to, from)      │
 *   │  called with route details                │
 *   └────────────────────────────────────────────┘
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * USAGE IN COMPONENTS
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * @example
 * ```javascript
 * wildflower.component('navigation-manager', {
 *     state: { currentPath: '/' },
 *
 *     // Called automatically on every navigation
 *     onRouteChange(to, from) {
 *         this.state.currentPath = to.path;
 *
 *         // Access route details
 *         console.log('Params:', to.params);
 *         console.log('Query:', to.query);
 *         console.log('Meta:', to.meta);
 *     }
 * });
 * ```
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * AUTOMATIC CLEANUP
 * ─────────────────────────────────────────────────────────────────────────────
 *
 * When a component is destroyed (wildflower:componentDestroy), its route
 * change listener is automatically removed to prevent memory leaks.
 *
 * @namespace RouteManager._frameworkIntegration
 */
RouteManager._frameworkIntegration = {
    /**
     * Set up route change listener for a component instance
     * @param {Object} instance - WildflowerJS component instance
     */
    setupRouteListener(instance) {
        const { definition, context } = instance;

        // Check if component has onRouteChange hook
        if (typeof definition.onRouteChange !== 'function') {
            return;
        }

        // Create bound handler - bind to context so 'this' works properly in the hook
        const boundHandler = (event) => {
            try {
                const { to, from } = event.detail;
                // Call the hook from definition but bound to context (so 'this' works)
                definition.onRouteChange.call(context, to, from);
            } catch (error) {
                wfError(WF_ERRORS.ROUTE_HOOK_ERROR, { ...(__DEV__ && { context: `onRouteChange (${instance.name})` }), cause: error });
            }
        };

        // Store reference for cleanup
        instance._routeChangeHandler = boundHandler;

        // Add listener
        document.addEventListener('route:afterChange', boundHandler);
    },

    /**
     * Clean up route change listener for a component instance
     * @param {Object} instance - WildflowerJS component instance
     */
    cleanupRouteListener(instance) {
        if (instance._routeChangeHandler) {
            document.removeEventListener('route:afterChange', instance._routeChangeHandler);
            instance._routeChangeHandler = null;
        }
    },

    /**
     * Initialize framework integration by listening to component lifecycle events
     */
    init() {
        // Listen for component initialization
        document.addEventListener('wildflower:componentInit', (event) => {
            const { instance } = event.detail;
            if (instance) {
                RouteManager._frameworkIntegration.setupRouteListener(instance);
            }
        });

        // Listen for component destruction
        document.addEventListener('wildflower:componentDestroy', (event) => {
            const { instance } = event.detail;
            if (instance) {
                RouteManager._frameworkIntegration.cleanupRouteListener(instance);
            }
        });
    }
};

// Auto-initialize framework integration
// Headless host (a Web Worker): no document, no components, nothing to wire.
if (typeof document !== 'undefined') RouteManager._frameworkIntegration.init();

// ==================== WILDFLOWER.CREATEROUTER() FACTORY ====================

/**
 * Factory function to create a router instance.
 *
 * Auto-initializes only when `routes:` is provided (declarative form). When
 * called without `routes:`, the staged form is assumed; register routes via
 * `.onRoute(...)` and then call `router.init()` yourself. Auto-initializing
 * an empty route tree would emit "No route matched" warnings on every page
 * load.
 *
 * @param {object} options - Router configuration options
 * @returns {RouteManager} - Router instance (initialized iff `routes:` was provided)
 *
 * @example
 * // Declarative (auto-initialized)
 * const router = wildflower.createRouter({
 *     mode: 'history',
 *     routes: [
 *         { path: '/',      handler: () => '<div>Home</div>' },
 *         { path: '/about', handler: () => '<div>About</div>' }
 *     ]
 * });
 *
 * @example
 * // Staged (caller controls init timing)
 * const router = wildflower.createRouter({ mode: 'history' });
 * router.onRoute('/', { handler: ... });
 * router.onRoute('/users/:id', { handler: ... });
 * router.init();
 */
RouteManager.create = function(options = {}) {
    const router = new RouteManager(options);
    if (options.routes && Array.isArray(options.routes) && options.routes.length > 0) {
        router.init();
    }
    // Store reference for DevTools introspection
    RouteManager._activeRouter = router;
    return router;
};

export default RouteManager;
