// WildflowerJS editor typings for the script-tag global `wildflower`.
//
// This file is a global (non-module) declaration, so any editor that reads
// .d.ts files in the project (PHPStorm/WebStorm, VS Code) completes
// `wildflower.*`, the option keys of component/store/query/plugin
// definitions, and `this.*` inside methods, without any TypeScript in the
// app. Inside a definition, `this` is the component's own state, computed
// values, methods, pools, and stores, inferred from the literal you pass.
//
// Self-contained: routing and directive types are declared below, so the
// file can be copied anywhere. Shipped in the npm package as
// types/wildflower.global.d.ts (opt-in; the module typings in
// types/wildflowerJS.d.ts stay the package's `types` entry).

declare namespace WF {
    type AnyFn = (...args: any[]) => any;

    /** Computed getters read as values on `this`; item-level computeds (fn(item)) stay callable. */
    type Getters<C> = { readonly [K in keyof C]: C[K] extends () => infer R ? R : C[K] };

    // ── Actions ──────────────────────────────────────────────────────────

    /** Third argument of a `data-action` handler. Inside a list or query row, `item` is the row. */
    interface ActionDetails<T = any> {
        item: T;
        index: number;
        list: T[] | null;
        length?: number;
        first?: boolean;
        last?: boolean;
        context?: any;
    }

    type ActionHandler<T = any> = (event: Event, element: HTMLElement, details: ActionDetails<T>) => any;

    /** A `data-action` inside a pool template receives the entity first. */
    type PoolActionHandler<T = any> = (item: T, event: Event) => any;

    // ── this.$el ─────────────────────────────────────────────────────────

    /** jQuery-like wrapper scoped to the component element. Events are removed on destroy. */
    interface DollarEl {
        /** First matched element, or null. Typed as HTMLElement, which is what
         *  callers hand to third-party libraries and read layout from. */
        readonly el: HTMLElement | null;
        readonly length: number;
        get(index: number): HTMLElement | undefined;
        each(fn: (el: HTMLElement, index: number) => void): DollarEl;
        addClass(names: string): DollarEl;
        removeClass(names: string): DollarEl;
        toggleClass(name: string): DollarEl;
        css(prop: string, value: string): DollarEl;
        css(props: Record<string, string>): DollarEl;
        attr(name: string, value: string): DollarEl;
        text(value: string): DollarEl;
        /** Sets innerHTML and scans the result for components. */
        html(value: string): DollarEl;
        /** Sets the value and dispatches `input`, so `data-model` sees it. */
        val(value: string): DollarEl;
        show(): DollarEl;
        hide(): DollarEl;
        on(event: string, handler: (event: Event) => void): DollarEl;
        off(event: string, handler?: (event: Event) => void): DollarEl;
        trigger(event: string): DollarEl;
        find(selector: string): DollarEl;
        parent(): DollarEl;
        closest(selector: string): DollarEl;
        children(): DollarEl;
    }

    // ── Props, watch, rules ──────────────────────────────────────────────

    type PropType =
        | 'string' | 'number' | 'boolean' | 'array' | 'object' | 'function' | 'any'
        | StringConstructor | NumberConstructor | BooleanConstructor
        | ArrayConstructor | ObjectConstructor | FunctionConstructor;

    interface PropConfig {
        type?: PropType;
        required?: boolean;
        default?: any;
        validator?(value: any): boolean;
    }

    /** Keys are state paths; append `:immediate` to run once on init. Never watch a numeric list index. */
    interface WatchHandlers {
        [pathWithModifier: string]: (newValue: any, oldValue: any) => void;
    }

    /**
     * Cross-field form rule. The key is the user-facing message. A function
     * form runs with the component as `this`; it is declared `any` here so
     * that a rule reading `this` does not take part in inferring the
     * component's own type.
     */
    interface RuleConfig {
        check: string | ((this: any) => boolean);
        when?: string | ((this: any) => boolean);
        message?: string;
        fields?: string[];
    }

    // ── Pools ────────────────────────────────────────────────────────────

