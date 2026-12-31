import {
    Bounds,
    Common,
    Composite,
    Constraint,
    Detector,
    Events,
    Mouse,
    Sleeping,
    Vertices,
} from "matter-js";

const DomMouseConstraint = {};

// Matter uses button 0 for both mouse and touch. A new press can arrive
// between ticks, before we have saved its identifier for the next tick.
const activeTouchId = ({ mouse, _touchId }) => {
    if (mouse.button !== 0) {
        return null;
    }
    const { mousedown } = mouse.sourceEvents;
    if (!mousedown) {
        return _touchId;
    }
    const touch = mousedown.changedTouches?.[0];
    return touch ? (touch.identifier ?? 0) : null;
};

const _triggerEvents = function (mouseConstraint) {
    const { mouse } = mouseConstraint;
    const mouseEvents = mouse.sourceEvents;

    for (const event of ["mousemove", "mousedown", "mouseup"]) {
        if (mouseEvents[event]) {
            Events.trigger(mouseConstraint, event, { mouse });
            if (!mouseConstraint._engine) {
                return;
            }
        }
    }

    // Keep only the active touch identifier when Matter clears the events.
    if (mouseConstraint._disposeMouse) {
        mouseConstraint._touchId = activeTouchId(mouseConstraint);
    }
    Mouse.clearSourceEvents(mouse);
};

const releaseBody = (mouseConstraint) => {
    const { body, constraint, mouse } = mouseConstraint;
    constraint.bodyB = mouseConstraint.body = null;
    constraint.pointB = null;
    mouseConstraint._viewToWorld = null;
    if (body) {
        Events.trigger(mouseConstraint, "enddrag", { mouse, body });
    }
};

const cancelPress = (mouse) => {
    mouse.button = -1;
    // Since 1.1 Matter listens for mouseup and blur on the window during a press.
    Mouse._unwatchRelease?.(mouse);
};

const detachMouse = (mouse, element) => {
    element.removeEventListener("mousemove", mouse.mousemove);
    element.removeEventListener("mousedown", mouse.mousedown);
    element.removeEventListener("mouseup", mouse.mouseup);
    element.removeEventListener("wheel", mouse.mousewheel);
    element.removeEventListener("touchmove", mouse.mousemove);
    element.removeEventListener("touchstart", mouse.mousedown);
    element.removeEventListener("touchend", mouse.mouseup);
    element.removeEventListener("touchcancel", mouse.mouseup);
    Mouse.clearSourceEvents(mouse);
    cancelPress(mouse);
};

// Keep document capture for releases outside the scene, including on Matter 1.0.
const watchPress = (mouseConstraint, element) => {
    const { mouse } = mouseConstraint;
    const page = element.ownerDocument;
    mouseConstraint._touchId = null;

    const mouseup = (event) => {
        if (
            mouse.button !== -1 &&
            mouse.button === event.button &&
            activeTouchId(mouseConstraint) === null
        ) {
            mouse.mouseup(event);
        }
    };
    const mousemove = (event) => {
        if (mouse.button !== 0 || activeTouchId(mouseConstraint) !== null) {
            return;
        }
        if (event.buttons !== undefined && !(event.buttons & 1)) {
            // The release was lost to another window or a native drag.
            cancelPress(mouse);
        } else if (
            (mouseConstraint.body || mouse.sourceEvents.mousedown) &&
            !event.composedPath().includes(element)
        ) {
            // A fast pointer can outrun the element. Moves inside the scene
            // already reach Matter through its own listener.
            mouse.mousemove(event);
        }
    };
    const dragstart = (event) => {
        const isBodyElement = Composite.allBodies(
            mouseConstraint._engine.world,
        ).some(
            (body) =>
                Detector.canCollide(
                    body.collisionFilter,
                    mouseConstraint.collisionFilter,
                ) &&
                body.parts.some((part) =>
                    part.Dom?.element?.contains?.(event.target),
                ),
        );
        if (isBodyElement) {
            event.preventDefault();
        }
    };

    // Capture on the document so a release still arrives when it happens
    // outside the element or a page handler stops it from bubbling.
    page.addEventListener("mouseup", mouseup, true);
    page.addEventListener("mousemove", mousemove, true);
    element.addEventListener("touchcancel", mouse.mouseup);
    element.addEventListener("dragstart", dragstart);

    return () => {
        mouseConstraint._touchId = null;
        page.removeEventListener("mouseup", mouseup, true);
        page.removeEventListener("mousemove", mousemove, true);
        element.removeEventListener("dragstart", dragstart);
    };
};

