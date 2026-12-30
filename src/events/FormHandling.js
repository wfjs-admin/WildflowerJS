/**
 * FormHandling - Form inputs and data-model
 *
 * @module
 */

import { validationCache, slotOfControl } from '../core/DomMetadata.js';
import { controlReadsAs } from '../core/BindingWriters.js';
import { getContextMethod } from '../state/ContextProxy.js';
import { pathResolver, WF_ERRORS, wfError } from '../core/wfUtils.js';
import { nameRow, rowPath } from '../core/ExpressionEvaluator.js';
import { parseExpression, getCSPSafeEvaluatorWithArgs, extractIdentifiers } from '../core/CSPExpressionEvaluator.js';

// Compiled-evaluator cache for cross-field rule expressions (shared across
// components; keyed by expression + arg names inside the evaluator).
const _ruleAstCache = new Map();
import { reactive as rgReactive, toRaw as rgToRaw } from '../state/reactive-graph/core.js';

const ARIA_INVALID = 'aria-invalid';
// Elements whose aria-invalid was set here, not by the app.
const ariaInvalidSet = new WeakSet();

/**
 * Methods to be mixed into WildflowerJS.prototype
 */
export const FormHandlingMethods = {
    /**
     * Apply a direct mutation to a mapArray item property.
     * Handles nested paths (dot notation) via pathResolver.set.
     * @private
     */
    _applyMapArrayMutation(item, propertyPath, value) {
        // The list create path stores RAW items (no per-item proxy at create).
        // This write is the reactivity trigger for data-model in list rows, so
        // it must go through the set trap — and through the TREE proxy when the
        // item lives in an entity-state tree, so the write also fires the
        // entity onStateChange dispatch (hooks/watchers), matching a user's own
        // state[listPath][i].field write. Normalize to raw first: a plain-cache
        // proxy minted before the tree wrap existed would short-circuit
        // wrap-on-demand and silently skip that dispatch.
        item = rgReactive(rgToRaw(item));
        pathResolver.set(item, propertyPath, value);
    },

    /**
     * Write a control's value to what its data-model names: every input,
     * change, and submit of a control outside a slot goes through here.
     * A control in a list row writes the row's item. Any other writes the
     * component's state, or a store's when the path's first name is a store
     * and the component's own state does not declare it (the same rule the
     * state-to-DOM direction follows in RenderingCore).
     * @private
     */
    _writeModel(input, path, value, instance)
    {
        const row = __FEATURE_LISTS__ ? this._findListItemAncestor(input) : null;
        // In a slot the path is a field of the object data-with names now. A
        // list inside the slot has rows of its own.
        const slot = this._slotContextFor(input, instance);
        const inSlot = slot && !(row && slot.renderedElements?.some((root) => root.contains(row)));
        if (row || inSlot) path = rowPath(nameRow(this, path));
        if (inSlot)
        {
            const data = instance.stateManager.getValue(slot.dataWithPath);
            if (data && typeof data === 'object') this._setSlotValue(path, value, this._slotModelTarget(input, path, data, instance));
            return;
        }
        if (row)
        {
            // The row's value itself has no field to write (WF-501).
            if (row._itemData && path !== '$this') this._applyMapArrayMutation(row._itemData, path, value);
            return;
        }
        if (!instance) return;

        const firstDot = path.indexOf('.');
        const root = path.slice(0, firstDot);
        const store = firstDot > 0 && !(root in instance.state) && this.storeManager
            ? this.storeManager.getStoreComponentByName(root) : null;
        if (store) pathResolver.set(store.state, path.slice(firstDot + 1), value);
        else pathResolver.set(instance.state, path, value);
    },

    /**
     * Get value from an input element based on its type
     * Consolidates the common pattern of extracting values from different input types
     * Also applies model modifiers: data-model-trim, data-model-number
     * @param {HTMLElement} element - The input element
     * @param {boolean} skipUncheckedRadio - If true, returns undefined for unchecked radio buttons
     * @returns {*} The element's value (boolean for checkbox, string/number for others, array for multi-select)
     * @private
     */
    _getInputValue(element, skipUncheckedRadio = true, meta = null, modifiers = null) {
        const inputType = meta?.inputType ?? element.type;
        if (inputType === 'checkbox') {
            return element.checked;
        }
        if (inputType === 'radio') {
            if (skipUncheckedRadio && !element.checked) {
                return undefined; // Signal to skip this radio
            }
            return element.value;
        }

        let value = element.value;

        // Apply trim modifier first (if present)
        if (modifiers ? modifiers.trim : this._hasAttr(element, 'model-trim')) {
            value = value.trim();
        }

        // Apply number modifier (if present)
        // Follows Vue's .number behavior: parse if valid, else return original
        if (modifiers ? modifiers.number : this._hasAttr(element, 'model-number')) {
            if (value === '') return '';  // Preserve empty for validation
            const parsed = parseFloat(value);
            return isNaN(parsed) ? value : parsed;  // Return original if invalid
        }

        // Existing number/range input handling (for type="number" inputs)
        if (inputType === 'number' || inputType === 'range') {
            return value === '' ? '' : Number(value);
        }

        const tagName = meta?.tagName ?? element.tagName;
        if (tagName === 'SELECT' && element.multiple) {
            return Array.from(element.selectedOptions).map(option => option.value);
        }

        return value;
    },

    /**
     * Set value on an input element based on its type
     * Consolidates the common pattern of setting values on different input types
     * @param {HTMLElement} element - The input element
     * @param {*} value - The value to set
     * @private
     */
    _setInputValue(element, value, meta = null) {
        // Web Component adapter: use property assignment
        const tagName = meta?.tagNameLower ?? element.tagName.toLowerCase();
        const adapter = this.getAdapter(tagName, element);
        if (adapter) {
            element[adapter.prop] = value;
            return;
        }

        const inputType = meta?.inputType ?? element.type;
        if (inputType === 'checkbox') {
            element.checked = !!value;
        } else if (inputType === 'radio') {
            element.checked = element.value === String(value);
        } else if (!controlReadsAs(element, value)) {
            element.value = value !== undefined && value !== null ? value : '';
        }
    },

/**
     * The component an element belongs to, for the submit dispatcher: the
     * nearest component above it, or, for content the portal system has moved
     * out of its component, the component it came from (the moved element
     * carries data-portaled-from). Whichever boundary is nearer wins, so a
     * form portaled INTO another component still belongs to its own. An
     * element that is both (a child component that is the portaled content)
     * is a component first.
     *
     * Last, a form that other code has moved out of every component after it
     * was bound (a dialog library appending to <body>) belongs to the
     * component it was bound in: _bindComponentActions leaves that id on the
     * form.
     * @param {HTMLElement} el
     * @returns {{boundary: HTMLElement|null, id: string|null, portal: boolean}|null}
     * @private
     */
    _submitOwner(el)
    {
        for (let cur = el; cur && cur.nodeType === 1; cur = cur.parentElement)
        {
            if (this._hasAttr(cur, 'component')) return { boundary: cur, id: cur.dataset.componentId || null, portal: false };
            const from = __FEATURE_PORTALS__ && cur.getAttribute('data-portaled-from');
            if (from) return { boundary: cur, id: from, portal: true };
        }
        return el._wfFormOwner ? { boundary: null, id: el._wfFormOwner, portal: false } : null;
    },
    /**
     * Which of a form's declared actions is its submit action: the one
     * declared for submit; else a bare name (data-action="save" parses as a
     * click, and on a form it means submit); else the first, unless
     * that is the action for a failed submit.
     * @param {Array} actions - _parseActions output
     * @returns {Object|null}
     * @private
     */
    _submitActionOf(actions)
    {
        let bare = null;
        for (let i = 0; i < actions.length; i++)
        {
            if (actions[i].eventType === 'submit') return actions[i];
            if (bare === null && actions[i].eventType === 'click') bare = actions[i];
        }
        return bare || actions.find(a => a.eventType !== 'submit-invalid') || null;
    },
    /**
     * Handle form submission events.
     *
     * This is the ONLY place a submit reaches an author's handler, whatever
     * the form is in: a component, a list row (at any depth, or as the row's
     * own root element), a child component in a row, portaled content, a
     * slot. It is a capture listener on the document, so it runs first.
     *
     * One listener does the whole job, so each part is done once: it
     * validates, builds `details`, and chooses the action declared for
     * submit. A second listener on a form would run the handler twice, and
     * one that did only part of the job would skip validation or, in a
     * nested row, the input sync. Lists and component action binding attach
     * no submit listener of their own.
     * @param {Event} e - The form submission event
     */
    _handleFormSubmit(e)
    {
        // (Code can dispatch a submit event on anything.)
        const formElement = e.target;
        if (formElement.tagName !== 'FORM') return;

        // Check if this form is related to our framework
        const owner = this._submitOwner(formElement);
        if (!owner) return;

        const actionAttr = this._getAttr(formElement, 'action');

        // A form INSIDE a row of one of this component's lists, with no
        // action, is left alone entirely: not prevented, not synced. (The
        // walk starts at the form's parent, as it always has, so a form that
        // is itself the row's root is prevented like any other form.)
        if (__FEATURE_LISTS__ && !actionAttr)
        {
            let el = formElement.parentElement;
            while (el && el !== owner.boundary)
            {
                if (typeof el._listIndex === 'number') return;
                el = el.parentElement;
            }
        }

        // Prevent default submission for all forms in our components
        e.preventDefault();

        // A form in a pool row is the pool's: its actions take (item, event),
        // not a component action's (event, element, details), and the pool's
        // own listener calls them. Calling the method from here as well ran
        // it a second time with the wrong arguments.
        if (__FEATURE_POOLS__)
        {
            for (let el = formElement; el && el !== owner.boundary; el = el.parentElement)
            {
                if (el._poolItem != null) return;
            }
        }

        // Get the component ID
        const componentId = owner.id;
        if (!componentId)
        {
            return;
        }

        // Get the component instance
        const instance = this.componentInstances.get(componentId);
        if (!instance)
        {
            return;
        }

        // A form rendered through data-use-template + data-with binds to the
        // slot's data, not to component state.
        const slot = this._slotContextFor ? this._slotContextFor(formElement, instance) : null;

        // What the handler is told about where the form is. Worked out BEFORE
        // the inputs are synced: the sync can move the row (a sorted or
        // filtered computed list), and the handler must be told about the row
        // that was submitted.
        let detail;
        if (!slot && __FEATURE_LISTS__)
        {
            // The nearest row at or above the form, across component
            // boundaries: a form in a child component that sits in a parent's
            // row is told about that row. Content the portal system moved is
            // not in whatever row its target happens to sit in.
            const stopAt = owner.portal ? owner.boundary : null;
            let row = formElement;
            while (row && row !== stopAt && row._listIndex === undefined) row = row.parentElement;
            if (row && row !== stopAt && row._itemData !== undefined)
            {
                // Built against the component that owns the row's list, which
                // for a child-in-row form is not the form's own component.
                const listEl = this._findRowList(row);
                const listOwnerRef = listEl ? this._submitOwner(listEl) : null;
                const listOwner = (listOwnerRef && listOwnerRef.id && this.componentInstances.get(listOwnerRef.id)) || instance;
                detail = this._buildListActionDetail(row, listOwner) || undefined;
                if (detail)
                {
                    // `item` is a getter that looks the row up by position
                    // each time it is read. Pin it to the row as it is now.
                    const item = detail.item;
                    Object.defineProperty(detail, 'item', { value: item, enumerable: true, configurable: true, writable: true });
                }
            }
        }

        // Sync all form input values to state before calling the action
        this._syncForm(formElement);

        if (slot) detail = this._slotDetail(slot);

        const actions = actionAttr ? this._parseActions(actionAttr) : [];
        const run = (event, action) =>
        {
            const methodName = action && action.methodName;
            if (!methodName || !getContextMethod(instance.context, methodName)) return;

            const args = action.args;
            const hasArgs = !!(args && args.length > 0);
            if (hasArgs)
            {
                if (detail === undefined) detail = {};
                detail.args = args;
            }

            try
            {
                if (hasArgs) instance.context[methodName](event, formElement, detail, ...args);
                else if (detail !== undefined) instance.context[methodName](event, formElement, detail);
                else instance.context[methodName](event, formElement);
            } catch (error)
            {
                this._handleError(`Error executing form action ${methodName}`, error, instance, { actionName: methodName, lifecycle: 'action' });
            }
        };

        // Check if the form has validation and run it. A failed submit runs
        // the form's submit-invalid actions from here too, so they reach the
        // same component, with the same details, as its submit action.
        if (this._hasAttr(formElement, 'validate-on') && this._getValidationTriggers(formElement).has('submit') &&
            !this._validateForm(formElement, instance, (event) =>
                actions.forEach(a => { if (a.eventType === 'submit-invalid') run(event, a); })))
        {
            // Keep the invalid submit from reaching anything else
            e.stopImmediatePropagation();
            return;
        }

        run(e, this._submitActionOf(actions));
    },
    /**
     * Handle input change events for automatic state synchronization
     * @param {Event} e - The input event
     */

    _handleInputChange(e)
    {
        // Only process elements with data-model attribute
        // Guard against non-element targets (text nodes, document, etc.)
        if (!e.target || !e.target.getAttribute || !this._getAttr(e.target, 'model')) return;

        // Skip all custom elements; they are handled by element-level listeners
        // set up in _bindWebComponentModel (via registered adapter or smart default)
        const tagName = e.target.tagName.toLowerCase();
        if (tagName.includes('-')) {
            return;
        }

        // Checkboxes and radios are driven by 'change' only (matching their
        // model-binding event). A single toggle fires both 'input' and 'change';
        // processing both runs the model update twice, which is benign for a
        // stable list but corrupts a filtered/computed list; the first update
        // mutates the row and the list reconciles, so the duplicate update lands
        // on the now-shifted item. Skip the redundant 'input' pass for these.
        const _inputType = e.target.type;
        if (e.type === 'input' && (_inputType === 'checkbox' || _inputType === 'radio')) {
            return;
        }

        // The record made when the control was bound (RenderingCore's
        // _buildModelRecord). Without one the modifiers are read off the DOM.
        const _modelRec = e.target._wfModel || null;
        const mods = _modelRec?.modelModifiers;

        // Handle lazy mode: skip 'input' events, only process 'change' and 'blur'
        const isLazy = mods ? mods.lazy : this._hasAttr(e.target, 'model-lazy');
        if (isLazy) {
            // Only process change/blur events in lazy mode
            if (e.type === 'input') {
                return;
            }
        } else {
            // For non-lazy mode: blur events are handled by element-level handlers (actions),
            // not by the document-level model update handler
            if (e.type === 'blur') {
                return;
            }
        }

        // Use _getInputValue to correctly handle checkboxes, numbers, etc.
        const currentValue = this._getInputValue(e.target, true, _modelRec?.elementMeta, mods);
        if (currentValue === undefined) return; // Skip unchecked radio buttons

        // A select the user has just changed: what it shows now is what it
        // is to go on showing when its options next change (the value kept
        // by applyModel would otherwise be the one from before the choice,
        // since a focused control is not written back to).
        if (e.target._wfWant !== undefined) {
            e.target._wfWant = e.target.multiple
                ? Array.from(e.target.selectedOptions, (o) => o.value)
                : e.target.value;
        }

        this._writeModel(e.target, this._getAttr(e.target, 'model'), currentValue, this._modelOwner(e.target));
    },
    /**
     * The component a control writes to. The record names the one that bound
     * the control, which the DOM cannot for one that has been moved (a
     * portal, a dialog library) or for a component's own root; a slot's
     * control has the slot. A control with neither (a list row's, one added
     * after init) belongs to the component around it. That one may not have
     * registered yet, which leaves the row, if there is one.
     * @private
     */
    _modelOwner(control)
    {
        if (control._wfModel) return control._wfModel.componentInstance;
        const slot = slotOfControl.get(control);
        if (slot) return slot.instance;
        const host = this._getComponentElement(control);
        return host && this.componentInstances.get(host.dataset.componentId);
    },
    /**
     * Write every control of a submitted form, for one that no event has
     * reported yet (browser autofill, a value set from code), where typing
     * in it would: one in a child component is the child's.
     * @private
     */
    _syncForm(formElement)
    {
        for (const input of formElement.querySelectorAll('input, select, textarea'))
        {
            const path = this._getAttr(input, 'model');
            const value = path ? this._getInputValue(input) : undefined;
            // No model, or an unchecked radio
            if (value !== undefined) this._writeModel(input, path, value, this._modelOwner(input));
        }
    },
    // #region FEATURE_VALIDATION
    /**
     * Parse a component's rules: block into evaluable form, once per
     * instance. Rule name is the user-facing message unless message:
     * overrides it. check: and when: accept the same two forms: a string,
     * compiled through the CSP evaluator (every identifier must be a state
     * or computed name; WF-228 refuses unknowns at parse, so a typo cannot
     * silently gate a form), or a function bound to the component. fields:
     * defaults to the state variables a string check reads; a function
     * check with no fields: marks nothing.
     * @returns {Array|null} Parsed rules, or null when none are declared
     * @private
     */
    _parseComponentRules(instance)
    {
        if (instance._parsedRules !== undefined) return instance._parsedRules;
        const def = instance.definition;
        const defRules = def && def.rules;
        if (!defRules || typeof defRules !== 'object') { instance._parsedRules = null; return null; }
        const stateKeys = Object.keys(def.state || {}).filter(k => !k.startsWith('_'));
        const known = new Set([...stateKeys, ...Object.keys(def.computed || {})]);
        const out = [];
        for (const [name, spec] of Object.entries(defRules))
        {
            const isObj = spec && typeof spec === 'object';
            const message = (isObj && spec.message) || name;
            const check = (typeof spec === 'string') ? spec : (isObj ? spec.check : null);
            // A check: or a when: in either form, as { vars, fn }: vars are the
            // names an expression reads, null for a function. Returns null,
            // with a warning, for one that cannot be used.
            const refuse = (why) => {
                wfError(WF_ERRORS.RULE_CONFIG, { warn: true, context: `rule "${name}" in component "${instance.name}": ${why}` });
                return null;
            };
            const compile = (source, notEither) => {
                if (typeof source === 'function') return { vars: null, fn: source };
                if (typeof source !== 'string') return __DEV__ ? refuse(notEither) : null;
                let ast;
                try { ast = parseExpression(source); } catch (e) { return __DEV__ ? refuse(`parse error (${e.message})`) : null; }
                const vars = [...extractIdentifiers(ast, new Set())];
                const unknown = vars.filter(v => !known.has(v));
                if (unknown.length) return __DEV__ ? refuse(`unknown variable${unknown.length > 1 ? 's' : ''} "${unknown.join('", "')}"`) : null;
                const fn = getCSPSafeEvaluatorWithArgs(source, vars, _ruleAstCache, 'rule');
                if (!fn) return __DEV__ ? refuse('expression not evaluable') : null;
                return { vars, fn };
            };
            const checkPart = compile(check, __DEV__ && 'no check expression or function');
            if (!checkPart) continue;
            let whenPart = null;
            if (isObj && spec.when !== undefined)
            {
                whenPart = compile(spec.when, __DEV__ && 'when: must be a string or function');
                if (!whenPart) continue;
            }
            const fields = (isObj && Array.isArray(spec.fields))
                ? spec.fields
                : (checkPart.vars || []).filter(v => stateKeys.includes(v));
            out.push({ name, message, check: checkPart, when: whenPart, fields });
        }
        instance._parsedRules = out.length ? out : null;
        return instance._parsedRules;
    },

    /**
     * Whether a rule holds: true, false, or null when it cannot be told and
     * the rule is skipped for this pass. A rule whose when: is off holds.
     *
     * What a function check: or when: returns IS the verdict, and three
     * returns are never a real one: a promise (always truthy, so an async
     * function would report success whatever it resolves to), undefined
     * (usually a missing return), and a string (truthy even when it reads
     * like a failure message).
     * @returns {boolean|null}
     * @private
     */
    _ruleHolds(rule, instance)
    {
        const ctx = instance.context;
        try
        {
            for (const part of [rule.when, rule.check])
            {
                if (!part) continue;
                const verdict = part.vars ? part.fn(...part.vars.map(v => ctx[v])) : part.fn.call(ctx);
                if (!part.vars && (verdict === undefined || typeof verdict === 'string' || (verdict && typeof verdict.then === 'function')))
                {
                    if (__DEV__ && !rule.verdictWarned)
                    {
                        rule.verdictWarned = true;
                        const what = verdict === undefined ? 'undefined (did you forget to return?)'
                            : typeof verdict === 'string' ? `the string ${JSON.stringify(verdict)} (a rule returns true when it HOLDS; put the wording in the rule name or message:)`
                            : 'a promise (async checks are not supported; rules run synchronously)';
                        wfError(WF_ERRORS.RULE_VERDICT_INVALID, { warn: true, context: `rule "${rule.name}" in component "${instance.name}"${part === rule.when ? ': when:' : ''} returned ${what}` });
                    }
                    return null;
                }
                if (part === rule.check) return !!verdict;
                if (!verdict) return true;
            }
        } catch (e)
        {
            if (__DEV__ && !rule.evalWarned)
            {
                rule.evalWarned = true;
                wfError(WF_ERRORS.RULE_EVAL_ERROR, { warn: true, context: `rule "${rule.name}" in component "${instance.name}" threw (${e.message}); skipped for this pass` });
            }
        }
        return null;
    },

    /**
     * Show a message in a form's data-error-for element for a field or a
     * rule, or clear and hide it.
     * @param {string|null} message
     * @private
     */
    _showFormError(formElement, name, message)
    {
        const el = formElement.querySelector(this._attrSelector('error-for', CSS.escape(name)));
        if (!el || el.textContent === (message || '')) return;
        el.textContent = message || '';
        el.style.display = message ? '' : 'none';
    },

    /**
     * Evaluate a component's cross-field rules against current state and
     * apply the standard status plumbing: .invalid on the fields' inputs,
     * data-error-for elements (per field and per rule name), entries in
     * validationErrors. A rule that cannot be told (_ruleHolds) is skipped
     * and leaves the page as it is.
     * @param {Object} [shown] - While the user types: the errors on the page.
     *     A failing rule that is not among them counts, and shows nothing.
     * @returns {boolean} True when any rule failed
     * @private
     */
    _applyComponentRules(formElement, instance, validationErrors, shown)
    {
        let anyFailed = false;
        for (const rule of this._parseComponentRules(instance) || [])
        {
            const holds = this._ruleHolds(rule, instance);
            if (holds === null) continue;
            if (!holds)
            {
                anyFailed = true;
                if (shown && !(rule.name in shown)) continue;
                validationErrors[rule.name] = rule.message;
            }
            this._showFormError(formElement, rule.name, holds ? null : rule.message);
            for (const field of rule.fields)
            {
                const input = formElement.querySelector(this._attrSelector('model', CSS.escape(field)));
                if (!holds)
                {
                    validationErrors[field] = rule.message;
                    if (input) this._markInput(input, true);
                    this._showFormError(formElement, field, rule.message);
                }
                // A rule that just started passing must also release inputs
                // and field messages the per-input pass did not touch on this
                // run (blur path touches only the blurred input). A field
                // another rule has just failed keeps its mark.
                else if (input && input.classList.contains('invalid') && !(field in validationErrors) && !this._validateInput(input))
                {
                    this._markInput(input, false);
                    this._showFormError(formElement, field, null);
                }
            }
        }
        return anyFailed;
    },

    /**
     * Mark an input as failing or passing: the `invalid` class, and
     * aria-invalid beside it.
     *
     * aria-invalid is the app's when the markup or a binding provides it: it
     * is set only where there is none, and only one set here is removed.
     * Radios carry it on their radiogroup, since ARIA does not support it on
     * a radio. A custom element describes itself to assistive technology.
     * @param {HTMLElement} input
     * @param {boolean} invalid
     * @private
     */
    _markInput(input, invalid)
    {
        input.classList.toggle('invalid', invalid);

        const el = input.type === 'radio' ? input.closest('[role="radiogroup"]')
            : input.tagName.includes('-') ? null : input;
        if (el)
        {
            if (!invalid)
            {
                if (ariaInvalidSet.delete(el)) el.removeAttribute(ARIA_INVALID);
            } else if (!el.hasAttribute(ARIA_INVALID) && !(this._getAttr(el, 'bind-attr') || '').includes(ARIA_INVALID))
            {
                el.setAttribute(ARIA_INVALID, 'true');
                ariaInvalidSet.add(el);
            }
        }
    },

    /**
     * Validate a whole form for a submit: mark its inputs, write its messages
     * and the component's state, and, when it fails, dispatch submit-invalid
     * on the form. That event comes last, so its handler reads the result.
     * @param {HTMLFormElement} formElement
     * @param {Object} instance - The component instance
     * @param {Function} onInvalid - Called with the submit-invalid event when
     *     it reaches the form, before the form's other listeners
     * @returns {boolean} True when the form is valid
     * @private
     */
    _validateForm(formElement, instance, onInvalid)
    {
        let hasErrors = false;
        const validationErrors = {};
        const inputElements = formElement.querySelectorAll(this._attrSelector('model'));

        inputElements.forEach(input =>
        {
            const modelPath = this._getAttr(input, 'model');
            const error = this._validateInput(input);
            if (error)
            {
                hasErrors = true;
                validationErrors[modelPath] = error;
            }
            this._markInput(input, !!error);
            this._showFormError(formElement, modelPath, error);
        });

        // Cross-field rules: declared facts about form state, checked on the
        // same pass and folded into the same status plumbing.
        if (this._applyComponentRules(formElement, instance, validationErrors)) hasErrors = true;

        this._storeFormValidity(instance, !hasErrors, validationErrors);

        if (hasErrors)
        {
            // Listening for this one dispatch only: a listener left on the
            // form would run again at the next failed submit.
            const listenerOptions = { capture: true, once: true };
            formElement.addEventListener('submit-invalid', onInvalid, listenerOptions);
            const fields = Array.from(inputElements).filter(input => input.classList.contains('invalid'));
            const event = new CustomEvent('submit-invalid', {
                bubbles: true,
                cancelable: true,
                detail: { errors: { ...validationErrors }, fields }
            });
            const root = formElement.getRootNode();
            const focused = root.activeElement;
            formElement.dispatchEvent(event);
            formElement.removeEventListener('submit-invalid', onInvalid, listenerOptions);

            // A task of its own, after the updates the handlers' writes
            // queued: a section a handler opens is open by then, and focus
            // the app moved, in the handler or just after, has moved.
            if (this.options.focusInvalid)
            {
                setTimeout(() =>
                {
                    // A submit button that a binding disabled or hid has
                    // lost its focus; the app did not move it.
                    const lost = focused && (focused.matches(':disabled') || !focused.getClientRects().length);
                    const now = root.activeElement;
                    if (!event.defaultPrevented && (now === focused || (lost && (!now || now === document.body))))
                    {
                        this._goToInvalidField(fields, focused);
                    }
                });
            }
        }

        return !hasErrors;
    },

    /**
     * Bring the user to the first failing field they can reach, by moving
     * focus to it. Where touch is the main input that would open the
     * on-screen keyboard over the page, so there focus moves only when the
     * form was submitted from a text field, whose keyboard is open already.
     * Otherwise the field is scrolled to the middle of the screen.
     * @param {Array<HTMLElement>} fields - The failing inputs, in page order
     * @param {Element|null} focused - The element that has focus
     * @private
     */
    _goToInvalidField(fields, focused)
    {
        // :read-write matches text fields; not buttons, checkboxes or selects
        if (matchMedia('(pointer: coarse)').matches && !(focused && focused.matches(':read-write')))
        {
            const field = fields.find(input => input.isConnected &&
                (!input.checkVisibility || input.checkVisibility({ checkVisibilityCSS: true })));
            if (field) field.scrollIntoView({ block: 'center' });
        } else
        {
            // focus() does nothing on a field that is hidden or disabled
            fields.find(input =>
            {
                input.focus();
                return input.getRootNode().activeElement === input;
            });
        }
    },

    /**
     * Write a validation pass's result to the component's state, when it
     * differs from what the state holds.
     * @param {Object} instance - The component instance
     * @param {boolean} valid - Whole-form validity
     * @param {Object} validationErrors - { [modelPath or rule name]: message }
     * @private
     */
    _storeFormValidity(instance, valid, validationErrors)
    {
        const state = instance.state;
        if (!state || (state.formValid === valid &&
            JSON.stringify(state.validationErrors || {}) === JSON.stringify(validationErrors))) return;
        state.formValid = valid;
        state.validationErrors = validationErrors;
    },
    /**
     * Validate a single input element
     * @param {HTMLElement} input - The input element to validate
     * @returns {string|null} - Error message or null if valid
     */
    _validateInput(input)
    {
        // Use the browser's native Constraint Validation API
        // This covers required, type (email/url/number), min, max, step,
        // minlength, maxlength, pattern, and any future HTML5 constraints.
        // A custom element may have no validity; its data-validate rule
        // below still applies.
        if (input.validity && !input.validity.valid)
        {
            return input.validationMessage || 'This field is invalid';
        }

        // Fallback: minlength check for programmatic values
        // The native API only flags tooShort when the user has typed into the field
        // (the "dirty value flag" spec behavior). Since WF syncs state→DOM
        // programmatically, we check minlength manually as a safety net.
        const minLen = input.getAttribute('minlength');
        if (minLen && input.value && input.value.length < parseInt(minLen, 10))
        {
            return `Please enter at least ${minLen} characters`;
        }

        // Custom validation via data-validate attribute (on top of native)
        let v = validationCache.get(input);
        if (!v) {
            v = {
                customValidate: this._getAttr(input, 'validate') || null,
                customMessage: this._getAttr(input, 'validate-message') || null
            };
            validationCache.set(input, v);
        }

        if (v.customValidate)
        {
            const value = input.value;

            // Regex pattern: data-validate="/^[A-Z]+$/"
            if (v.customValidate.startsWith('/') &&
                v.customValidate.endsWith('/'))
            {
                const pattern = new RegExp(
                    v.customValidate.substring(1, v.customValidate.length - 1)
                );
                if (!pattern.test(value))
                {
                    return v.customMessage || 'Invalid format';
                }
            }

            // Predefined validation types
            switch (v.customValidate)
            {
                case 'number':
                    if (isNaN(parseFloat(value)))
                    {
                        return 'Please enter a valid number';
                    }
                    break;
                case 'integer':
                    if (!/^-?\d+$/.test(value))
                    {
                        return 'Please enter a valid integer';
                    }
                    break;
            }
        }

        return null; // No validation error
    },
    /**
     * Parse validation triggers from a form element.
     * - `data-validate-on="blur,submit"` → Set{'blur', 'submit'}
     * - `data-validate-on="blur"` → Set{'blur'}
     * - `data-validate-on="submit"` → Set{'submit'}
     * @param {HTMLFormElement} formElement
     * @returns {Set<string>} Set of validation triggers
     * @private
     */
    _getValidationTriggers(formElement) {
        const validateOn = this._getAttr(formElement, 'validate-on');
        if (validateOn) {
            return new Set(validateOn.split(',').map(s => s.trim().toLowerCase()));
        }
        return new Set();
    },

    /**
     * Handle blur/change/input validation for forms with data-validate-on.
     * On focusout: validates only if "blur" is in the trigger list.
     * On change: always validates; selects, checkboxes, and radios are
     * deliberate, complete actions that should clear errors immediately.
     * On input: validates a field that is marked, or any field while a rule's
     * message is on the page. Messages clear or change then, and none appears.
     * A message that cleared only as the field lost focus would move the
     * submit button while the mouse is pressed on it, and lose the click.
     * @param {Event} e - The focusout, change or input event
     * @private
     */
    _handleValidationBlur(e) {
        const input = e.target;
        if (!input || !input.getAttribute) return;
        const modelPath = this._getAttr(input, 'model');
        if (!modelPath) return;

        const form = input.closest('form');
        if (!form || !this._hasAttr(form, 'validate-on')) return;

        // Change events always validate (selects, checkboxes, radios are complete actions).
        // Focusout events only validate when "blur" is in the trigger list.
        const typing = e.type === 'input';
        const marked = input.classList.contains('invalid');
        if (e.type === 'focusout' && !this._getValidationTriggers(form).has('blur')) return;

        // The form's component, found as a submit finds it: a portaled form,
        // or one other code moved, is not inside it.
        const owner = this._submitOwner(form);
        const instance = owner && this.componentInstances.get(owner.id);
        const listed = (instance && instance.state && instance.state.validationErrors) || {};

        if (typing) {
            // These write state on change, which validates them.
            const mods = input._wfModel?.modelModifiers;
            if (input.type === 'checkbox' || input.type === 'radio' || input.tagName.includes('-') ||
                (mods ? mods.lazy : this._hasAttr(input, 'model-lazy'))) return;
            if (!marked &&
                !(instance && (this._parseComponentRules(instance) || []).some(rule => rule.name in listed))) return;
        }

        const error = typing && !marked ? null : this._validateInput(input);

        const show = () =>
        {
            // Radios share one value: choosing one settles the whole group. A
            // group is the radios of one name, as it is to the browser: the same
            // model path is a different question in each list row and component.
            form.querySelectorAll(this._attrSelector('model', CSS.escape(modelPath))).forEach(el =>
            {
                if (el === input || (input.type === 'radio' && input.name && el.name === input.name)) this._markInput(el, !!error);
            });

            const errorEl = form.querySelector(this._attrSelector('error-for', CSS.escape(modelPath)));
            // A screen reader can read a message out again when the same text is written.
            if (errorEl && !(typing && errorEl.textContent === (error || ''))) {
                errorEl.textContent = error || '';
                errorEl.style.display = error ? '' : 'none';
            }
        };
        // While the user types, a field that is good now may still be in a
        // failing rule: its message waits for the rules, below.
        if (error || !typing || !instance) show();
        if (!instance) return;

        // formValid is the validity of the whole form, read from every input
        // without marking one the user has not reached. validationErrors
        // lists the failing fields that are marked: the one just checked and
        // the ones already listed.
        const validationErrors = {};
        let valid = true;
        form.querySelectorAll(this._attrSelector('model')).forEach((el) => {
            const message = this._validateInput(el);
            if (!message) return;
            valid = false;
            const path = this._getAttr(el, 'model');
            if ((el === input && error) || path in listed) validationErrors[path] = message;
        });

        // Cross-field rules: live status. data-model has already synced this
        // input to state on the input event, so rules read current values.
        const before = validationErrors[modelPath];
        if (this._applyComponentRules(form, instance, validationErrors, typing && listed)) valid = false;
        if (typing && marked && !error && validationErrors[modelPath] === before) show();
        this._storeFormValidity(instance, valid, validationErrors);
    },

    // #endregion FEATURE_VALIDATION


    /**
     * Bind an input element for two-way data binding
     * @private
     */
    _bindModelElement(element, instance)
    {
        const path = this._getAttr(element, 'model');

        // Verify component boundary
        const componentElement = instance.element;
        const eventSourceComponent = this._getComponentElement(element);

        if (eventSourceComponent !== componentElement)
        {
            return; // Skip binding for elements in nested components
        }

        // Web Component bridge: detect custom elements by hyphen in tag name
        const tagName = element.tagName.toLowerCase();
        const isCustomElement = tagName.includes('-');

        if (isCustomElement) {
            // Deferred binding: if the custom element isn't defined yet, wait for it.
            // After whenDefined, allow a frame for the component's internal rendering
            // (Lit-based components like Web Awesome need this to process property sets).
            if (typeof customElements !== 'undefined' && !customElements.get(tagName)) {
                const adapter = this.getAdapter(tagName, element);
                customElements.whenDefined(tagName).then(() => {
                    const ready = adapter?.ready ? adapter.ready(element) : new Promise(r => requestAnimationFrame(r));
                    ready.then(() => {
                        this._bindWebComponentModel(element, instance, path);
                    });
                });
                return;
            }
            this._bindWebComponentModel(element, instance, path);
            return;
        }

        // Standard HTML element binding (unchanged)
        this._bindStandardModel(element, instance, path);
    },

    /**
     * Bind a Web Component element for two-way data binding.
     * Uses the adapter registry and data-model-event for event/property resolution.
     * @private
     */
    _bindWebComponentModel(element, instance, path)
    {
        const tagName = element.tagName.toLowerCase();
        const adapter = this.getAdapter(tagName, element);

        // Property resolution: adapter > default 'value'
        const valueProp = adapter?.prop || 'value';

        // Event resolution: data-model-event > adapter.event > native input+change
        // Smart default (event: null) listens for both input and change,
        // covering text inputs (input event) and selects/booleans (change event).
        const eventOverride = this._getAttr(element, 'model-event');
        let events;
        if (eventOverride) {
            events = [eventOverride];
        } else if (adapter?.event) {
            events = [adapter.event];
        } else {
            events = ['input', 'change'];
        }

        // Unique per binding: destroy removes each listener by this key.
        const bindingKey = `model-${instance.id}-${path}-${this._handlerKeySeq = (this._handlerKeySeq || 0) + 1}`;

        // Determine expected type from initial state for coercion
        const initialValue = instance.stateManager.getValue(path);
        const expectedType = initialValue === null || initialValue === undefined
            ? null : typeof initialValue;

        const handler = (e) =>
        {
            // Value extraction: for non-value properties (e.g. 'checked'), always
            // read from the element directly; e.detail.value would return the HTML
            // value attribute (e.g. "" or "on") instead of the boolean checked state.
            let value;
            if (valueProp !== 'value') {
                value = element[valueProp];
            } else if (e.detail && e.detail.value !== undefined) {
                value = e.detail.value;
            } else {
                value = element[valueProp];
            }

            // Coerce string to number for numeric state (DOM .value is always string)
            if (expectedType === 'number' && typeof value === 'string' && value !== '') {
                value = Number(value);
            }

            try
            {
                instance.stateManager.setValue(path, value);
            } catch (error)
            {
                this._handleError(`Error updating model at path: ${path}`, error, instance);
            }
        };

        events.forEach(evt => {
            this.eventHandlers.set(`${bindingKey}-${evt}`, handler);
            element.addEventListener(evt, handler);
        });

        // Set initial value from state via property assignment
        const listItemParent = __FEATURE_LISTS__ ? this._findListItemAncestor(element) : null;
        if (listItemParent) {
            return;
        }

        try
        {
            const value = instance.stateManager.getValue(path);
            if (value !== undefined && value !== null) {
                element[valueProp] = value;
            }
        } catch (error)
        {
            this._handleError(`Error setting initial value for model: ${path}`, error, instance);
        }
    },

    /**
     * Bind a standard HTML element for two-way data binding.
     * Extracted from original _bindModelElement for clarity.
     * @private
     */
    _bindStandardModel(element, instance, path)
    {
        // Initial value setting only; event handling is delegated to
        // document-level _handleInputChange (capture phase)

        // Skip for list items; they get values from item data during rendering
        const listItemParent = __FEATURE_LISTS__ ? this._findListItemAncestor(element) : null;
        if (listItemParent) {
            return;
        }

        try
        {
            const value = instance.stateManager.getValue(path);
            this._setInputValue(element, value);
        } catch (error)
        {
            this._handleError(`Error setting initial value for model: ${path}`, error, instance);
        }
    }

};