    /** Shared shape for every entity in a pool: state defaults, per-entity computeds, and methods. */
    interface EntityShape<T = any> {
        state?: Partial<T>;
        computed?: Record<string, (this: T & Record<string, any>) => any>;
        [method: string]: any;
    }

    interface PoolConfig<T = any> {
        /** Method name on the component, or a function. */
        onAdd?: string | ((item: T) => void);
        /** Fires before each removal. */
        onRemove?: string | ((item: T) => void);
        /** Fires once on clear(), skipping onRemove. */
        onClear?: string | (() => void);
        /** Shared object read in templates as `props.x`. */
        props?: Record<string, any>;
        entity?: EntityShape<T>;
    }

    /** Runtime pool. Entities are plain objects; mutate them and let the frame loop flush, or call markDirty(). */
    interface PoolHandle<T = any> {
        push(item: T | T[]): T | T[];
        /** Alias of push(). */
        add(item: T | T[]): T | T[];
        remove(key: string | number): void;
        get(key: string | number): T | undefined;
        /** Entity by DOM position. Pools use swap-with-last removal, so positions are not stable. */
        at(index: number): T | undefined;
        update(key: string | number, patch: Partial<T>): void;
        /** Re-render one entity. The first call switches the pool to targeted mode for good. */
        markDirty(key: string | number): void;
        swap(key1: string | number, key2: string | number): boolean;
        clear(): void;
        getElement(key: string | number): HTMLElement | undefined;
        /** Raw backing array. Order changes on remove. */
        readonly items: T[];
        /** Reactive in computeds. `items.length` is not. */
        readonly length: number;
        /** Alias of length. */
        readonly size: number;
        /**
         * Goes up whenever the pool changes through its API. Compare it with a
         * value you kept to learn whether the pool changed. An in-place change
         * counts once markDirty() or update() reports it. Not a reactive source.
         */
        readonly version: number;
        props: Record<string, any>;
        onChange: ((pool: PoolHandle<T>) => void) | null;
        [Symbol.iterator](): Iterator<T>;
        filter(fn: (item: T) => boolean): T[];
        map<R>(fn: (item: T) => R): R[];
        find(fn: (item: T) => boolean): T | undefined;
        forEach(fn: (item: T) => void): void;
        some(fn: (item: T) => boolean): boolean;
        every(fn: (item: T) => boolean): boolean;
        reduce<R>(fn: (acc: R, item: T) => R, initial: R): R;
    }

    type PoolHandles<P> = P extends string[]
        ? Record<string, PoolHandle>
        : { [K in keyof P]: PoolHandle<any> };

    // ── Stores ───────────────────────────────────────────────────────────

    interface StoreBase<S = any> {
        state: S;
        isReady(): boolean;
        waitForReady(): Promise<void>;
        subscribe(path: string, callback: (newValue: any, oldValue: any, path: string) => void): () => void;
    }

    /** A store as returned by getStore(): state fields, computeds, and methods sit directly on it. */
    type StoreHandle<S = any> = StoreBase<S> & S & Record<string, any>;

    type StoreHandles<Sub> = Sub extends string[]
        ? Record<string, StoreHandle>
        : { [K in keyof Sub]: StoreHandle };

    type StoreThis<S, C, M> = StoreBase<S> & S & Getters<C> & M;

    interface StoreDefinition<S, C> {
        state?: S;
        computed?: C;
        watch?: WatchHandlers;
        /** Other stores this store reads through `this.stores`. */
        subscribe?: Record<string, string[] | boolean> | string[];
        /** localStorage key. With autoSave, state is written on every change and restored on load. */
        storageKey?: string;
        autoSave?: boolean;
        init?(): void | Promise<void>;
        destroy?(): void;
        beforeDestroy?(): void;
        /** Runs every animation frame. dt in ms (clamped to 250), now from performance.now(). */
        tick?(dt: number, now: number): void;
    }

    // ── Components ───────────────────────────────────────────────────────