// Older Matter releases assign mouse.element without detaching listeners.
// Observe only our own mouse so even multiple rebinds between ticks are safe.
const ownMouse = (mouseConstraint) => {
    const { mouse } = mouseConstraint;
    let element = mouse.element;

    // Matter 1.1 also binds mouseup to touchcancel and can invoke it from
    // the window. Use one handler for all three paths, even after setElement.
    const { mousedown, mousemove, mouseup } = mouse;
    detachMouse(mouse, element);
    const eventForPress = (event) => {
        const id = activeTouchId(mouseConstraint);
        const touches = event.changedTouches;
        if (!touches) return id === null ? event : null;
        if (id === null) return null;
        if (!touches.length) return event.type === "touchmove" ? null : event;
        for (const touch of touches) {
            if ((touch.identifier ?? 0) !== id) continue;
            if (touch === touches[0]) return event;
            // Older engines read only the first changed touch. Give their
            // coordinate handler the right point and retain the source event.
            return {
                changedTouches: [touch],
                cancelable: event.cancelable,
                preventDefault: () => event.preventDefault(),
            };
        }
        return null;
    };
    mouse.mousedown = (event) => {
        if (mouse.button !== 0) mousedown(event);
    };
    mouse.mousemove = (event) => {
        const input = eventForPress(event);
        if (!input) return;
        mousemove(input);
        if (input !== event) mouse.sourceEvents.mousemove = event;
    };
    mouse.mouseup = (event) => {
        const input = eventForPress(event);
        if (!input) return;
        if (event.type === "touchcancel") {
            cancelPress(mouse);
            mouseConstraint._touchId = null;
        } else if (event.changedTouches || event.button === mouse.button) {
            mouseup(input);
            if (input !== event) mouse.sourceEvents.mouseup = event;
        }
    };
    Mouse.setElement(mouse, element);
    let unwatch = watchPress(mouseConstraint, element);
    Object.defineProperty(mouse, "element", {
        configurable: true,
        enumerable: true,
        get: () => element,
        set(next) {
            if (next !== element) {
                unwatch();
                detachMouse(mouse, element);
                element = next;
                unwatch = watchPress(mouseConstraint, element);
            }
        },
    });

    return () => {
        unwatch();
        detachMouse(mouse, element);
        Object.assign(mouse, { mousedown, mousemove, mouseup });
        Object.defineProperty(mouse, "element", {
            configurable: true,
            enumerable: true,
            writable: true,
            value: element,
        });
    };
};

DomMouseConstraint.create = function (engine, options = {}) {
    const {
        mouse: suppliedMouse,
        element,
        constraint: constraintOptions,
        ...restOptions
    } = options;
    let mouse = suppliedMouse ?? engine.mouse;
    const ownsMouse = !mouse;

    if (ownsMouse) {
        const target = element ?? engine.render?.canvas;
        if (target) {
            mouse = Mouse.create(target);
        } else {
            mouse = Mouse.create();
            Common.warn(
                "MouseConstraint.create: options.mouse was undefined, options.element was undefined, may not function as expected",
            );
        }
    }

    const constraint = Constraint.create({
        label: "Mouse Constraint",
        pointA: mouse.position,
        pointB: { x: 0, y: 0 },
        length: 0.01,
        stiffness: 0.1,
        angularStiffness: 1,
        render: {
            strokeStyle: "#90EE90",
            lineWidth: 3,
        },
        ...constraintOptions,
    });

    const defaults = {
        type: "mouseConstraint",
        mouse,
        element: element ?? null,
        body: null,
        grabAtPointer: false,
        constraint,
        collisionFilter: {
            category: 0x0001,
            mask: 0xffffffff,
            group: 0,
        },
    };

    const domMouseConstraint = Common.extend(defaults, restOptions);

    const beforeUpdateHandler = function () {
        // An earlier beforeUpdate listener can destroy a constraint after
        // Matter has captured the callbacks for the current tick.
        if (!domMouseConstraint._engine) {
            return;
        }
        const allBodies = Composite.allBodies(engine.world);
        DomMouseConstraint.update(domMouseConstraint, allBodies);
        if (domMouseConstraint._engine) {
            _triggerEvents(domMouseConstraint);
        }
    };

    domMouseConstraint._engine = engine;
    domMouseConstraint._beforeUpdateHandler = beforeUpdateHandler;
    domMouseConstraint._disposeMouse = ownsMouse
        ? ownMouse(domMouseConstraint)
        : null;

    Events.on(engine, "beforeUpdate", beforeUpdateHandler);

    return domMouseConstraint;
};

