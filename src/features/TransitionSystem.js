/**
 * TransitionSystem - CSS transitions
 *
 * @module
 */

/**
 * Methods to be mixed into WildflowerJS.prototype
 */
export const TransitionSystemMethods = {
/**
     * Handle visibility change with transition support
     * Called when data-show or data-render changes and element has data-transition
     * @param {HTMLElement} element - The element being shown/hidden
     * @param {Object} context - The conditional context
     * @param {boolean} isVisible - Target visibility state
     * @param {Object} instance - Component instance (for JS hooks)
     * @private
     */
    _handleTransitionedVisibilityChange(element, context, isVisible, instance)
    {
        const transitionName = this._getAttr(element, 'transition');
        if (!transitionName) {
            // No transition, use default behavior
            context._updateConditionalElement(isVisible);
            return;
        }

        // Use element properties for ALL state tracking (simpler, more reliable)
        // _transitionTarget: the visibility state we're at or transitioning to
        // _transitionInProgress: whether a transition animation is running
        // _transitionLock: prevent re-entrant calls during hook execution
        // _transitionRun: which transition is the element's current one; a
        // step of any other does nothing

        // First render: initialize without animation
        if (element._transitionTarget === undefined) {
            element._transitionTarget = isVisible;
            if (context.mode !== 'render') {
                // The tag's verdict, kept for a component's root: block,
                // which hides the root as well while it says so.
                element._wfTagShow = isVisible;
                element.style.display = isVisible && element._wfRootShow !== false ? '' : 'none';
            } else {
                context._updateConditionalElement(isVisible);
            }
            return;
        }

        // Prevent re-entrant calls (e.g., from hooks modifying state)
        if (element._transitionLock) {
            return;
        }

        // Already at or transitioning to this state: skip
        if (element._transitionTarget === isVisible) {
            return;
        }

        // Cancel any pending transition (both RAF and timeout)
        if (element._transitionRAF) {
            cancelAnimationFrame(element._transitionRAF);
            element._transitionRAF = null;
        }
        if (element._transitionTimeout) {
            clearTimeout(element._transitionTimeout);
            element._transitionTimeout = null;
        }

        // Clean up any existing transition classes
        this._cleanupTransitionClasses(element, transitionName);

        // Set new target BEFORE starting transition
        element._transitionTarget = isVisible;
        element._transitionInProgress = true;
        element._transitionRun = {};
        // The elements this component has a transition under way on, for its
        // teardown (_cancelTransitions); each leaves the set once the last
        // hook of its transition has run.
        if (instance) (instance._transitionEls || (instance._transitionEls = new Set())).add(element);

        if (isVisible) {
            this._runEnterTransition(element, transitionName, context, instance);
        } else {
            this._runLeaveTransition(element, transitionName, context, instance);
        }
    },
    /**
     * A component being removed gives up its transitions: a frame or a timer
     * still pending is cancelled, so no hook runs for a component that is
     * gone, and each element it ran a transition on is left with no
     * transition class and no record of one. The next component to take the
     * element shows or hides it as on a first render, even when one of those
     * hooks is what removed this component and is still running.
     * @param {Object} instance - Component instance
     * @private
     */
    _cancelTransitions(instance)
    {
        const elements = instance._transitionEls;
        if (!elements) return;
        instance._transitionEls = null;
        for (const element of elements) {
            if (element._transitionRAF) cancelAnimationFrame(element._transitionRAF);
            if (element._transitionTimeout) clearTimeout(element._transitionTimeout);
            element._transitionRAF = element._transitionTimeout = null;
            const transitionName = this._getAttr(element, 'transition');
            if (transitionName) this._cleanupTransitionClasses(element, transitionName);
            element._transitionTarget = element._transitionRun = undefined;
            element._transitionInProgress = element._transitionLock = false;
        }
    },
    /**
     * Run enter transition (element becoming visible)
     * @param {HTMLElement} element - The element
     * @param {string} transitionName - Transition name (e.g., 'fade')
     * @param {Object} context - Conditional context
     * @param {Object} instance - Component instance
     * @private
     */
    _runEnterTransition(element, transitionName, context, instance)
    {
        const enterClass = `${transitionName}-enter`;
        const enterActiveClass = `${transitionName}-enter-active`;
        const run = element._transitionRun;

        // Call JS hook: onBeforeEnter (check both instance.context and instance directly)
        const hookContext = instance?.context || instance;
        if (hookContext?.onBeforeEnter) {
            element._transitionLock = true;
            try {
                hookContext.onBeforeEnter.call(hookContext, element);
            } finally {
                element._transitionLock = false;
            }
            // The hook removed its own component: the transition was given
            // up there (_cancelTransitions), and nothing more is done.
            if (element._transitionRun !== run) return;
        }

        // For render mode, we need to insert the element first
        if (context.mode === 'render') {
            // Save transition state from templateClone before inserting
            const template = element;
            const savedTransitionTarget = element._transitionTarget;
            const savedTransitionInProgress = element._transitionInProgress;

            // Insert element into DOM (this updates context.element)
            context._updateConditionalElement(true);
            // Get the newly inserted element
            element = context.element;
            if (!element) return; // Safety check

            // Copy transition state to the newly inserted element
            // (cloneNode doesn't copy custom JS properties)
            element._transitionTarget = savedTransitionTarget;
            element._transitionInProgress = savedTransitionInProgress;
            element._transitionRun = run;
            // The frame and the timer belong to the inserted element, so it
            // is the one the component keeps for its teardown.
            if (instance && instance._transitionEls) {
                instance._transitionEls.delete(template);
                instance._transitionEls.add(element);
            }
        }

        // Step 1: Add enter class (sets initial state like opacity:0, transform, etc.)
        element.classList.add(enterClass);

        // Step 2: Make element visible (for data-show), unless a component's
        // root: block hides this root (its show is not transitioned)
        if (context.mode !== 'render') {
            element._wfTagShow = true;
            if (element._wfRootShow !== false) element.style.display = '';
        }

        // Step 3: Force reflow to ensure the initial state is rendered
        void element.offsetHeight;

        // Step 4: Add enter-active class (triggers transition to final state)
        element._transitionRAF = requestAnimationFrame(() => {
            element._transitionRAF = null;

            // Check if transition was canceled
            if (element._transitionRun !== run) return;

            element.classList.add(enterActiveClass);

            // Call JS hook: onEnter
            if (hookContext?.onEnter) {
                element._transitionLock = true;
                try {
                    hookContext.onEnter.call(hookContext, element, () => {});
                } finally {
                    element._transitionLock = false;
                }
                // Given up inside the hook: no timer, no onAfterEnter.
                if (element._transitionRun !== run) return;
            }

            // Step 5: Wait for transition to complete, then clean up
            const duration = this._getTransitionDuration(element);
            element._transitionTimeout = setTimeout(() => {
                element.classList.remove(enterClass);
                element.classList.remove(enterActiveClass);
                element._transitionTimeout = null;
                element._transitionInProgress = false;

                // Call JS hook: onAfterEnter
                try {
                    if (hookContext?.onAfterEnter) {
                        element._transitionLock = true;
                        hookContext.onAfterEnter.call(hookContext, element);
                    }
                } finally {
                    this._endTransition(element, instance);
                }
            }, duration);
        });
    },
    /**
     * Run leave transition (element becoming hidden)
     * @param {HTMLElement} element - The element
     * @param {string} transitionName - Transition name (e.g., 'fade')
     * @param {Object} context - Conditional context
     * @param {Object} instance - Component instance
     * @private
     */
    _runLeaveTransition(element, transitionName, context, instance)
    {
        const leaveClass = `${transitionName}-leave`;
        const leaveActiveClass = `${transitionName}-leave-active`;
        const run = element._transitionRun;

        // Call JS hook: onBeforeLeave (check both instance.context and instance directly)
        const hookContext = instance?.context || instance;
        if (hookContext?.onBeforeLeave) {
            element._transitionLock = true;
            try {
                hookContext.onBeforeLeave.call(hookContext, element);
            } finally {
                element._transitionLock = false;
            }
            // The hook removed its own component: nothing more is done.
            if (element._transitionRun !== run) return;
        }

        // Step 1: Add leave class (captures current/initial state for leave)
        element.classList.add(leaveClass);

        // Step 2: Force reflow
        void element.offsetHeight;

        // Step 3: Add leave-active class (triggers transition to end state)
        element._transitionRAF = requestAnimationFrame(() => {
            element._transitionRAF = null;

            // Check if transition was canceled
            if (element._transitionRun !== run) return;

            element.classList.add(leaveActiveClass);

            // Call JS hook: onLeave
            if (hookContext?.onLeave) {
                element._transitionLock = true;
                try {
                    hookContext.onLeave.call(hookContext, element, () => {});
                } finally {
                    element._transitionLock = false;
                }
                // Given up inside the hook: no timer, no hiding, no
                // onAfterLeave.
                if (element._transitionRun !== run) return;
            }

            // Step 4: Wait for transition to complete, then hide/remove
            const duration = this._getTransitionDuration(element);
            element._transitionTimeout = setTimeout(() => {
                element._transitionTimeout = null;
                element._transitionInProgress = false;

                // Hide FIRST (before removing classes) to prevent the
                // element's base CSS from triggering a reverse transition
                // (e.g., grid-template-rows reverting from 0fr to 1fr).
                // Leave classes are cleaned up at the start of the next
                // transition via _cleanupTransitionClasses.
                context._updateConditionalElement(false);

                // Reset transition state on templateClone so the next
                // show cycle starts fresh (not skipped as "already at this state")
                if (context.mode === 'render' && context.templateClone) {
                    context.templateClone._transitionTarget = undefined;
                }

                // Call JS hook: onAfterLeave
                try {
                    if (hookContext?.onAfterLeave) {
                        element._transitionLock = true;
                        hookContext.onAfterLeave.call(hookContext, element);
                    }
                } finally {
                    this._endTransition(element, instance);
                }
            }, duration);
        });
    },
    /**
     * A transition's last hook has run: its component no longer keeps the
     * element for its teardown.
     * @private
     */
    _endTransition(element, instance)
    {
        element._transitionLock = false;
        if (instance && instance._transitionEls) instance._transitionEls.delete(element);
    },
    /**
     * Get the CSS transition duration for an element
     * @param {HTMLElement} element - The element
     * @returns {number} Duration in milliseconds
     * @private
     */
    _getTransitionDuration(element)
    {
        const style = getComputedStyle(element);

        // Check transition-duration and animation-duration
        // These can be comma-separated for multiple properties (e.g., "1s, 0.5s")
        const transitionDuration = style.transitionDuration;
        const animationDuration = style.animationDuration;

        // Parse a single duration value (e.g., '0.3s' or '300ms')
        const parseSingleDuration = (durationStr) => {
            if (!durationStr) return 0;
            const trimmed = durationStr.trim();
            if (trimmed === '0s' || trimmed === '0ms') return 0;
            const match = trimmed.match(/^([\d.]+)(s|ms)$/);
            if (!match) return 0;
            const value = parseFloat(match[1]);
            return match[2] === 's' ? value * 1000 : value;
        };

        // Parse comma-separated durations and return the maximum
        const parseMaxDuration = (durationStr) => {
            if (!durationStr) return 0;
            const durations = durationStr.split(',').map(parseSingleDuration);
            return Math.max(...durations, 0);
        };

        // Get the longest duration from transition or animation
        const tDuration = parseMaxDuration(transitionDuration);
        const aDuration = parseMaxDuration(animationDuration);

        // Return the maximum, with a small buffer for safety (1 frame at 60fps)
        const maxDuration = Math.max(tDuration, aDuration);
        return maxDuration > 0 ? maxDuration + 16 : 0;
    },
    /**
     * Clean up any transition classes from an element
     * @param {HTMLElement} element - The element
     * @param {string} transitionName - Transition name
     * @private
     */
    _cleanupTransitionClasses(element, transitionName)
    {
        element.classList.remove(`${transitionName}-enter`);
        element.classList.remove(`${transitionName}-enter-active`);
        element.classList.remove(`${transitionName}-leave`);
        element.classList.remove(`${transitionName}-leave-active`);
    }
    // #endregion FEATURE_TRANSITIONS
};