    interface ComponentBase<S, P, Sub> {
        readonly id: string;
        readonly name: string;
        readonly element: HTMLElement;
        state: S;
        /** Read-only props from data-prop-* / data-props. */
        readonly props: Record<string, any>;
        pools: PoolHandles<P>;
        /** Present when the definition has a `subscribe` block. */
        stores: StoreHandles<Sub>;
        getStore<T = any>(name?: string): StoreHandle<T>;
        /** Any pool by name, including markup-only pools. */
        getPool<T = any>(name: string): PoolHandle<T> | undefined;
        $el(selector?: string | Element): DollarEl;
        /** Child-to-parent event. The parent handles it as onEventName(detail). */
        emit(eventName: string, detail?: any): boolean;
        external(entityNameOrId: string, path: string, value?: any): any;
        /** The list row this component was rendered inside, if any. */
        readonly listItem: any;
        /** Set by data-validate-on forms. */
        formValid: boolean;
        validationErrors: Record<string, string>;
    }

    type ComponentThis<S, C, P, Sub, M> = ComponentBase<S, P, Sub> & S & Getters<C> & M;

    // ── Deriving `this` from the definition ──────────────────────────────
    //
    // One type parameter instead of five. The editor prints a signature by
    // expanding every type argument, so five of them produced a 300-character
    // popup on every keystroke inside a definition. Pulling the parts out of
    // the definition with conditional types keeps the same inference and
    // leaves one thing to print.

    /** Keys the framework owns, so whatever is left is the author's methods. */
    type ReservedKey =
        | 'state' | 'computed' | 'props' | 'pools' | 'subscribe' | 'watch' | 'rules'
        | 'types' | 'subscribeTimeout' | 'uses' | 'root' | 'storageKey' | 'autoSave'
        | 'init' | 'beforeInit' | 'destroy' | 'beforeDestroy' | 'onUpdate' | 'beforeUpdate'
        | 'onError' | 'tick' | 'onStoreUpdate' | 'onPropsChange' | 'onRouteChange';

    type StateOf<D> = D extends { state: infer S } ? S : {};
    type ComputedOf<D> = D extends { computed: infer C } ? C : {};
    type PoolsOf<D> = D extends { pools: infer P } ? P : {};
    type SubscribeOf<D> = D extends { subscribe: infer S } ? S : {};
    type MethodsOf<D> = Omit<D, ReservedKey>;

    /** What `this` is inside a component method, derived from the literal. */
    type ComponentSelf<D> =
        ComponentBase<StateOf<D>, PoolsOf<D>, SubscribeOf<D>>
        & StateOf<D>
        & Getters<ComputedOf<D>>
        & MethodsOf<D>;

    /** What `this` is inside a store method. */
    type StoreSelf<D> = StoreBase<StateOf<D>> & StateOf<D> & Getters<ComputedOf<D>> & MethodsOf<D>;

    /** The definition as the call takes it: the literal, bound to its own `this`. */
    type ComponentArg<D> = D & ThisType<ComponentSelf<D>>;
    type StoreArg<D> = D & ThisType<StoreSelf<D>>;

    /** What `store()` hands back: state, computed values, and methods on one object. */
    type StoreOf<D> = StoreHandle<StateOf<D>> & Getters<ComputedOf<D>> & MethodsOf<D>;

    interface PropsChangeInfo {
        changed: string[];
        props: Record<string, any>;
        previous: Record<string, any>;
    }

