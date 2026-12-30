/**
 * WildflowerJS Initial Render Batching Test Suite
 *
 * Tests that _scheduleInitialRender batches rapid component registrations
 * into a minimal number of render passes instead of creating redundant timers.
 */

import { describe, it, expect, beforeEach, afterEach, beforeAll } from 'vitest'
import { loadFramework, isMinifiedBuild } from './helpers/load-framework.js'

async function waitForCompleteRender() {
  if (window.wildflower?._forceCompleteRender) {
    await window.wildflower._forceCompleteRender()
  }
  await new Promise(resolve => setTimeout(resolve, 50))
}

describe('Initial Render Batching', () => {
  let testContainer
  let wildflower

  beforeAll(async () => {
    await loadFramework()
  })

  beforeEach(() => {
    wildflower = window.wildflower

    if (wildflower.componentDefinitions) {
      wildflower.componentDefinitions.clear()
    }
    if (wildflower.componentInstances) {
      wildflower.componentInstances.clear()
    }
    if (wildflower.storeManager && wildflower.storeManager._namedStores) {
      wildflower.storeManager._namedStores.clear()
    }
    if (wildflower._templateCache) {
      if (wildflower._templateCache.general) wildflower._templateCache.general.clear()
      if (wildflower._templateCache.lists) wildflower._templateCache.lists.clear()
      if (wildflower._templateCache.compiled) wildflower._templateCache.compiled.clear()
      if (wildflower._templateCache.extracted) wildflower._templateCache.extracted.clear()
      if (wildflower._templateCache.fragmentPools) wildflower._templateCache.fragmentPools.clear()
      if (wildflower._templateCache.stats) wildflower._templateCache.stats.clear()
    }

    testContainer = document.createElement('div')
    testContainer.id = 'test-container'
    testContainer.style.position = 'absolute'
    testContainer.style.left = '-9999px'
    document.body.appendChild(testContainer)
  })

  afterEach(() => {
    if (testContainer && testContainer.parentNode) {
      testContainer.parentNode.removeChild(testContainer)
    }
  })

  it.skipIf(isMinifiedBuild())('one timer serves every _scheduleInitialRender call made before it fires', async () => {
    await waitForCompleteRender()
    let timerCount = 0
    const originalSetTimeout = window.setTimeout
    window.setTimeout = function(...args) {
      timerCount++
      return originalSetTimeout.apply(window, args)
    }

    try {
      for (let i = 0; i < 6; i++) wildflower._scheduleInitialRender()

      // The pass mounts lists, so a tier without lists schedules nothing.
      expect(timerCount).toBe(wildflower.features.lists ? 1 : 0)
    } finally {
      window.setTimeout = originalSetTimeout
      await waitForCompleteRender()
    }
  })
})
