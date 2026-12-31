import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import test from "node:test";
import { Body, Composite, Engine, Events, Mouse, Vertices } from "matter-js";
import {
    DomBodies,
    DomMouseConstraint,
    RenderDom,
} from "../src/matter-dom-plugin.js";

function scene() {
    const engine = Engine.create();
    return { engine, render: RenderDom.create({ engine }) };
}

function element(width = 60, height = 60) {
    return { offsetWidth: width, offsetHeight: height, style: {} };
}

class MouseTarget extends EventTarget {
    ownerDocument = new EventTarget();
    clientWidth = 600;
    clientHeight = 320;
    getAttribute() {
        return null;
    }
    getBoundingClientRect() {
        return { left: 0, top: 0 };
    }
}

// Matter's mouse handlers read the scroll offset from these globals.
function browserGlobals(t) {
    const saved = ["document", "window"].map((name) => [
        name,
        Object.getOwnPropertyDescriptor(globalThis, name),
    ]);
    t.after(() => {
        for (const [name, descriptor] of saved) {
            if (descriptor) {
                Object.defineProperty(globalThis, name, descriptor);
            } else {
                delete globalThis[name];
            }
        }
    });
    globalThis.document = { documentElement: {} };
    globalThis.window = { pageXOffset: 0, pageYOffset: 0 };
}

function pointer(type, x = 120, y = 120, init = {}) {
    return Object.assign(new Event(type, { cancelable: true }), {
        pageX: x,
        pageY: y,
        button: 0,
        ...init,
    });
}

function touch(type, x = 120, y = 120, identifier = 0) {
    return Object.assign(new Event(type), {
        changedTouches: [{ pageX: x, pageY: y, identifier }],
    });
}

// How often create's own listeners, the ones besides Matter's, are attached:
// one number when they all agree, otherwise the count for each.
function pressListeners(target) {
    const counts = [
        [target.ownerDocument, "mouseup"],
        [target.ownerDocument, "mousemove"],
        [target, "touchcancel"],
        [target, "dragstart"],
    ].map(([owner, type]) => getEventListeners(owner, type).length);
    return new Set(counts).size === 1 ? counts[0] : counts;
}

function block(render, x = 120, y = 120, options = {}) {
    return DomBodies.block(x, y, {
        Dom: { render, element: element() },
        ...options,
    });
}

function mouseConstraint(engine, x = 120, y = 120, options = {}) {
    return DomMouseConstraint.create(engine, {
        mouse: { position: { x, y }, button: 0, sourceEvents: {} },
        ...options,
    });
}

test("block collider uses dimensions after absolute positioning", () => {
    const { render } = scene();
    const el = {
        style: {},
        get offsetWidth() {
            return this.style.position === "absolute" ? 78 : 1280;
        },
        offsetHeight: 60,
    };
    const body = block(render, 120, 120, { Dom: { render, element: el } });

    assert.equal((body.bounds.max.x - body.bounds.min.x) * 6, 78);
    assert.equal(body.Dom.halfWidth, 39);
    Composite.add(render.engine.world, body);
    RenderDom.bodies(render);
    assert.equal(el.style.transform, "translate(81px, 90px) rotate(0rad)");
});

test("factories reject incomplete DOM bindings and unmeasurable elements", () => {
    const { render } = scene();
    for (const create of [
        (options) => DomBodies.block(0, 0, options),
        (options) => DomBodies.circle(0, 0, 5, options),
        (options) => DomBodies.polygon(0, 0, 6, 5, options),
    ]) {
        for (const Dom of [null, {}, { render }, { element: element() }]) {
            assert.throws(
                () => create({ Dom }),
                /Dom\.element and Dom\.render/,
            );
        }
        for (const el of [element(0, 60), element(60, 0)]) {
            assert.throws(
                () => create({ Dom: { render, element: el } }),
                /non-zero width and height/,
            );
        }
    }
    assert.throws(() => DomBodies.block(0, 0), /Dom\.element and Dom\.render/);
    for (const body of [
        DomBodies.circle(12, 18, 5),
        DomBodies.polygon(12, 18, 3, 5),
    ]) {
        assert.equal(body.Dom, undefined);
        assert.deepEqual(body.position, { x: 12, y: 18 });
    }
});

test("rounded blocks stay convex and draggable when the radius exceeds their size", () => {
    for (const [width, height] of [
        [155, 62.2],
        [183, 73.3],
        [210, 77.8],
    ]) {
        for (const radius of [6.5, [6.5, 12, 6.5, 20], undefined]) {
            const { engine, render } = scene();
            const body = block(render, 120, 120, {
                Dom: { render, element: element(width, height) },
                chamfer: { radius },
                angle: Math.PI / 12,
                collisionFilter: { category: 2 },
            });
            const mc = mouseConstraint(engine);

            assert.equal(Vertices.isConvex(body.vertices), true);
            DomMouseConstraint.update(mc, [body]);
            assert.equal(mc.body, body);
            DomMouseConstraint.destroy(mc);
        }
    }
});