    interface ComponentDefinition<S, C, P, Sub> {
        state?: S;
        computed?: C;
        /** Object form only. */
        props?: Record<string, PropConfig>;
        /** Dev-build runtime type checks for state fields. */
        types?: Record<string, 'string' | 'number' | 'boolean' | 'array' | 'object' | 'function' | 'any'>;
        watch?: WatchHandlers;
        /** Stores to inject on `this.stores`. init() waits for them. */
        subscribe?: Sub;
        subscribeTimeout?: number;
        /** Pools rendered by data-pool elements inside this component. Array shorthand declares names only. */
        pools?: P;
        /** Cross-field form rules; the key is the message. */
        rules?: Record<string, string | RuleConfig>;
        uses?: string[];
        /**
         * The component's own side of its root element, each value an
         * expression in its scope. Merged with the tag's bindings: classes
         * are a union, the root hides while either side hides it, and an
         * attribute, style property or directive set on both is the tag's.
         */
        root?: {
            class?: Record<string, string>;
            attr?: Record<string, string>;
            style?: Record<string, string>;
            show?: string;
            directives?: Record<string, string>;
        };
        beforeInit?(): void | Promise<void>;
        init?(): void | Promise<void>;
        /** Once for a frame in which the component changes, before the first change reaches its DOM. */
        beforeUpdate?(): void;
        /** Once in the frame after one in which the component changed. Use watch for a specific path. */
        onUpdate?(): void;
        beforeDestroy?(): void;
        destroy?(): void;
        onError?(error: Error, info?: any): void;
        /** Runs every animation frame, before pool flush. dt in ms (clamped to 250), now from performance.now(). */
        tick?(dt: number, now: number): void;
        onStoreUpdate?(storeName: string, path: string, newValue: any, oldValue: any): void;
        onPropsChange?(info: PropsChangeInfo): void;
        onRouteChange?(route: any): void;
    }

    interface ComponentInstance {
        readonly id: string;
        readonly name: string;
        readonly element: HTMLElement;
        readonly context: any;
        readonly state: any;
        readonly definition: any;
    }

    // ── Plugins ──────────────────────────────────────────────────────────

    type PluginInstallFn = (framework: Api, options?: any) => void;

    interface PluginDefinition {
        name?: string;
        version?: string;
        /** Services from other plugins, injected on `this` inside install(). */
        uses?: string[];
        /** Optional since 1.5.1: a plugin that is only state, computed, and methods needs none. */
        install?(this: PluginDefinition & Record<string, any>, framework: Api, options?: any): void;
        /** With a name, state and computeds are reactive and readable as `$name.path` in bindings. */
        state?: Record<string, any>;
        computed?: Record<string, AnyFn>;
        methods?: Record<string, AnyFn>;
        [key: string]: any;
    }

    // ── Queries ──────────────────────────────────────────────────────────

    /**
     * A number polls every N seconds. 'etag:N' re-checks conditionally at most
     * every N seconds. 'fresh:N' skips event-driven refetches while the last
     * sync is younger than N seconds.
     */
    type RefreshRung =
        | number | 'focus' | 'reconnect' | 'sse' | 'once'
        | `etag:${number}` | `fresh:${number}`;

    /** One entry in `to`, or the `create` entry. */
    interface WriteOperation<T = any> {
        /** `:token` placeholders are filled from the item and from params. */
        url: string;
        /** Defaults: PATCH for update, DELETE for delete, POST for create and any named operation. */
        method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | (string & {});
        /** Builds the request body from the item. Nothing is sent without it. */
        body?: (item: Partial<T> & Record<string, any>) => any;
        /**
         * Decides what the ok response meant. Receives the parsed body and the
         * item that was written. Return a record to reconcile it, return `item`
         * to keep what was written with no refetch, throw to reject and roll
         * back. Absent, the query refetches instead.
         */
        confirmation?: (responseBody: any, item: Partial<T> & Record<string, any>) => Partial<T> | null | undefined | void;
    }

