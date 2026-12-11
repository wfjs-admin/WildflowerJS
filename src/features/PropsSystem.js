/**
 * PropsSystem - Component props validation
 *
 * @module
 */

import { wfError, WF_ERRORS, COMPUTED_EVAL } from '../core/wfUtils.js';

// Mirrors STORE_SHORTHAND_REGEX in ExpressionEvaluator.js. Anchored, entity name
// may contain hyphens (component names do), and a dotted path is required — so
// "$5.00" and "Price: $5.00" are correctly NOT store shorthands and stay literals.
const PROP_STORE_SHORTHAND_RE = /^\$([a-zA-Z_][a-zA-Z0-9_-]*)\.([a-zA-Z0-9_.]+)$/;
// A value that could be a state path; anything else in data-prop-* is text.
const PROP_PATH_RE = /^[a-zA-Z_$][a-zA-Z0-9_$.]*$/;

// Dev-only once-per-(component:prop:path) guard for WF-507.
const _warnedPropPaths = new Set();

// Dev-only once-per-(component:key) guard for WF-508.
const _warnedUndeclaredProps = new Set();

// Dev-only existence walk for the WF-507 settle check: does the dotted path
// lead through present keys of the raw object? Distinguishes "key absent"
// (suspect) from "key present with value undefined" (legal).
function _propPathExists(obj, path) {
    let cur = obj;
    const parts = path.replace(/\[(\d+)]/g, '.$1').split('.');
    for (let i = 0; i < parts.length; i++) {
        if (cur == null || typeof cur !== 'object' || !(parts[i] in cur)) return false;
        cur = cur[parts[i]];
    }
    return true;
}

/**
 * Split a string on commas, respecting single/double quotes and nested braces/parens/brackets.
 * e.g. "label: 'hello, world', color: color" → ["label: 'hello, world'", " color: color"]
 * @param {string} str
 * @returns {string[]}
 */
function _splitRespectingQuotes(str) {
    const parts = [];
    let current = '';
    let depth = 0;
    let quote = 0; // 0 = none, 39 = single, 34 = double
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        if (quote) {
            // Inside quotes: only exit on matching unescaped quote
            // Count preceding backslashes; odd count means the quote is escaped
            if (ch === quote) {
                let bs = 0;
                let j = i - 1;
                while (j >= 0 && str.charCodeAt(j) === 92) { bs++; j--; }
                if (bs % 2 === 0) quote = 0;
            }
            current += str[i];
        } else if (ch === 39 || ch === 34 || ch === 96) {
            // Enter quotes (single, double, or backtick)
            quote = ch;
            current += str[i];
        } else if (ch === 123 || ch === 40 || ch === 91) {
            // { ( [ : increase depth
            depth++;
            current += str[i];
        } else if (ch === 125 || ch === 41 || ch === 93) {
            // } ) ] : decrease depth
            depth--;
            current += str[i];
        } else if (ch === 44 && depth === 0) {
            // Comma at top level; split
            parts.push(current);
            current = '';
        } else {
            current += str[i];
        }
    }
    if (current) parts.push(current);
    return parts;
}