test("an asymmetrically rounded block rotates around its collider centroid", () => {
    const { engine, render } = scene();
    const el = element(600, 300);
    const body = block(render, 300, 150, {
        Dom: { render, element: el },
        chamfer: { radius: [0, 0, 25, 0] },
    });
    Composite.add(engine.world, body);

    for (const angle of [0, Math.PI / 3]) {
        Body.setAngle(body, angle);
        RenderDom.bodies(render);
        const [ox, oy] = el.style.transformOrigin.split(" ").map(parseFloat);
        const [, tx, ty, radians] = el.style.transform.match(
            /^translate\(([^,]+)px, ([^)]+)px\) rotate\(([^)]+)rad\)$/,
        );
        // Project the untouched top-left corner through the actual CSS
        // transform and compare with the corresponding physics vertex.
        const cos = Math.cos(Number(radians));
        const sin = Math.sin(Number(radians));
        const x = Number(tx) + ox - ox * cos + oy * sin;
        const y = Number(ty) + oy - ox * sin - oy * cos;
        const corner = render.mapping.worldToView(body.vertices[0]);
        assert.ok(Math.abs(x - corner.x) < 1e-8);
        assert.ok(Math.abs(y - corner.y) < 1e-8);
    }
});

test("circles choose an even side count from the view radius", () => {
    const { render } = scene();
    const options = { Dom: { render, element: element(36, 36) } };
    assert.equal(DomBodies.circle(0, 0, 3, options).vertices.length, 18);
    assert.equal(DomBodies.circle(0, 0, 3, options, 16).vertices.length, 16);
    assert.equal(DomBodies.circle(0, 0, 3).vertices.length, 10);
});

test("oversized scalar and per-corner polygon chamfers remain draggable", () => {
    const { engine, render } = scene();
    for (const create of [
        (options) => DomBodies.polygon(120, 120, 6, 5, options),
        (options) => DomBodies.circle(120, 120, 5, options),
    ]) {
        const dom = { render, element: element() };
        const sides = create({ Dom: dom }).vertices.length;
        const limit = 5 * Math.sin(Math.PI / sides);
        for (const radius of [10, [0, 10, 0, 20]]) {
            const body = create({
                Dom: { render, element: element() },
                chamfer: { radius },
            });
            assert.equal(Vertices.isConvex(body.vertices), true);
            const capped = Array.isArray(radius)
                ? radius.map((value) => Math.min(value, limit))
                : limit;
            const expected = create({ Dom: dom, chamfer: { radius: capped } });
            assert.deepEqual(
                body.vertices.map(({ x, y }) => [x, y]),
                expected.vertices.map(({ x, y }) => [x, y]),
            );
            const mc = mouseConstraint(engine);
            DomMouseConstraint.update(mc, [body]);
            assert.equal(mc.body, body);
            DomMouseConstraint.destroy(mc);
        }
    }
});

test("destroy from an event callback stops pending drag and pointer events", () => {
    for (const event of ["beforeUpdate", "startdrag", "mousemove"]) {
        const { engine, render } = scene();
        Composite.add(engine.world, block(render));
        let mc;
        const destroy = () => DomMouseConstraint.destroy(mc);
        if (event === "beforeUpdate") {
            Events.on(engine, event, destroy);
        }
        mc = mouseConstraint(engine);
        if (event !== "beforeUpdate") {
            Events.on(mc, event, destroy);
        }
        const received = [];
        Events.on(mc, "mousemove mousedown", ({ name }) => received.push(name));
        mc.mouse.sourceEvents.mousemove = new Event("mousemove");
        mc.mouse.sourceEvents.mousedown = new Event("mousedown");
        Events.trigger(engine, "beforeUpdate");
        assert.equal(mc.body, null);
        assert.deepEqual(received, event === "mousemove" ? ["mousemove"] : []);
    }
});

test("polygon fallback preserves DOM rendering and coordinate conversion", () => {
    const { render } = scene();
    const dom = { render, element: element() };
    const body = DomBodies.polygon(120, 180, 2, 5, {
        Dom: dom,
        isStatic: true,
    });
    assert.equal(body.Dom, dom);
    assert.deepEqual(body.position, { x: 20, y: 30 });
    assert.equal(body.isStatic, true);
    assert.equal(body.circleRadius, 5);
    Composite.add(render.engine.world, body);
    RenderDom.bodies(render);
    assert.equal(
        dom.element.style.transform,
        "translate(90px, 150px) rotate(0rad)",
    );
});