    interface QueryConfig<T = any> {
        /** Read source: a URL with `:token` placeholders, or a function returning the data. */
        from: string | (() => any);
        /** Row identity field. Default 'id'. */
        key?: string;
        /** Fills URL tokens and the read query string. */
        params?: Record<string, any> | (() => Record<string, any>);
        headers?: Record<string, string> | (() => Record<string, string>);
        /** Shapes the response, e.g. unwraps an envelope. */
        select?: (data: any) => any;
        /** Rows held before the first fetch. */
        initial?: T[];
        refresh?: RefreshRung | RefreshRung[];
        /** Event-stream URL for the 'sse' rung. Defaults to `from` when `from` is a URL. The object form's withCredentials sends the browser's cookies to a stream on another origin. */
        stream?: string | { url?: string; withCredentials?: boolean };
        /** The stream's event names the query hears, in place of unnamed messages ('message'), e.g. 'update'. */
        streamEvent?: string | string[];
        /** Retries after a failed sync. Default 0. */
        retry?: number;
        /** true, or a storage key. Last confirmed rows survive a reload. */
        persist?: boolean | string;
        /** Tombstone field. A truthy value on a written item removes the row and sends the delete. */
        deleted?: string;
        /** Write destination: a URL string, a map of named operations, or a function doing the request. */
        to?: string
            | Record<string, string | WriteOperation<T>>
            | ((item: Partial<T> & Record<string, any>) => any);
        /** Query-level body builder for update and create. */
        body?: (item: Partial<T> & Record<string, any>) => any;
        /** Query-level record extractor, for update and create only (WF-940 names an operation that dropped it). Receives `(body, item)`. */
        confirmation?: (responseBody: any, item: Partial<T> & Record<string, any>) => Partial<T> | null | undefined | void;
        /** New rows. The URL is the collection; a rejection removes the row. */
        create?: string | WriteOperation<T>;
    }

    interface RefreshOptions {
        params?: Record<string, any>;
        /** Add a page instead of replacing. */
        append?: boolean;
        /** Drop current rows before the request. */
        clear?: boolean;
    }

    /** A query as returned by getQuery() or bound as `$name` in markup. */
    interface QueryHandle<T = any> {
        readonly rows: T[];
        readonly count: number;
        /** A fetch is in flight with no usable data yet. */
        readonly isLoading: boolean;
        /** Data on screen the server has not yet confirmed. */
        readonly isStale: boolean;
        /** The initial load failed. */
        readonly error: string | null;
        /** A later refresh failed; existing rows were kept. */
        readonly syncError: string | null;
        /** Date.now() of the last confirming sync. */
        readonly lastSync: number | null;
        /** Writes not yet settled. */
        readonly pendingWrites: number;
        refresh(options?: RefreshOptions): Promise<void>;
        /** Conditional refetch. */
        invalidate(): Promise<void>;
        /** Apply local data optimistically with no transport. */
        patch(data: Partial<T> | Partial<T>[]): void;
        /** Save the key plus the changed fields. Delete when the `deleted` field is truthy, update otherwise. */
        write(item: Partial<T> & Record<string, any>): Promise<void>;
        /** Run a named operation from the `to` map. */
        write(operation: string, item: Partial<T> & Record<string, any>): Promise<void>;
        /** Add a row through the `create` entry. The temporary key is minted for you. */
        create(item: Partial<T> & Record<string, any>): Promise<void>;
    }

    // ── Framework configuration ──────────────────────────────────────────

    interface ConfigOptions {
        debug: boolean;
        autoInit: boolean;
        errorHandling: 'log' | 'throw' | 'silent';
        /** Process only data-wf-* attributes. */
        useWfPrefixOnly: boolean;
        strictProps: boolean;
        /**
         * Move focus to the first failing field after a failed submit; where
         * touch is the main input and the on-screen keyboard is closed, scroll
         * to it instead. Default true.
         */
        focusInvalid: boolean;
        /** ms to wait for subscribed stores before init(). Default 5000. */
        subscribeTimeout: number;
        forceCSPMode: boolean;
        htmlSanitizer: ((html: string) => string) | null;
        /** Query header defaults, keyed by origin or 'self'. */
        headers: Record<string, Record<string, string> | (() => Record<string, string>)>;
        /** URLs whose rows each query keeps in memory. Default 15; 0 turns the cache off. */
        queryCacheEntries: number;
        /** Rows kept across a query's cached URLs. Default 5000. */
        queryCacheRows: number;
        /** ms a URL must stay current to be cached. Default 0 (off). */
        queryCacheMinDwell: number;
    }

    // Declared here rather than imported from the package typings, so this
    // file is self-contained: it can be copied anywhere, or referenced from a
    // jsconfig, without a second file having to sit next to it.

    interface RouteManagerOptions {
        mode?: 'hash' | 'history';
        base?: string;
        scrollBehavior?: 'top' | 'preserve' | ((to: any, from: any, savedPosition: { x: number; y: number } | null) => any);
        [key: string]: any;
    }