// Dev-only members, spread into PropsSystemMethods under __DEV__ (absent from
// production files; every caller is inside an `if (__DEV__ ...)` block).
const PropsSystemDevMethods = {
    // Dev-only (WF-507): can `path` resolve against the parent right now?
    // Mirrors _resolvePropsValue's lookup order as EXISTENCE checks. Unknown
    // stateManager shapes report resolvable, so the warning can only under-fire.
    _devPropPathResolvable(parent, path)
    {
        const sm = parent.stateManager;
        if (!sm || !sm._raw) return true;
        if (path.startsWith('state.')) return _propPathExists(sm._raw, path.slice(6));
        let p = path;
        let computedOnly = false;
        if (p.startsWith('computed:')) { p = p.slice(9); computedOnly = true; }
        const dot = p.indexOf('.');
        const head = dot > 0 ? p.slice(0, dot) : p;
        if (sm._getters && sm._getters[head]) return true;
        if (computedOnly) return false;
        if (_propPathExists(sm._raw, p)) return true;
        const ctx = parent.context;
        if (ctx && typeof ctx[p] === 'function') return true;
        if (parent.definition && typeof parent.definition[p] === 'function') return true;
        return false;
    },

    // Dev-only (WF-507): parent-side names for the did-you-mean suggestion.
    _devPropPathCandidates(parent)
    {
        const out = [];
        const sm = parent.stateManager;
        if (sm && sm._raw) out.push(...Object.keys(sm._raw));
        if (sm && sm._getters) out.push(...Object.keys(sm._getters));
        const def = parent.definition;
        if (def)
        {
            for (const k of Object.keys(def))
            {
                if (typeof def[k] === 'function' && k !== 'init' && k !== 'destroy') out.push(k);
            }
        }
        return out;
    },

    // Dev-only (WF-507): re-verify each suspect against the parent once the
    // init window has drained. Existence-based (state keys, computed names,
    // methods), not value-based, so a key that exists with value undefined
    // stays silent. The waiting timer is made here, in a scope that holds the
    // two ids and no part of either component, so a component removed in the
    // meantime can be collected.
    _checkPropPathsWhenSettled(childId, parentId, childName, suspects)
    {
        setTimeout(() => {
            const child = this.componentInstances.get(childId);
            const parent = this.componentInstances.get(parentId);
            if (!child || !parent || !child.element || !child.element.isConnected) return;
            for (const s of suspects)
            {
                const guardKey = `${childName}:${s.propName}:${s.path}`;
                if (_warnedPropPaths.has(guardKey)) continue;
                if (this._devPropPathResolvable(parent, s.path)) continue;
                _warnedPropPaths.add(guardKey);
                const candidates = this._devPropPathCandidates(parent);
                const bare = s.path.replace(/^(?:state\.|computed:)/, '');
                const similar = this._findSimilarPropertyNames(bare, candidates);
                const keyList = candidates.slice(0, 8).map(k => `'${k}'`).join(', ') || '(nothing declared)';
                // A component in a list row whose item has the path's first
                // name: the row is the likely source the author meant.
                let rowHint = '';
                if (bare === s.path)
                {
                    const item = this._getListItemData(child.element, parent);
                    const dot = bare.indexOf('.');
                    const head = dot > 0 ? bare.slice(0, dot) : bare;
                    if (item !== null && typeof item === 'object' && Object.prototype.hasOwnProperty.call(item, head))
                    {
                        rowHint = `The row's item has a field "${head}", and a prop path never reads from the row's item. To get the row, pass "." as the prop's value and read props.${s.propName}.${head}, or read this.listItem in the component. `;
                    }
                }
                wfError(WF_ERRORS.PROP_PATH_UNRESOLVED, {
                    warn: true,
                    context: `prop '${s.propName}' of component '${childName}' takes its value from path "${s.path}", which is still unresolvable in parent '${parent.name}' after init settled`,
                    suggestion: `${rowHint}${similar.length ? `Did you mean '${similar[0]}'? ` : ''}Prop paths are looked up in the parent's state, computed properties, and methods (parent has: ${keyList}). If the parent provides '${s.path}' later by design, ignore this note.`
                });
            }
        }, this._devPropsSettleMs ?? 1500);
    },

    // Dev-only (WF-523): a prop path that resolved on the parent, on a
    // component in a list row whose item has a field with the path's first
    // name. Every row then receives the parent's value. A path written with
    // the state. or computed: prefix asks for the parent, so it is not
    // reported.
    _devCheckRowField(childName, parent, element, propName, path)
    {
        if (!__FEATURE_LISTS__ || !/^[a-zA-Z_][a-zA-Z0-9_$.]*$/.test(path) || path.startsWith('state.')) return;
        const guardKey = `row:${childName}:${propName}:${path}`;
        if (_warnedPropPaths.has(guardKey)) return;
        const row = this._findListItemAncestor(element);
        const item = row ? this._getListItemData(element, parent) : null;
        if (item === null || typeof item !== 'object') return;
        const dot = path.indexOf('.');
        const head = dot > 0 ? path.slice(0, dot) : path;
        if (!Object.prototype.hasOwnProperty.call(item, head)) return;
        _warnedPropPaths.add(guardKey);
        const listEl = row.parentElement && row.parentElement.closest(this._attrSelector('list'));
        const listName = listEl ? this._getAttr(listEl, 'list') : '';
        wfError(WF_ERRORS.PROP_PATH_ROW_FIELD, {
            warn: true,
            context: `prop '${propName}' of component '${childName}', in a row of list "${listName}", takes its value from the path "${path}", which is read from the parent '${parent.name}'. The row's own "${head}" is not read`,
            suggestion: `A prop path is read from the parent component in a list row too. To give the component its row, pass "." as the prop's value and read props.${propName}.${head}, or read this.listItem in the component. If the parent's value is the one you want, write the path as "state.${path}", or "computed:${path}" for a computed property, and this note stops.`
        });
    },
};