test("drag selection honors masks and collision groups", () => {
    const { engine, render } = scene();
    const body = block(render, 120, 120, { collisionFilter: { category: 2 } });
    const mc = mouseConstraint(engine, 120, 120, {
        collisionFilter: { mask: 0 },
    });

    DomMouseConstraint.update(mc, [body]);
    assert.equal(mc.body, null);
    mc.collisionFilter.mask = 2;
    DomMouseConstraint.update(mc, [body]);
    assert.equal(mc.body, body);
    mc.mouse.button = -1;
    DomMouseConstraint.update(mc, [body]);
    mc.mouse.button = 0;
    body.collisionFilter.group = mc.collisionFilter.group = -1;
    DomMouseConstraint.update(mc, [body]);
    assert.equal(mc.body, null);
    body.collisionFilter.group = mc.collisionFilter.group = 1;
    mc.collisionFilter.mask = 0;
    DomMouseConstraint.update(mc, [body]);
    assert.equal(mc.body, body);
});

test("drag selection rejects empty corners of rotated and circular bodies", () => {
    const { engine, render } = scene();
    const bodies = [
        block(render, 120, 120, { angle: Math.PI / 4 }),
        DomBodies.circle(120, 120, 5, { Dom: { render, element: element() } }),
    ];
    for (const body of bodies) {
        const position = {
            x: body.bounds.min.x + 0.05,
            y: body.bounds.min.y + 0.05,
        };
        assert.equal(Vertices.contains(body.vertices, position), false);
        const mc = mouseConstraint(engine, position.x * 6, position.y * 6);
        DomMouseConstraint.update(mc, [body]);
        assert.equal(mc.body, null);
        mc.mouse.position = { x: 120, y: 120 };
        DomMouseConstraint.update(mc, [body]);
        assert.equal(mc.body, body);
    }
});

test("compound DOM parts select their parent and keep dragging", () => {
    const { engine, render } = scene();
    const left = block(render);
    const right = block(render, 300, 120);
    const compound = Body.create({ parts: [left, right] });
    const mc = mouseConstraint(engine, 210, 120);

    DomMouseConstraint.update(mc, [compound]);
    assert.equal(mc.body, null, "the gap between parts is not selectable");
    mc.mouse.position = { x: 120, y: 120 };
    DomMouseConstraint.update(mc, [compound]);
    assert.equal(mc.body, compound);
    assert.equal(mc.constraint.bodyB, compound);
    mc.mouse.position = { x: 360, y: 240 };
    DomMouseConstraint.update(mc, [compound]);
    assert.deepEqual(mc.constraint.pointA, { x: 60, y: 40 });
    mc.mouse.button = -1;
    DomMouseConstraint.update(mc, [compound]);
    assert.equal(mc.body, null);
});

test("compound parts render their individual rotations", () => {
    const { engine, render } = scene();
    const left = block(render, 120, 120, { angle: Math.PI / 4 });
    const right = block(render, 300, 120);
    const compound = Body.create({ parts: [left, right] });
    Composite.add(engine.world, compound);
    RenderDom.bodies(render);
    assert.ok(
        left.Dom.element.style.transform.endsWith(`rotate(${left.angle}rad)`),
    );
    Body.setAngle(compound, Math.PI / 2);
    RenderDom.bodies(render);
    assert.ok(
        left.Dom.element.style.transform.endsWith(`rotate(${left.angle}rad)`),
    );
    assert.ok(
        right.Dom.element.style.transform.endsWith(`rotate(${right.angle}rad)`),
    );
});

test("render thresholds accumulate motion from the last actual DOM write", () => {
    const { engine, render } = scene();
    const body = block(render);
    const writes = [];
    Object.defineProperty(body.Dom.element.style, "transform", {
        set(value) {
            writes.push(value);
        },
    });
    Composite.add(engine.world, body);
    RenderDom.bodies(render);
    RenderDom.bodies(render);
    assert.equal(writes.length, 1);

    for (const axis of ["x", "y"]) {
        const count = writes.length;
        for (const expected of [count, count + 1]) {
            const delta = { x: 0, y: 0 };
            delta[axis] = render.mapping.viewToWorld(0.03);
            Body.translate(body, delta);
            RenderDom.bodies(render);
            assert.equal(writes.length, expected);
        }
    }
    Body.setAngle(body, 0.0006);
    RenderDom.bodies(render);
    assert.equal(writes.length, 3);
    Body.setAngle(body, 0.0012);
    RenderDom.bodies(render);
    assert.equal(writes.length, 4);
});

