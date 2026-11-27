# Dialog & Drawer Lifecycle Checklist

Use this checklist when auditing modal dialogs, slide-over drawers, confirmation sheets, and popovers in interactive state mode.

1. **Semantics & naming:** Prefer native `<dialog>` with `showModal()` for modals. Verify the dialog has a programmatic accessible name (`aria-labelledby` pointing to its visible heading, or `aria-label` when no heading exists) and uses `aria-modal="true"` only when background interaction is genuinely blocked.
2. **Initial focus on open:** Opening moves focus deliberately inside the dialog (to a heading with `tabindex="-1"`, primary explanatory container, or first safe control) without scrolling critical context out of view or focusing a destructive action by default.
3. **Keyboard containment:** While a modal is open, `Tab` and `Shift+Tab` stay inside the dialog and never wander into hidden background controls.
4. **Inert background:** Background content is actually inert (`<dialog>.showModal()`, `inert` attribute, or equivalent) rather than only covered by a translucent backdrop.
5. **Dismissal controls:** A visible, named, keyboard-reachable close control exists, and `Escape` closes the dialog unless the product has a documented blocking reason.
6. **Focus restoration on close:** Closing restores focus to the triggering element, or to a logical successor (such as the list heading or next item) if the trigger was removed or the route changed.
7. **Edge conditions:** Verify nested/stacked overlays, narrow mobile viewports (`375px`), 200% browser zoom, and `prefers-reduced-motion: reduce`.