    interface NavigateOptions {
        /** Replace the current history entry instead of adding one */
        replace?: boolean;
        /** Query parameters, added to any in the URL */
        query?: Record<string, unknown>;
        /** Hash fragment, with or without its '#' */
        hash?: string;
        /** Data saved with the history entry; must be structured-cloneable */
        state?: Record<string, any>;
        /** Skip the view transition for this navigation */
        skipTransition?: boolean;
    }

    interface RouteManager {
        loadRoutes(routes: any[]): RouteManager;
        onRoute(pattern: string, handlerOrConfig: any): RouteManager;
        /** Register it before `init()` for it to run on the first page. */
        beforeEach(guard: (ctx: { to: any; from: any }) => any): void;
        afterEach(hook: (ctx: { to: any; from: any }) => void): void;
        alias(aliasPath: string, targetPath: string): RouteManager;
        /** `createRouter()` with a `routes` array calls it for you. */
        init(): void;
        navigate(
            to: string | { name: string; params?: Record<string, string | number>; query?: Record<string, unknown> },
            options?: NavigateOptions
        ): Promise<void>;
        /** Cancel a navigation that is still waiting on its guards */
        abortNavigation(): void;
        getRouteUrl(name: string, params?: Record<string, string | number>, query?: Record<string, unknown>, hash?: string): string | null;
        /** Whether the current path is `path` or below it */
        isActive(path: string, options?: { exact?: boolean }): boolean;
        getCurrentRoute(): any;
        /** Turn view transitions on or off */
        setViewTransitions(enabled: boolean): void;
        /** Listen for a view transition event; returns a function that removes the listener */
        on(eventName: 'viewTransitionStart' | 'viewTransitionEnd' | 'viewTransitionError', callback: (data: any) => void): () => void;
        destroy(): void;
        [key: string]: any;
    }

    /** Handlers for a custom `data-*` directive. */
    interface DirectiveHandlers {
        bind?(el: HTMLElement, value: any, context: any): void;
        update?(el: HTMLElement, value: any, context: any): void;
        unbind?(el: HTMLElement, context: any): void;
    }

    type HookName =
        | 'beforeInit' | 'afterInit'
        | 'component:beforeCreate' | 'component:created' | 'component:beforeDestroy' | 'component:destroyed'
        | 'component:onPropsChange' | 'component:onStateChange'
        | 'beforeRender' | 'afterRender'
        | 'beforeScan' | 'afterScan';

    // ── The global ───────────────────────────────────────────────────────

    /** The framework file's tier (wildflower.tier). */
    type Tier = 'nano' | 'mini' | 'mini-pool' | 'lite' | 'core' | 'spa' | 'full';

    /** The capabilities that differ between tiers (wildflower.features). */
    interface Features {
        lists: boolean;
        /** Pools, and the frame loop that runs every tick() */
        pools: boolean;
        plugins: boolean;
        portals: boolean;
        transitions: boolean;
        router: boolean;
        query: boolean;
        ssr: boolean;
    }

    interface Api {
        /** The framework's version, such as '1.5.4' */
        readonly version: string;
        /** The tier this file was built as */
        readonly tier: Tier;
        /** What this build can do; extensions read it to check their requirements. Frozen. */
        readonly features: Readonly<Features>;
        /**
         * Development builds only: every coded diagnostic printed, as data,
         * newest last (the newest 200). Each is also a `wildflower:diagnostic`
         * event on document.
         */
        readonly diagnostics?: {
            readonly code: string; readonly severity: 'warning' | 'error'; readonly message: string;
            readonly context: string | null; readonly suggestion: string | null; readonly cause: string | null;
            readonly docs: string; readonly time: number;
        }[];
        /**
         * Development builds only: print a coded diagnostic in the framework's
         * format and record it in `diagnostics`. For extensions with their own
         * codes. Returns the frozen entry.
         */
        readonly diagnostic?: (d: {
            code: string; severity?: 'warning' | 'error'; message?: string; context?: string;
            suggestion?: string; data?: unknown; cause?: Error | string;
        }) => {
            readonly code: string; readonly severity: 'warning' | 'error'; readonly message: string;
            readonly context: string | null; readonly suggestion: string | null; readonly cause: string | null;
            readonly docs: string; readonly time: number;
        };