test("drag events report the parent and destroy removes the engine listener", () => {
    const { engine, render } = scene();
    const body = Body.create({
        parts: [block(render), block(render, 300, 120)],
    });
    Composite.add(engine.world, body);
    const mc = mouseConstraint(engine);
    Composite.add(engine.world, mc);
    const events = [];
    Events.on(mc, "startdrag enddrag", (event) =>
        events.push([event.name, event.body]),
    );
    Events.trigger(engine, "beforeUpdate");
    mc.mouse.button = -1;
    Events.trigger(engine, "beforeUpdate");
    assert.deepEqual(events, [
        ["startdrag", body],
        ["enddrag", body],
    ]);
    DomMouseConstraint.destroy(mc);
    mc.mouse.button = 0;
    Events.trigger(engine, "beforeUpdate");
    assert.equal(mc.body, null);
    assert.equal(events.length, 2);
});

test("removing a held body ends its drag without grabbing its replacement", () => {
    const { engine, render } = scene();
    const mc = mouseConstraint(engine);
    const body = block(render);
    const group = Composite.create();
    const replacement = block(render, 300, 120);
    Composite.add(engine.world, [body, group, mc]);
    const events = [];
    Events.on(mc, "startdrag enddrag", ({ name, body }) =>
        events.push([name, body.id]),
    );
    Engine.update(engine);
    Composite.move(engine.world, body, group);
    Engine.update(engine);
    assert.equal(mc.body, body);

    const pos = { ...body.position };
    Composite.remove(engine.world, group);
    Composite.add(engine.world, replacement);
    mc.mouse.position = { x: 300, y: 120 };
    Engine.update(engine);
    Engine.update(engine);
    assert.equal(mc.body, null);
    assert.equal(mc.constraint.bodyB, null);
    assert.deepEqual(body.position, pos);
    assert.equal(mc.mouse.button, 0);
    assert.deepEqual(events, [
        ["startdrag", body.id],
        ["enddrag", body.id],
    ]);

    mc.mouse.button = -1;
    Engine.update(engine);
    mc.mouse.button = 0;
    Engine.update(engine);
    assert.equal(mc.body, replacement);
    DomMouseConstraint.destroy(mc);
});

test("destroy during a drag releases the body once and removes a nested constraint", () => {
    const { engine, render } = scene();
    const body = block(render);
    const mc = mouseConstraint(engine);
    const group = Composite.create();
    Composite.add(group, mc);
    Composite.add(engine.world, [body, group]);
    const released = [];
    Events.on(mc, "enddrag", (event) => released.push(event.body));
    Events.trigger(engine, "beforeUpdate");
    assert.equal(mc.constraint.bodyB, body);
    assert.ok(Composite.allConstraints(engine.world).includes(mc.constraint));

    DomMouseConstraint.destroy(mc);
    DomMouseConstraint.destroy(mc);
    assert.deepEqual(released, [body]);
    assert.equal(mc.body, null);
    assert.equal(mc.constraint.bodyB, null);
    assert.equal(mc.constraint.pointB, null);
    assert.ok(!Composite.allConstraints(engine.world).includes(mc.constraint));
    const startY = body.position.y;
    Engine.update(engine, 1000 / 60);
    assert.ok(body.position.y > startY);
    assert.equal(mc.body, null, "a held button cannot restart the drag");
});

test("beforeUpdate relays each pending mouse event once with the same mouse", () => {
    const { engine } = scene();
    const mc = mouseConstraint(engine);
    const names = ["mousemove", "mousedown", "mouseup"];
    const received = [];
    Events.on(mc, names.join(" "), (event) => {
        assert.equal(event.mouse, mc.mouse);
        received.push(event.name);
    });
    for (const name of names) {
        mc.mouse.sourceEvents[name] = new Event(name);
    }
    Events.trigger(engine, "beforeUpdate");
    Events.trigger(engine, "beforeUpdate");
    assert.deepEqual(received, names);
    DomMouseConstraint.destroy(mc);
});

test("supplied and engine mice are borrowed rather than disconnected", () => {
    const { engine } = scene();
    engine.mouse = Mouse.create(new MouseTarget());
    const supplied = Mouse.create(new MouseTarget());
    for (const [options, expected] of [
        [{ mouse: supplied }, supplied],
        [{}, engine.mouse],
    ]) {
        const before = getEventListeners(expected.element, "touchcancel");
        const mc = DomMouseConstraint.create(engine, options);
        assert.equal(mc.mouse, expected);
        assert.deepEqual(
            getEventListeners(expected.element, "touchcancel"),
            before,
        );
        for (const name of ["mouseup", "mousemove"]) {
            assert.equal(
                getEventListeners(expected.element.ownerDocument, name).length,
                0,
            );
        }
        assert.equal(
            getEventListeners(expected.element, "dragstart").length,
            0,
        );
        DomMouseConstraint.destroy(mc);
        assert.deepEqual(
            getEventListeners(expected.element, "touchcancel"),
            before,
        );
        const wheel = new Event("wheel", { cancelable: true });
        expected.element.dispatchEvent(wheel);
        assert.equal(wheel.defaultPrevented, true);
        assert.equal(expected.sourceEvents.mousewheel, wheel);
    }
});