DomMouseConstraint.update = function (mouseConstraint, bodies) {
    const { mouse, constraint } = mouseConstraint;

    // A release and the next press may arrive within the same engine tick.
    const pressed = mouse.sourceEvents.mousedown;
    if (mouse.button !== 0 || pressed) {
        mouseConstraint._waitForRelease = false;
    }
    if (mouseConstraint._waitForRelease) return;
    // An owned mouse ignores extra presses while held. A new press therefore
    // ends the previous drag even after a cancellation that emits no mouseup.
    if (
        mouseConstraint.body &&
        pressed &&
        (mouseConstraint._disposeMouse || mouse.sourceEvents.mouseup)
    ) {
        releaseBody(mouseConstraint);
        if (!mouseConstraint._engine) return;
    } else if (mouseConstraint.body && !bodies.includes(mouseConstraint.body)) {
        // A scene can replace a held body without releasing the pointer.
        // Avoid grabbing its replacement or changing a borrowed mouse.
        mouseConstraint._waitForRelease = mouse.button === 0;
        releaseBody(mouseConstraint);
        return;
    }

    if (mouse.button === 0) {
        if (!constraint.bodyB) {
            // A press and a move can both arrive before the first tick.
            const press = pressed
                ? (mouse.mousedownPosition ?? mouse.position)
                : mouse.position;
            for (let i = 0; i < bodies.length; i++) {
                const candidate = bodies[i];
                const parts =
                    candidate.parts.length > 1
                        ? candidate.parts.slice(1)
                        : candidate.parts;
                const dom =
                    candidate.Dom ??
                    parts.find((part) => part.Dom?.render)?.Dom;

                if (
                    !dom?.render ||
                    !Detector.canCollide(
                        candidate.collisionFilter,
                        mouseConstraint.collisionFilter,
                    )
                ) {
                    continue;
                }

                const viewToWorld = dom.render.mapping.viewToWorld;
                const hit = viewToWorld(press);

                if (
                    !Bounds.contains(candidate.bounds, hit) ||
                    !parts.some(
                        (part) =>
                            (candidate.Dom?.element || part.Dom?.element) &&
                            Vertices.contains(part.vertices, hit),
                    )
                ) {
                    continue;
                }

                mouseConstraint._viewToWorld = viewToWorld;
                constraint.pointA = viewToWorld(mouse.position);
                constraint.bodyB = mouseConstraint.body = candidate;
                constraint.pointB = mouseConstraint.grabAtPointer
                    ? {
                          x: hit.x - candidate.position.x,
                          y: hit.y - candidate.position.y,
                      }
                    : { x: 0, y: 0 };
                constraint.angleB = candidate.angle;

                Sleeping.set(candidate, false);

                Events.trigger(mouseConstraint, "startdrag", {
                    mouse,
                    body: candidate,
                });

                break;
            }
        } else {
            Sleeping.set(constraint.bodyB, false);
            const viewToWorld =
                mouseConstraint._viewToWorld ??
                (
                    constraint.bodyB.Dom ??
                    constraint.bodyB.parts.find((part) => part.Dom?.render)?.Dom
                ).render.mapping.viewToWorld;
            constraint.pointA = viewToWorld(mouse.position);
        }
    } else {
        releaseBody(mouseConstraint);
    }
};

DomMouseConstraint.destroy = function (mouseConstraint) {
    const engine = mouseConstraint._engine;
    if (!engine) {
        return;
    }
    mouseConstraint._engine = null;
    Events.off(engine, "beforeUpdate", mouseConstraint._beforeUpdateHandler);
    mouseConstraint._beforeUpdateHandler = null;
    Composite.remove(engine.world, mouseConstraint.constraint, true);

    mouseConstraint._disposeMouse?.();
    mouseConstraint._disposeMouse = null;

    releaseBody(mouseConstraint);
};

export default DomMouseConstraint;