        /**
         * Register a component. `this` inside every method is the component:
         * state fields, computed values, methods, `pools`, `stores`, `$el`.
         */
        component<D extends ComponentDefinition<any, any, any, any>>(
            name: string,
            definition: ComponentArg<D>
        ): void;

        /** Register a store. Methods go at the top level, and `this` is the store. */
        store<D extends StoreDefinition<any, any>>(
            name: string,
            definition: StoreArg<D>
        ): StoreOf<D>;

        /** Declare a query: where rows come from, when they refresh, and where changes go. */
        query<T = any>(name: string, config: QueryConfig<T>): QueryHandle<T>;

        plugin(plugin: PluginDefinition | PluginInstallFn, options?: any): Api;

        directive(name: string, handlers: DirectiveHandlers): Api;
        hook(hookName: HookName | (string & {}), handler: (...args: any[]) => void): Api;

        getStore<T = any>(name?: string): StoreHandle<T>;
        getQuery<T = any>(name: string): QueryHandle<T> | undefined;
        /** First live instance of a named component. Reactive inside a computed. */
        getComponent(name: string): ComponentInstance | undefined;
        getComponents(name: string): ComponentInstance[];
        getComponentsByType(name: string): ComponentInstance[];
        getComponentInstance(componentId: string): ComponentInstance | undefined;
        /** Remove the element from the DOM as well, or the next scan re-creates the component. */
        destroyComponent(componentId: string): void;
        /** Free a component or store name so it can be registered again. */
        unregister(name: string): void;
        /** Initialize components under `scope`. Rarely needed; the mutation observer does this. */
        scan(scope?: Element | Document): void;
        /**
         * Resolves once no deferred initialization is pending: the page-load
         * scan, and the chunked remainder of a component registered after it.
         * Resolves immediately when nothing is pending. The same moment fires
         * a `wildflower:idle` event on document.
         */
        whenIdle(): Promise<void>;
        /**
         * Resolves once no component has an init() still to run: scheduled,
         * waiting on its stores, or running through afterInit and the work an
         * async init() awaits. Immediately when none is pending.
         */
        whenInitialized(): Promise<void>;
        /** Pool tiers only: flush every drawn pool now, as the frame loop's next flush would. */
        flushPools?(): void;
        /** Merges the options in and returns a copy of the current options (not `wildflower`). */
        config(options?: Partial<ConfigOptions>): ConfigOptions;
        /** Deep plain-object snapshot of reactive state, for structured clone (IndexedDB, postMessage). */
        toRaw<T>(value: T): T;
        /** Clear persisted query caches. No names clears every query's. Returns the count removed. */
        clearPersisted(...names: string[]): number;
        /** Conditional refetch on several queries at once. */
        invalidateQueries(...names: string[]): Promise<void[]>;
        createRouter(options?: RouteManagerOptions): RouteManager;
        RouteManager: new (options?: RouteManagerOptions) => RouteManager;
        registerAdapter(tagName: string, config: Record<string, any>): Api;
        getAdapter(tagName: string, element?: Element): any;
        setHtmlSanitizer(fn: ((html: string) => string) | null): Api;
        setWfPrefixMode(exclusive: boolean): Api;
        /** Resolves after pending scans, effects, and queued actions settle. */
        whenSettled(): Promise<void>;
        inspect(componentName: string): any;
        /** Reactive plugin accessors: `wildflower.$auth`. */
        [pluginAccessor: `$${string}`]: any;
    }
}

interface HTMLElementEventMap {
    /** A form dispatches it when a submit fails validation. `errors` is by model path or rule name; `fields` are the failing inputs, in document order. */
    'submit-invalid': CustomEvent<{ errors: Record<string, string>; fields: HTMLElement[] }>;
}

/** The framework, as loaded by the script tag. */
declare const wildflower: WF.Api;