test("created mice use the scene, canvas or document fallback and detach only their listeners", (t) => {
    const { engine } = scene();
    const sceneElement = new MouseTarget();
    const canvas = new MouseTarget();
    const body = new MouseTarget();
    const original = Object.getOwnPropertyDescriptor(globalThis, "document");
    t.after(() => {
        if (original) {
            Object.defineProperty(globalThis, "document", original);
        } else {
            delete globalThis.document;
        }
    });
    globalThis.document = { body };

    for (const [options, render, target] of [
        [{ element: sceneElement }, { canvas }, sceneElement],
        [{}, { canvas }, canvas],
        [{}, undefined, body],
    ]) {
        engine.render = render;
        let wheelCount = 0;
        target.addEventListener("wheel", () => wheelCount++);
        const mc = DomMouseConstraint.create(engine, options);
        const { mouse } = mc;
        assert.equal(mouse.element, target);
        const listeners = [
            ["mousemove", mouse.mousemove],
            ["mousedown", mouse.mousedown],
            ["mouseup", mouse.mouseup],
            ["wheel", mouse.mousewheel],
            ["touchmove", mouse.mousemove],
            ["touchstart", mouse.mousedown],
            ["touchend", mouse.mouseup],
        ];
        for (const [name, handler] of listeners) {
            assert.ok(getEventListeners(target, name).includes(handler));
        }
        assert.equal(pressListeners(target), 1);
        DomMouseConstraint.destroy(mc);
        for (const [name, handler] of listeners) {
            assert.ok(!getEventListeners(target, name).includes(handler));
        }
        assert.equal(pressListeners(target), 0);
        const wheel = new Event("wheel", { cancelable: true });
        target.dispatchEvent(wheel);
        assert.equal(wheel.defaultPrevented, false);
        assert.equal(wheelCount, 1);
    }
});

test("run is idempotent and can restart after stop", (t) => {
    const { render } = scene();
    const pending = new Map();
    let id = 0;
    const originalRequest = globalThis.requestAnimationFrame;
    const originalCancel = globalThis.cancelAnimationFrame;
    t.after(() => {
        globalThis.requestAnimationFrame = originalRequest;
        globalThis.cancelAnimationFrame = originalCancel;
    });
    globalThis.requestAnimationFrame = (fn) => {
        pending.set(++id, fn);
        return id;
    };
    globalThis.cancelAnimationFrame = (frame) => {
        assert.ok(pending.delete(frame), "only cancel a pending frame");
    };
    RenderDom.stop(render);

    RenderDom.run(render);
    RenderDom.run(render);
    assert.equal(pending.size, 1);
    const [frame, callback] = pending.entries().next().value;
    pending.delete(frame);
    callback();
    assert.equal(pending.size, 1);
    RenderDom.stop(render);
    RenderDom.stop(render);
    assert.equal(pending.size, 0);
    assert.equal(render.frameRequestId, null);
    RenderDom.run(render);
    assert.equal(pending.size, 1);
    RenderDom.stop(render);
    assert.equal(pending.size, 0);
});

test("destroy detaches an owned mouse after rebinding", () => {
    const first = new MouseTarget();
    const second = new MouseTarget();
    const mc = DomMouseConstraint.create(Engine.create(), { element: first });
    const third = new MouseTarget();
    Mouse.setElement(mc.mouse, second);
    Mouse.setElement(mc.mouse, third);
    assert.equal(getEventListeners(second, "wheel").length, 0);
    assert.equal(getEventListeners(third, "wheel").length, 1);
    assert.equal(pressListeners(first), 0);
    assert.equal(pressListeners(second), 0);
    assert.equal(pressListeners(third), 1);
    DomMouseConstraint.destroy(mc);
    for (const target of [first, second, third]) {
        const wheel = new Event("wheel", { cancelable: true });
        target.dispatchEvent(wheel);
        assert.equal(wheel.defaultPrevented, false);
        assert.equal(getEventListeners(target, "touchstart").length, 0);
        assert.equal(pressListeners(target), 0);
    }
});

