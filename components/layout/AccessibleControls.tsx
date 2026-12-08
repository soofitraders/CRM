'use client'

import { useEffect } from 'react'

/**
 * Gives every form control a proper accessible name, so a screen reader can say what a field
 * or filter is for (nothing changes on screen).
 *
 * Many screens show a visible <label> next to a field without linking the two, and many
 * filters are just a dropdown or a search box. For each control that has no name yet, in order:
 *   1. the visible <label> that sits right before it is linked to it (label for = field id)
 *   2. the placeholder text is used ("Search name or email...")
 *   3. a dropdown whose first option is "All X" is named "Filter by x"
 *   4. two date boxes side by side are named "From date" and "To date"
 * A control that already has a name (label, aria-label, title) is never touched, and one that
 * cannot be named safely is left alone.
 */

const CONTROLS =
  'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea'

let counter = 0

function hasName(el: HTMLElement): boolean {
  if ((el.getAttribute('aria-label') || '').trim()) return true
  if (el.getAttribute('aria-labelledby')) return true
  if ((el.getAttribute('title') || '').trim()) return true
  const labels = (el as HTMLInputElement).labels
  return !!(labels && labels.length > 0)
}

/** The visible label whose NEXT control (in page order) is this one, within 3 levels up */
function labelFor(el: HTMLElement): HTMLLabelElement | null {
  let parent: HTMLElement | null = el.parentElement
  for (let depth = 0; depth < 3 && parent; depth++, parent = parent.parentElement) {
    const labels = Array.from(parent.querySelectorAll('label')).filter(
      (l) => !l.htmlFor && !l.querySelector(CONTROLS) && (l.textContent || '').trim()
    )
    if (labels.length === 0) continue
    const controls = Array.from(parent.querySelectorAll<HTMLElement>(CONTROLS))
    for (let i = labels.length - 1; i >= 0; i--) {
      const label = labels[i]
      if (!(label.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) continue
      const next = controls.find((c) => label.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING)
      if (next === el) return label
    }
  }
  return null
}

function fallbackName(el: HTMLElement): string | null {
  const placeholder = (el.getAttribute('placeholder') || '').replace(/[.…]+$/, '').trim()
  if (placeholder && !/^(optional|0\.00?)$/i.test(placeholder)) return placeholder

  if (el instanceof HTMLSelectElement) {
    const first = (el.options[0]?.text || '').trim()
    const m = /^all\s+(.+)$/i.exec(first)
    if (m) return `Filter by ${m[1].toLowerCase()}`
    return null
  }

  if (el instanceof HTMLInputElement && el.type === 'date') {
    const dates = Array.from(el.parentElement?.querySelectorAll<HTMLInputElement>('input[type=date]') || [])
    if (dates.length === 2) return dates[0] === el ? 'From date' : 'To date'
  }
  return null
}

function nameControl(el: HTMLElement) {
  if (el.dataset.a11y || hasName(el)) return
  if (!(el.offsetWidth || el.offsetHeight)) return // hidden for now; it is checked again when shown

  const label = labelFor(el)
  if (label) {
    if (!el.id) el.id = `field-${++counter}`
    label.htmlFor = el.id
    el.dataset.a11y = '1'
    return
  }
  const name = fallbackName(el)
  if (name) el.setAttribute('aria-label', name)
  el.dataset.a11y = '1'
}

export function nameAllControls(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>(CONTROLS).forEach(nameControl)
}

export default function AccessibleControls() {
  useEffect(() => {
    let queued = false
    const run = () => {
      queued = false
      nameAllControls()
    }
    const schedule = () => {
      if (queued) return
      queued = true
      requestAnimationFrame(run)
    }
    run()
    const observer = new MutationObserver(schedule)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])

  return null
}