/**
 * Methods to be mixed into WildflowerJS.prototype
 */
export const PropsSystemMethods = {
    ...(__DEV__ ? PropsSystemDevMethods : {}),
    /**
     * Refresh a component's bindings after its props changed. props.* DOM bindings
     * repaint via the component render effect; here we invalidate every computed so
     * props-dependent computeds recalculate against the new props values (props access
     * is untracked, so we can't invalidate selectively). Relocated from ListNestedManager
     * — this is core props reactivity, not list-specific, and must ship in the nano tier.
     * @param {Object} instance - Component instance whose props changed
     * @private
     */
    _updatePropsBindingsForComponent(instance) {
        if (instance.stateManager) {
            const sm = instance.stateManager;
            sm.getComputedPropertyNames().forEach(propName => {
                // `true` = an input VALUE is known to have changed (both
                // callers of this method are change-gated). For an async
                // computed with a request in flight this marks the node, so
                // the evaluation below re-runs the body and relaunches,
                // where a plain nudge would hold the value — props have no
                // graph edge, so this is their only wake channel, and
                // absorbing it lost the change for the whole flight.
                sm._invalidateCachedComputed?.(propName, true);
                sm.scheduleComputedEvaluation(propName);
            });
        }
    },
/**
     * Normalize props definition - convert shorthand forms to full form
     * Supports: { propName: Type } or { propName: { type, required, default, validator } }
     * @private
     */
    _normalizePropsDefinition(propsConfig)
    {
        const normalized = {};

        for (const [propName, propDef] of Object.entries(propsConfig))
        {
            // Shorthand: props: { name: String }
            if (typeof propDef === 'function')
            {
                normalized[propName] = { type: propDef };
            }
            // Full form: props: { name: { type: String, required: true, ... } }
            else if (typeof propDef === 'object' && propDef !== null)
            {
                normalized[propName] = { ...propDef };

                // Dev mode warning: non-primitive default without factory function
                if (this.debug && propDef.default !== undefined)
                {
                    const defaultVal = propDef.default;
                    if (typeof defaultVal !== 'function' &&
                        typeof defaultVal === 'object' &&
                        defaultVal !== null)
                    {
                        if (__DEV__) console.warn(
                            `[WildflowerJS] Prop "${propName}" has a non-primitive default value. ` +
                            `Use a factory function: default: () => ${JSON.stringify(defaultVal)} ` +
                            `to avoid shared reference bugs between component instances.`
                        );
                    }
                }
            }
            else
            {
                // Invalid definition, skip with warning
                this._log('warn', `Invalid prop definition for "${propName}"`);
            }
        }

        return normalized;
    },
    /**
     * Parse data-prop-* attributes from a component element
     * Also supports data-props attribute as alternative to individual data-prop-* attributes
     * @private
     */
    _parsePropsFromElement(element)
    {
        let props = {};

        // Check for data-props attribute (alternative to individual data-prop-* attributes)
        // data-props="{ message: greeting, color: accentColor }"
        //   → values are state path references (resolved from parent, same as data-prop-*)
        const dataPropsAttr = this._getAttr(element, 'props');   // data-props or data-wf-props
        if (dataPropsAttr)
        {
            const trimmed = dataPropsAttr.trim();

            // Object expression: { key: value, key2: value2 }
            // Values can be state path references or quoted string literals.
            // Splitting respects quotes and nesting so commas inside values are safe.
            if (trimmed.startsWith('{') && !trimmed.startsWith('{"'))
            {
                const inner = trimmed.slice(1, -1).trim();
                if (inner) {
                    const pairs = _splitRespectingQuotes(inner);
                    for (const pair of pairs) {
                        const colonIdx = pair.indexOf(':');
                        if (colonIdx > 0) {
                            const key = pair.slice(0, colonIdx).trim();
                            const value = pair.slice(colonIdx + 1).trim();
                            // Pass through raw; _resolvePropsValue handles
                            // both state path references and quoted literals
                            props[key] = value;
                        }
                    }
                }
            }
            else
            {
                // Quoted-key format: values are literals
                try
                {
                    const parsed = JSON.parse(trimmed);
                    for (const [key, value] of Object.entries(parsed))
                    {
                        if (typeof value === 'string')
                        {
                            props[key] = `'${value.replace(/'/g, "\\'")}'`;
                        }
                        else if (typeof value === 'boolean')
                        {
                            props[key] = value ? 'true' : 'false';
                        }
                        else if (typeof value === 'number')
                        {
                            props[key] = String(value);
                        }
                        else if (value === null)
                        {
                            props[key] = 'null';
                        }
                        else
                        {
                            // An array or object is itself: _resolvePropsValue
                            // passes a non-string value through as a literal.
                            props[key] = value;
                        }
                    }
                }
                catch (e)
                {
                    if (__DEV__) wfError(WF_ERRORS.PROPS_PARSE_FAILED, { warn: true, context: 'Failed to parse data-props attribute as JSON', cause: e });
                }
            }
        }

        // Then, check for individual data-prop-* attributes (these override data-props values).
        // Both prefixes are read; in exclusive mode only data-wf-prop-*. Neither
        // prefix matches data-props / data-wf-props (the 's' is not a '-').
        const attributes = element.attributes;
        const propPrefixes = this.options.useWfPrefixOnly ? ['data-wf-prop-'] : ['data-wf-prop-', 'data-prop-'];

        for (let i = 0; i < attributes.length; i++)
        {
            const attr = attributes[i];
            const propPrefix = propPrefixes.find(p => attr.name.startsWith(p));
            if (propPrefix)
            {
                // Convert data-prop-user-name to userName (camelCase)
                const propName = attr.name
                    .slice(propPrefix.length)
                    .replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());

                props[propName] = attr.value;
            }
        }

        return props;
    },
    /**
     * Parse a literal value from a prop attribute string
     * Returns the parsed value, or undefined if not a literal
     * @private
     */
    _parsePropLiteral(value)
    {
        if (value === 'true') return true;
        if (value === 'false') return false;
        if (value === 'null') return null;
        if (value === 'undefined') return undefined;
        // Check for quoted strings (single or double quotes)
        if ((value[0] === "'" || value[0] === '"') && value[0] === value.slice(-1))
        {
            return value.slice(1, -1);
        }
        // Check for number literals
        const num = Number(value);
        if (!isNaN(num) && value.trim() !== '')
        {
            return num;
        }
        // Not a literal - return special marker
        return Symbol.for('NOT_LITERAL');
    },
    /**
     * Get data for the current list item from an element's context
     * @private
     */
    _getListItemData(element, parentInstance)
    {
        const listItem = __FEATURE_LISTS__ && element ? this._findListItemAncestor(element) : null;
        if (!listItem) return undefined;

        // Fast path: mapArray mode stores reactive proxy directly on the element
        if (listItem._itemData) {
            return listItem._itemData;
        }

        const index = listItem._listIndex;
        const listEl = listItem.parentElement?.closest(this._attrSelector('list')) || listItem.parentElement;

        // Try list context first
        if (listEl?._listContext)
        {
            return listEl._listContext.getItemData(index);
        }

        // Fallback to parent state
        const listPath = listEl ? this._getAttr(listEl, 'list') : undefined;
        if (listPath && parentInstance?.stateManager)
        {
            const data = parentInstance.stateManager.getValue(listPath);
            return Array.isArray(data) ? data[index] : undefined;
        }

        return undefined;
    },
    /**
     * Resolve a prop value from parent's state, computed properties, or methods
     * @private
     */
    _resolvePropsValue(valuePath, parentInstance, childInstanceId, childElement = null)
    {
        // An array or object from JSON data-props is the value itself.
        if (typeof valuePath !== 'string') return valuePath;

        // Handle literal values FIRST - these don't require a parent instance
        // This allows static HTML with literal props to work without parent components
        const literal = this._parsePropLiteral(valuePath);
        if (literal !== Symbol.for('NOT_LITERAL'))
        {
            return literal;
        }

        // For non-literal values, we need a parent instance to resolve from.
        // Without one, text that could not be a state name is the text
        // itself, as it is with a parent (below), so a component with no
        // component around it takes data-prop-title="Custom Title" too.
        if (!parentInstance)
        {
            return valuePath !== '.' && !PROP_PATH_RE.test(valuePath) ? valuePath : undefined;
        }

        // Handle list item context - "." means the current list item
        if (valuePath === '.' && childElement)
        {
            return this._getListItemData(childElement, parentInstance);
        }

        // $entity.path out-reach: resolve through the parent's external() — the
        // same accessor every other read binding compiles $ shorthands into. That
        // buys the full external contract for free: entity lookup (stores,
        // components, plugins), pending-entity registration when the target
        // doesn't exist yet, and dependency registration for reactivity. Because
        // instance.props re-resolves per access, the prop is live-on-read against
        // the target's CURRENT state — unlike the passthrough-computed workaround,
        // whose cache can go stale when the computed is never read under an
        // observer.
        //
        // Would-be typos are safe from misclassification: `$` is a legal JS
        // identifier start, so without this branch "$probe.val" would fall through
        // to the parent state lookup, miss, and yield undefined silently.
        if (typeof valuePath === 'string' && valuePath.charCodeAt(0) === 36 /* $ */)
        {
            const m = PROP_STORE_SHORTHAND_RE.exec(valuePath);
            if (m)
            {
                // Keep the child in the late-binding re-evaluation set, same as
                // the in-scope branches below.
                if (this._contextSystemInitialized)
                {
                    this._addDeferredDependency(childInstanceId, parentInstance.id, valuePath, 'props');
                }
                const target = this._externalFindTarget ? this._externalFindTarget(m[1]) : null;
                if (target)
                {
                    // Register the CHILD as the target's dependent — not the
                    // parent. A write to the target then re-resolves this prop
                    // through the existing sweep (EntitySystem entity-change →
                    // _updateComponentProps(dependent) → this branch again) and
                    // re-runs the child's render effect. Registering the parent
                    // would refresh the parent's own props, not these.
                    if (target.isVirtual && this._registerEntityDependent)
                    {
                        this._registerEntityDependent(target.id, childInstanceId);
                    }
                    if (this._registerExternalDependency)
                    {
                        this._registerExternalDependency(childInstanceId, target.id, m[2]);
                    }
                    try
                    {
                        return this._externalResolveTargetValue(target, m[2]);
                    }
                    catch (e)
                    {
                        return m[2].startsWith('computed:') ? 0 : null;
                    }
                }
                // Target doesn't exist yet (or is a plugin): the parent's
                // external() covers plugin lookup and pending-entity
                // registration; the deferred 'props' dependency above re-inits
                // this child once the target appears.
                const parentCtx = parentInstance.context;
                if (parentCtx && typeof parentCtx.external === 'function')
                {
                    return parentCtx.external.call(parentCtx, m[1], m[2]);
                }
                return null;
            }
        }

        // Resolve from parent state, computed, or methods
        let resolvedValue;
        try
        {
            if (valuePath.startsWith('state.'))
            {
                const path = valuePath.slice(6); // Remove 'state.'
                resolvedValue = parentInstance.stateManager.getValue(path);
            }
            else if (valuePath.startsWith('computed:'))
            {
                const computedPath = valuePath.slice(9);
                resolvedValue = parentInstance.stateManager.evaluateComputed(computedPath);
            }
            else
            {
                // First try state path
                resolvedValue = parentInstance.stateManager.getValue(valuePath);

                // If not found in state, check if it's a method on the parent context
                if (resolvedValue === undefined)
                {
                    const parentContext = parentInstance.context;
                    if (parentContext && typeof parentContext[valuePath] === 'function')
                    {
                        // The parent's method, with the parent as 'this'. A
                        // call made while one of the child's own computeds is
                        // evaluating is owed its value now, so for that call
                        // the parent counts as evaluating too and its method
                        // runs at once, before the parent's init() if need
                        // be. Any other call takes the method's usual path.
                        const method = parentContext[valuePath];
                        const owners = COMPUTED_EVAL.owners;
                        resolvedValue = (...args) => {
                            const owed = owners.lastIndexOf(childInstanceId) !== -1;
                            if (owed) owners.push(parentInstance.id);
                            try { return method.apply(parentContext, args); }
                            finally { if (owed) owners.pop(); }
                        };
                    }
                    // Also check the definition for methods
                    else if (parentInstance.definition && typeof parentInstance.definition[valuePath] === 'function')
                    {
                        resolvedValue = parentInstance.definition[valuePath].bind(parentContext || parentInstance);
                    }
                }
            }

            // Late-binding re-evaluation: if the contexts don't exist yet, defer so
            // _processDeferredDependencies forces this child to re-evaluate once they
            // resolve. (Ongoing props reactivity rides ReactiveGraph's _runEffect prop-nudge;
            // the CM dependents graph was removed.)
            if (this._contextSystemInitialized)
            {
                this._addDeferredDependency(childInstanceId, parentInstance.id, valuePath, 'props');
            }

            // If not resolved from state/computed/methods, and the value
            // isn't a valid JS identifier, treat it as a string literal.
            // This allows: data-prop-title="Custom Title" (literal)
            // While preserving: data-prop-title="cardTitle" (state path)
            // A computed: path is never text: with no value yet it is undefined.
            if (resolvedValue === undefined && !PROP_PATH_RE.test(valuePath) && !valuePath.startsWith('computed:')) {
                return valuePath;
            }

            return resolvedValue;
        }
        catch (error)
        {
            if (__DEV__) this._log('debug', `Failed to resolve prop value "${valuePath}": ${error.message}`);
            return undefined;
        }
    },
    /**
     * Initialize props for a component instance
     * @private
     */
    _initializeProps(instance, element, parentInstance)
    {
        const definition = instance.definition;
        const propsDefinition = definition.props;

        // No props defined - set empty props object
        if (!propsDefinition)
        {
            if (__DEV__)
            {
                // Sealing row 12, shape 2 (WF-508): with no props block, every
                // data-prop-* attribute and data-props key on the element is
                // dead. The author addressed the props system; teach the
                // declaration.
                const passed = this._parsePropsFromElement(element);
                for (const key of Object.keys(passed))
                {
                    const guardKey = `${instance.name}:${key}`;
                    if (_warnedUndeclaredProps.has(guardKey)) continue;
                    _warnedUndeclaredProps.add(guardKey);
                    wfError(WF_ERRORS.PROP_ATTR_UNDECLARED, {
                        warn: true,
                        context: `component '${instance.name}' declares no props, so the passed prop '${key}' was ignored`,
                        suggestion: `Attributes in the data-prop-*/data-props namespace are read only through the props declaration. Declare it to receive it: props: { ${key}: { type: String } }.`
                    });
                }
            }
            instance.props = {};
            return;
        }

        // Parse data-prop-* attributes from element
        const propsFromAttributes = this._parsePropsFromElement(element);

        if (__DEV__)
        {
            // Sealing row 12, shape 1 (WF-508): a passed key that misses the
            // declared props is never read (the prop-NAME typo, sibling of
            // WF-507's path typo). Flagging is unconditional; the Levenshtein
            // distance gates only the did-you-mean line, because a name with
            // NO close match is the case most in need of the warning.
            for (const key of Object.keys(propsFromAttributes))
            {
                if (key in propsDefinition) continue;
                const guardKey = `${instance.name}:${key}`;
                if (_warnedUndeclaredProps.has(guardKey)) continue;
                _warnedUndeclaredProps.add(guardKey);
                const declared = Object.keys(propsDefinition);
                const similar = this._findSimilarPropertyNames(key, declared);
                wfError(WF_ERRORS.PROP_ATTR_UNDECLARED, {
                    warn: true,
                    context: `prop '${key}' passed to component '${instance.name}' matches no declared prop (declared: ${declared.map(n => `'${n}'`).join(', ')})`,
                    suggestion: `${similar.length ? `Did you mean '${similar[0]}'? ` : ''}Only declared props are read. Fix the attribute name or add '${key}' to the component's props block.`
                });
            }
        }

        // Build props object with defaults, validation, and reactivity
        const propsData = {};
        const self = this;
        let devSuspects = null;

        for (const [propName, propDef] of Object.entries(propsDefinition))
        {
            let value;
            let usedDefault = false;

            // Check if prop was provided via attribute
            if (propName in propsFromAttributes)
            {
                const attrValue = propsFromAttributes[propName];
                value = this._resolvePropsValue(attrValue, parentInstance, instance.id, element);

                // If resolved value is undefined, apply default (but NOT for null)
                // This allows: data-prop-user="undefined" to trigger default
                // But: data-prop-user="null" explicitly sets null (no default)
                if (value === undefined && propDef.default !== undefined)
                {
                    value = typeof propDef.default === 'function'
                        ? propDef.default()
                        : propDef.default;
                    usedDefault = true;
                }

                if (__DEV__)
                {
                    // Sealing row 1 (WF-507): a path-shaped value that resolved
                    // to undefined with no default absorbing it is a suspect.
                    // Warning NOW would false-positive (parents legitimately set
                    // state in init(), after this first resolution), so suspects
                    // are re-checked after the settle window below. Literals,
                    // "."/list passthrough, and $-paths have their own handling.
                    if (value === undefined && !usedDefault && parentInstance
                        && typeof attrValue === 'string' && attrValue !== '.'
                        && attrValue !== 'undefined' && attrValue.charCodeAt(0) !== 36
                        && /^(?:state\.|computed:)?[a-zA-Z_][a-zA-Z0-9_$.]*$/.test(attrValue))
                    {
                        (devSuspects || (devSuspects = [])).push({ propName, path: attrValue });
                    }
                    else if (value !== undefined && !usedDefault && parentInstance && typeof attrValue === 'string')
                    {
                        this._devCheckRowField(instance.name, parentInstance, element, propName, attrValue);
                    }
                }

                // Keep the path so the prop follows the parent. A prop at its
                // default is marked: it stays there until the parent has a
                // value for it (_updateComponentProps), which covers a parent
                // whose value arrives later and a page-load scan, where the
                // parent's computeds do not exist yet at this point.
                if (!instance._propPaths)
                {
                    instance._propPaths = {};
                }
                instance._propPaths[propName] = {
                    path: attrValue,
                    parentId: parentInstance?.id,
                    _atDefault: usedDefault
                };
            }
            else
            {
                // No attribute provided - use default value
                if (propDef.default !== undefined)
                {
                    // Call factory function for per-instance defaults
                    value = typeof propDef.default === 'function'
                        ? propDef.default()
                        : propDef.default;
                }
                else
                {
                    value = undefined;
                }
            }

            propsData[propName] = value;
        }

        // Validate props
        this._validateProps(propsData, propsDefinition, instance.name);

        // Create read-only props proxy (only set trap needed - get uses default behavior)
        // isDev uses runtime flag: debug=true → throw (fail fast during dev), debug=false → warn
        const isDev = this.debug;
        instance.props = new Proxy(propsData, {
            set(target, prop, value)
            {
                const message = `[WildflowerJS] Cannot modify prop "${String(prop)}" directly. ` +
                    `Props are read-only. Use events to request parent updates.`;

                if (isDev)
                {
                    throw new Error(message);
                }
                else
                {
                    if (__DEV__) console.warn(message);
                    // Return true to prevent TypeError in strict mode,
                    // but we don't actually set the value (assignment is silently ignored)
                    return true;
                }
            }
        });

        // Store raw props data for internal updates
        instance._propsData = propsData;

        if (__DEV__ && devSuspects)
        {
            this._checkPropPathsWhenSettled(instance.id, parentInstance.id, instance.name, devSuspects);
        }
    },
    /**
     * Validate props against their definitions
     * @private
     */
    _validateProps(props, definitions, componentName)
    {
        const isDev = this.debug;
        const strictMode = this.strictProps || false;

        for (const [propName, propDef] of Object.entries(definitions))
        {
            const value = props[propName];
            const errors = [];

            // Required check
            if (propDef.required && (value === undefined || value === null))
            {
                errors.push(`Missing required prop: "${propName}"`);
            }

            // Type check (only if value is provided)
            if (value !== undefined && value !== null && propDef.type)
            {
                if (!this._isValidPropType(value, propDef.type))
                {
                    // type may be a constructor (String → .name) or a string
                    // type name ('string' — no .name; print it as-is).
                    errors.push(`Prop "${propName}" expected ${propDef.type.name || propDef.type}, got ${typeof value}`);
                }
            }

            // Custom validator
            if (propDef.validator && value !== undefined)
            {
                try
                {
                    if (!propDef.validator(value))
                    {
                        errors.push(`Prop "${propName}" failed custom validation`);
                    }
                }
                catch (e)
                {
                    errors.push(`Prop "${propName}" validator threw an error: ${e.message}`);
                }
            }

            // Handle errors
            if (errors.length > 0)
            {
                const message = `[WildflowerJS] Component "${componentName}": ${errors.join('. ')}`;

                if (isDev || strictMode)
                {
                    throw new Error(message);
                }
                else
                {
                    if (__DEV__) console.warn(message);
                }
            }
        }
    },
    /**
     * Check if a value matches the expected prop type
     * @private
     */
    _isValidPropType(value, type)
    {
        // Handle constructor functions
        if (type === String) return typeof value === 'string';
        if (type === Number) return typeof value === 'number';
        if (type === Boolean) return typeof value === 'boolean';
        if (type === Function) return typeof value === 'function';
        if (type === Array) return Array.isArray(value);
        if (type === Object) return typeof value === 'object' && !Array.isArray(value) && value !== null;

        // Handle string type names (from WfBuilder schemas)
        if (typeof type === 'string')
        {
            const lowerType = type.toLowerCase();
            if (lowerType === 'string') return typeof value === 'string';
            if (lowerType === 'number') return typeof value === 'number';
            if (lowerType === 'boolean') return typeof value === 'boolean';
            if (lowerType === 'function') return typeof value === 'function';
            if (lowerType === 'array') return Array.isArray(value);
            if (lowerType === 'object') return typeof value === 'object' && !Array.isArray(value) && value !== null;
            // Unknown string type - allow it through
            return true;
        }

        // Custom type/class check (only for actual constructor functions)
        if (typeof type === 'function')
        {
            return value instanceof type;
        }

        // Unknown type - allow it through
        return true;
    },
    /**
     * Update a component's props when parent state changes
     * @private
     */
    _updateComponentProps(instance)
    {
        if (!instance._propPaths || !instance._propsData) return;

        // Skip if component element is no longer in the DOM
        // This can happen when list items are being removed but props update fires first
        if (instance.element && !document.contains(instance.element)) {
            return false;
        }

        const definition = instance.definition;
        const propsDefinition = definition.props;
        if (!propsDefinition) return;

        let hasChanges = false;

        for (const [propName, pathInfo] of Object.entries(instance._propPaths))
        {
            const parentInstance = this.componentInstances.get(pathInfo.parentId);
            if (!parentInstance) continue;

            const newValue = this._resolvePropsValue(pathInfo.path, parentInstance, instance.id, instance.element);

            // A prop at its default stays there until the parent has a value.
            if (pathInfo._atDefault)
            {
                if (newValue === undefined) continue;
                pathInfo._atDefault = false;
            }

            // Skip if the resolved value is undefined/null for a "." prop path
            // This indicates the list item no longer exists at this index
            if (pathInfo.path === '.' && (newValue === undefined || newValue === null)) {
                return false;
            }

            const oldValue = instance._propsData[propName];

            // Shallow comparison for reactivity
            if (newValue !== oldValue)
            {
                instance._propsData[propName] = newValue;
                hasChanges = true;

                // Validate on update
                this._validateProps(
                    { [propName]: newValue },
                    { [propName]: propsDefinition[propName] },
                    instance.name
                );
            }
        }

        return hasChanges;
    },
};