test("a drag ends when the release misses the scene or the touch is cancelled", (t) => {
    browserGlobals(t);
    for (const [label, press, end, relaysMouseup] of [
        [
            "mouse released below the scene",
            pointer("mousedown"),
            (target) =>
                target.ownerDocument.dispatchEvent(
                    pointer("mouseup", 300, 450),
                ),
            true,
        ],
        [
            "pointer moves with no button after a lost release",
            pointer("mousedown"),
            (target) =>
                target.ownerDocument.dispatchEvent(
                    pointer("mousemove", 600, 100, { buttons: 0 }),
                ),
            false,
        ],
        [
            "touch cancelled by the browser",
            touch("touchstart"),
            (target) => target.dispatchEvent(touch("touchcancel")),
            false,
        ],
    ]) {
        const { engine, render } = scene();
        const body = block(render);
        Composite.add(engine.world, body);
        const target = new MouseTarget();
        const mc = DomMouseConstraint.create(engine, { element: target });
        const names = [];
        Events.on(mc, "startdrag enddrag mouseup", ({ name }) =>
            names.push(name),
        );

        // Nothing is pressed yet, so a release elsewhere is not ours.
        target.ownerDocument.dispatchEvent(pointer("mouseup", 300, 450));
        assert.equal(mc.mouse.sourceEvents.mouseup, null, label);

        target.dispatchEvent(press);
        Events.trigger(engine, "beforeUpdate");
        assert.equal(mc.body, body, label);
        // A held button, or a browser that reports none, keeps the drag.
        for (const buttons of [1, 3, undefined]) {
            target.ownerDocument.dispatchEvent(
                pointer("mousemove", 200, 200, { buttons }),
            );
            Events.trigger(engine, "beforeUpdate");
            assert.equal(mc.body, body, label);
        }

        end(target);
        Events.trigger(engine, "beforeUpdate");
        assert.equal(mc.mouse.button, -1, label);
        assert.equal(mc.body, null, label);
        assert.equal(mc.constraint.bodyB, null, label);
        assert.deepEqual(
            names,
            ["startdrag", "enddrag", ...(relaysMouseup ? ["mouseup"] : [])],
            label,
        );
        if (relaysMouseup) {
            assert.deepEqual(mc.mouse.mouseupPosition, { x: 300, y: 450 });
        }

        // Moving back over the block without pressing must not pick it up.
        target.dispatchEvent(pointer("mousemove", 120, 120, { buttons: 0 }));
        Events.trigger(engine, "beforeUpdate");
        assert.equal(mc.body, null, label);
        assert.equal(names.length, relaysMouseup ? 3 : 2, label);
        DomMouseConstraint.destroy(mc);
    }
});

function dragScene(t, options = {}) {
    browserGlobals(t);
    const { engine, render } = scene();
    const body = block(render);
    Composite.add(engine.world, body);
    const target = new MouseTarget();
    const mc = DomMouseConstraint.create(engine, {
        element: target,
        ...options,
    });
    t.after(() => DomMouseConstraint.destroy(mc));
    const events = [];
    Events.on(mc, "startdrag enddrag mouseup", ({ name }) => events.push(name));
    const tick = () => Events.trigger(engine, "beforeUpdate");
    return { target, mc, body, tick, events };
}

test("a quick drag picks at the press and follows the mouse outside the scene", (t) => {
    for (const grabAtPointer of [false, true]) {
        const { target, mc, body, tick } = dragScene(t, { grabAtPointer });
        const move = (x, y) =>
            target.ownerDocument.dispatchEvent(
                pointer("mousemove", x, y, { buttons: 1 }),
            );
        target.dispatchEvent(pointer("mousedown", 138, 114));
        move(720, 360);
        tick();
        assert.equal(mc.body, body);
        assert.deepEqual(mc.constraint.pointA, { x: 120, y: 60 });
        assert.deepEqual(
            mc.constraint.pointB,
            grabAtPointer ? { x: 3, y: -1 } : { x: 0, y: 0 },
        );
        move(900, 120);
        tick();
        assert.deepEqual(mc.constraint.pointA, { x: 150, y: 20 });
        target.ownerDocument.dispatchEvent(pointer("mouseup", 900, 120));
        tick();
        move(780, 180);
        tick();
        assert.equal(mc.body, null);
        assert.deepEqual(mc.mouse.position, { x: 900, y: 120 });
    }
});

test("a release and a new press between ticks switch the held body", (t) => {
    const { target, mc, body, tick, events } = dragScene(t);
    const { render } = body.Dom;
    const next = block(render, 300, 120);
    Composite.add(render.engine.world, next);
    target.dispatchEvent(pointer("mousedown"));
    tick();
    target.dispatchEvent(pointer("mouseup"));
    target.dispatchEvent(pointer("mousedown", 300, 120));
    tick();
    assert.equal(mc.body, next);
    assert.deepEqual(events, ["startdrag", "enddrag", "startdrag", "mouseup"]);
});

