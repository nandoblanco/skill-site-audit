# Manual Review Boundaries

Automated Playwright and axe checks catch structural markup defects, computed-style issues, and obvious runtime failures. They cannot prove full WCAG conformance or real-world usability.

Always list these unperformed manual checks as `required` (never `passed`) unless you explicitly tested them and recorded the environment and method:

- **Content meaning & alternatives:** Whether `alt` text, headings, labels, error messages, and link text accurately describe the content and task in context.
- **Logical reading & focus order:** Whether DOM order, Tab sequence, and visual layout match the user's task across responsive breakpoints.
- **Real assistive technology:** Behavior in actual screen readers (NVDA, JAWS, VoiceOver, TalkBack), including live-region (`aria-live`) announcements, timing, and verbosity.
- **Zoom, text spacing & reflow:** Readability and operability at 200% browser zoom, 400% reflow, and user-overridden text spacing.
- **Interactive flows & error recovery:** Multi-step forms, validation feedback, session timeouts, drag/drop alternatives, and touch-target usability on real mobile hardware.
- **Motion & media:** Captions, transcripts, audio controls, flashing content, and honoring `prefers-reduced-motion`.
