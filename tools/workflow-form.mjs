import assert from 'node:assert/strict'

// Saving twice overwrites the same key. Keep the counter in the original document
// so navigation can't silently reset it while leaving the saved draft in storage.
export async function observeWorkflowForm(page, key) {
  const read = await page.evaluateHandle((key) => {
    let submits = 0
    document.querySelector('form').addEventListener('submit', () => submits++, true)
    return () => ({ submits, draft: JSON.parse(localStorage.getItem(key)) })
  }, key)
  return async (expected) => {
    const { submits, draft } = await read.evaluate((snapshot) => snapshot())
    assert.equal(submits, expected, 'Unexpected form submission count for ' + key)
    if (expected === 0) assert.equal(draft, null)
    return draft
  }
}