test("a new touch after cancellation can pick another body before the next tick", (t) => {
    const { target, mc, body, tick, events } = dragScene(t);
    const { render } = body.Dom;
    const next = block(render, 300, 120);
    Composite.add(render.engine.world, next);
    target.dispatchEvent(touch("touchstart", 120, 120, 1));
    tick();
    target.dispatchEvent(touch("touchcancel", 120, 120, 1));
    target.dispatchEvent(touch("touchstart", 300, 120, 2));
    tick();
    assert.equal(mc.body, next);
    assert.deepEqual(events, ["startdrag", "enddrag", "startdrag"]);
});

test("a pointer grab measures the offset from the compound parent", () => {
    const { engine, render } = scene();
    const compound = Body.create({
        parts: [block(render), block(render, 300, 120)],
    });
    Body.rotate(compound, Math.PI / 2);
    const mc = mouseConstraint(engine, 210, 30, { grabAtPointer: true });
    DomMouseConstraint.update(mc, [compound]);
    assert.equal(mc.body, compound);
    assert.deepEqual(mc.constraint.pointB, { x: 0, y: -15 });
    assert.equal(mc.constraint.angleB, compound.angle);
    DomMouseConstraint.destroy(mc);
});

test("a touch drag survives mouse movement and release elsewhere on the page", (t) => {
    const { target, mc, body, tick, events } = dragScene(t);
    target.dispatchEvent(touch("touchstart"));
    tick();
    target.ownerDocument.dispatchEvent(
        pointer("mousemove", 440, 480, { buttons: 0 }),
    );
    tick();
    assert.equal(mc.body, body);
    target.ownerDocument.dispatchEvent(pointer("mouseup", 440, 480));
    tick();
    target.dispatchEvent(touch("touchmove", 300, 120));
    tick();
    assert.deepEqual(mc.constraint.pointA, { x: 50, y: 20 });
    assert.deepEqual(events, ["startdrag"]);
    target.dispatchEvent(touch("touchend", 300, 120));
    tick();
    assert.deepEqual(events, ["startdrag", "enddrag", "mouseup"]);
});

test("releasing the middle button outside keeps a left-button drag active", (t) => {
    const { target, mc, body, tick, events } = dragScene(t);
    target.dispatchEvent(pointer("mousedown"));
    tick();
    target.ownerDocument.dispatchEvent(
        pointer("mouseup", 300, 450, { button: 1, buttons: 1 }),
    );
    tick();
    assert.equal(mc.body, body);
    assert.deepEqual(events, ["startdrag"]);
    target.ownerDocument.dispatchEvent(pointer("mouseup", 300, 450));
    tick();
    assert.deepEqual(events, ["startdrag", "enddrag", "mouseup"]);
});

test("cancelling a native touch leaves the mouse drag alone", (t) => {
    const { target, mc, body, tick, events } = dragScene(t);
    const { mouse } = mc;
    target.removeEventListener("touchstart", mouse.mousedown);
    target.removeEventListener("touchmove", mouse.mousemove);
    target.removeEventListener("touchend", mouse.mouseup);
    target.dispatchEvent(pointer("mousedown"));
    tick();
    target.dispatchEvent(touch("touchstart", 450, 200));
    target.dispatchEvent(touch("touchcancel", 450, 200));
    tick();
    assert.equal(mc.body, body);
    target.ownerDocument.dispatchEvent(
        pointer("mousemove", 440, 480, { buttons: 0 }),
    );
    tick();
    assert.deepEqual(events, ["startdrag", "enddrag"]);
});

test("only cancellation of the dragging touch ends the drag", (t) => {
    const { target, mc, body, tick, events } = dragScene(t);
    target.dispatchEvent(touch("touchstart"));
    target.ownerDocument.dispatchEvent(pointer("mouseup", 440, 480));
    tick();
    assert.equal(mc.body, body);
    target.dispatchEvent(touch("touchcancel", 450, 200, 1));
    tick();
    assert.equal(mc.body, body);
    target.dispatchEvent(touch("touchcancel"));
    tick();
    assert.deepEqual(events, ["startdrag", "enddrag"]);
});

test("combined touch events use the original finger even when listed last", (t) => {
    const { target, mc, tick } = dragScene(t);
    target.dispatchEvent(touch("touchstart", 120, 120, 7));
    tick();
    target.dispatchEvent(touch("touchstart", 360, 300, 8));
    for (const type of ["touchmove", "touchend"]) {
        const event = touch(type, 360, 300, 8);
        event.changedTouches.push({ pageX: 150, pageY: 120, identifier: 7 });
        target.dispatchEvent(event);
        assert.equal(
            mc.mouse.sourceEvents[
                type === "touchmove" ? "mousemove" : "mouseup"
            ],
            event,
        );
        tick();
        assert.deepEqual(mc.mouse.position, { x: 150, y: 120 });
    }
    assert.equal(mc.mouse.button, -1);
});

