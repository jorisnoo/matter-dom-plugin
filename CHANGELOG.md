# Changelog

## [2.1.0] - 2027-01-01

### Added

- Set `grabAtPointer: true` to hold a body where it was pressed. The default still pulls from the centre.

### Fixed

- A new press immediately after a release or cancellation can grab a different body before the next animation frame.
- A fast drag selects the body under the initial press and keeps following the mouse outside the scene.
- Removing a dragged body or its containing group ends the drag once. A replacement under the pointer stays put until the next press.

## [2.0.6] - 2027-01-01

### Fixed

- Keep a drag attached to the original finger or mouse button, even when multiple fingers move together. Lifting the first finger ends the drag. Cancelling a touch ends its drag once without reporting a mouse release.
- Remove the extra touch and window listeners installed by Matter.js 1.1 when a scene changes elements or is destroyed during a drag. Caller-supplied mice stay connected.

## [2.0.5] - 2026-12-29

### Fixed

- End a drag when the mouse is released outside the scene, when the browser cancels a touch, or when the pointer next moves with the primary button up after a release the page never saw. The body used to stay attached to the pointer until the next click in the scene.
- Cancel the browser's own drag of images, links and selected text inside a body's element, so those bodies follow the pointer and are released like any other.

## [2.0.4] - 2026-12-14

### Fixed

- Disconnect every previous mouse target when a drag constraint changes elements, even on older Matter.js releases. Destroying a constraint leaves caller-supplied mice connected.

## [2.0.3] - 2026-11-19

### Fixed

- Align DOM transforms and rotation pivots with asymmetric rounded colliders, clamp polygon chamfers and choose circle detail from the displayed radius.
- Reject incomplete DOM options and elements with no measurable area before creating invalid physics bodies.
- Release a held body and clean up owned mouse listeners when destroying a drag constraint.
- Document exact GitHub installation tags, radius units and how to keep drag interactions scoped to the scene.

## [2.0.2] - 2026-10-05

### Fixed

- Keep rounded DOM blocks draggable when their requested corner radius is larger than the block allows. Clamp scalar and per-corner radii to half the shorter side so small pill-shaped blocks retain valid convex colliders and pass mouse hit tests.

## [2.0.1] - 2026-10-05

### Fixed

- Anchor DOM bodies to their containing block's origin so normal HTML flow does not offset rendering or drag selection. Measure block colliders after applying absolute positioning so auto-sized elements match their physics geometry.
- Respect mouse collision filters and actual body shapes when selecting a body, and allow dragging compound bodies through their DOM parts.
- Render compound parts with their individual rotations.
- Preserve DOM rendering and coordinate conversion when polygons with fewer than three sides fall back to circles.
- Prevent repeated renderer starts from creating extra animation loops that cannot be stopped.
- Make mouse constraint types compatible with Matter.js world insertion and drag events, including compound parents.
- Include the required Matter.js fork in the installation instructions and document scene positioning and sizing.
