/**
 * Props for the Kobalte hover-card trigger wrapper. Kobalte makes a non-anchor trigger keyboard-focusable
 * (`role="link"` with `tabIndex=0`), so pinning `tabIndex` here would take the card out of keyboard reach.
 */
export function hoverCardTriggerProps() {
  return { as: "div" as const, "data-slot": "hover-card-trigger" }
}