test("a remaining finger cannot take over a finished drag", (t) => {
    const { target, mc, tick, events } = dragScene(t);
    target.dispatchEvent(touch("touchstart", 120, 120, 7));
    tick();
    target.dispatchEvent(touch("touchstart", 120, 120, 8));
    target.dispatchEvent(touch("touchend", 120, 120, 7));
    tick();
    target.dispatchEvent(touch("touchmove", 120, 120, 8));
    tick();
    target.dispatchEvent(touch("touchend", 120, 120, 8));
    tick();
    assert.equal(mc.mouse.button, -1);
    assert.deepEqual(events, ["startdrag", "enddrag", "mouseup"]);
});

test("rebinding during a touch lets the new scene recover a missed mouse release", (t) => {
    const { target, mc, body, tick, events } = dragScene(t);
    target.dispatchEvent(touch("touchstart"));
    tick();
    const next = new MouseTarget();
    Mouse.setElement(mc.mouse, next);
    tick();
    assert.equal(mc.body, null);
    next.dispatchEvent(pointer("mousedown"));
    tick();
    target.dispatchEvent(touch("touchcancel"));
    tick();
    assert.equal(mc.body, body);
    next.ownerDocument.dispatchEvent(pointer("mouseup", 300, 450));
    tick();
    assert.deepEqual(events, [
        "startdrag",
        "enddrag",
        "startdrag",
        "enddrag",
        "mouseup",
    ]);
});

test("the browser's own drag is cancelled only for elements the constraint can drag", () => {
    const { engine, render } = scene();
    const node = (...children) => ({
        ...element(),
        contains(other) {
            return other === this || children.includes(other);
        },
    });
    const label = {};
    const image = node();
    const link = node(label);
    const part = node();
    const filtered = node();
    const loose = node();
    Composite.add(engine.world, [
        block(render, 120, 120, { Dom: { render, element: image } }),
        block(render, 300, 120, { Dom: { render, element: link } }),
        Body.create({
            parts: [
                block(render, 120, 300, { Dom: { render, element: part } }),
                block(render, 300, 300),
            ],
        }),
        block(render, 480, 120, {
            Dom: { render, element: filtered },
            collisionFilter: { category: 2 },
        }),
    ]);
    const target = new MouseTarget();
    const mc = DomMouseConstraint.create(engine, {
        element: target,
        collisionFilter: { mask: 1 },
    });
    const dragstart = (from) => {
        const event = new Event("dragstart", { cancelable: true });
        Object.defineProperty(event, "target", { value: from });
        target.dispatchEvent(event);
        return event.defaultPrevented;
    };

    assert.equal(dragstart(image), true);
    assert.equal(dragstart(label), true, "a child of a body element");
    assert.equal(dragstart(part), true, "a compound part");
    assert.equal(dragstart(filtered), false, "a body the mask excludes");
    assert.equal(dragstart(loose), false, "an element without a body");
    DomMouseConstraint.destroy(mc);
    assert.equal(dragstart(image), false);
});

test("destroy during a press removes window listeners and leaves page handlers intact", (t) => {
    const { target, mc, tick, events } = dragScene(t);
    const win = new EventTarget();
    target.ownerDocument.defaultView = win;
    const outside = () => {};
    win.addEventListener("mouseup", outside);
    target.dispatchEvent(pointer("mousedown"));
    tick();
    DomMouseConstraint.destroy(mc);
    assert.deepEqual(events, ["startdrag", "enddrag"]);
    assert.deepEqual(getEventListeners(win, "mouseup"), [outside]);
    assert.equal(getEventListeners(win, "blur").length, 0);
    assert.equal(getEventListeners(target, "touchcancel").length, 0);
});

test("a rebound mouse ends only the active touch and never reports cancellation as mouseup", (t) => {
    const { mc, tick, body, events } = dragScene(t);
    const next = new MouseTarget();
    const win = new EventTarget();
    next.ownerDocument.defaultView = win;
    Mouse.setElement(mc.mouse, next);
    next.dispatchEvent(touch("touchstart", 120, 120, 7));
    tick();
    win.dispatchEvent(pointer("mouseup"));
    next.dispatchEvent(touch("touchstart", 360, 200, 3));
    next.dispatchEvent(touch("touchmove", 360, 210, 3));
    next.dispatchEvent(touch("touchcancel", 360, 210, 3));
    tick();
    assert.equal(mc.body, body);
    assert.deepEqual(mc.constraint.pointA, { x: 20, y: 20 });
    next.dispatchEvent(touch("touchcancel", 120, 120, 7));
    tick();
    assert.deepEqual(events, ["startdrag", "enddrag"]);
    assert.equal(getEventListeners(win, "blur").length, 0);
    assert.equal(getEventListeners(win, "mouseup").length, 0);
});
