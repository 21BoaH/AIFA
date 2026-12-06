/* Exercise guides: an animated figure performs each lift while the muscles doing the work light up.
 *
 * This file is the engine: geometry, the side-view and front-view figures, equipment, the tracker rules
 * and the page. The exercises themselves (poses, phases, muscles, how-to text) are in guides-data.js,
 * which registers them with GuideKit.define().
 *
 * The figure is drawn in SVG and posed by forward kinematics: each exercise turns a movement position m
 * into joint positions, and the animation eases m along a timeline of phases (lowering, pausing,
 * lifting). Muscles are shapes attached to the body segments; how brightly each one glows follows the
 * phase: hardest while lifting (concentric), less while lowering (eccentric), least at rest. No
 * dependencies, so it also works offline inside the Android and iOS apps.
 */
(function () {
    'use strict';

    var SVGNS = 'http://www.w3.org/2000/svg';
    var GROUND = 322;
    // Segment lengths in SVG units (about 1.4 per cm for a 175 cm person)
    var L = { shank: 62, thigh: 64, torso: 74, neck: 17, head: 14, upper: 44, fore: 40, foot: 25, heel: 8, shoulderW: 54, hipW: 26 };

    var COLORS = {
        body: '#2C333E', bodyFar: '#20262F', muscle: '#374050', line: '#48515F',
        primary: '#D7FF3A', secondary: '#5CD3F5', metal: '#8A93A1', prop: '#20252D', propEdge: '#3A4250'
    };

    /* ------------------------------------------------------------------ geometry */
    // Direction angles in degrees: 0 points up, 90 forward (+x), 180 down, 270 back
    function polar(p, len, deg) {
        var r = deg * Math.PI / 180;
        return [p[0] + len * Math.sin(r), p[1] - len * Math.cos(r)];
    }
    function lerp(a, b, t) { return a + (b - a) * t; }
    function lerpP(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]; }
    function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
    function smooth(t) { return t * t * (3 - 2 * t); }
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function unit(a, b) {
        var dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
        return [dx / d, dy / d, d];
    }
    function dirOf(a, b) { return Math.atan2(b[0] - a[0], a[1] - b[1]) * 180 / Math.PI; }
    // Knee or elbow for a root and an end point: two bones of lengths l1 and l2, bending to the side given
    // by sign (+1 bends clockwise from the root-to-end line, on screen)
    function ik(root, end, l1, l2, sign) {
        var u = unit(root, end);
        var d = clamp(u[2], Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.01);
        var a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
        var h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
        return [root[0] + u[0] * a - u[1] * h * sign, root[1] + u[1] * a + u[0] * h * sign];
    }
    // An elbow that swings out to the side looks shorter from the side: pull it towards the root-end line
    function foreshorten(elbow, root, end, k) {
        var u = unit(root, end);
        var t = (elbow[0] - root[0]) * u[0] + (elbow[1] - root[1]) * u[1];
        var foot = [root[0] + u[0] * t, root[1] + u[1] * t];
        return [foot[0] + (elbow[0] - foot[0]) * k, foot[1] + (elbow[1] - foot[1]) * k];
    }
    // Angle at b between a and c, in degrees
    function jointAngle(a, b, c) {
        var u = unit(b, a), v = unit(b, c);
        return Math.acos(clamp(u[0] * v[0] + u[1] * v[1], -1, 1)) * 180 / Math.PI;
    }
    // Blend two poses joint by joint (for multi-stage movements such as the burpee)
    function blendPoses(a, b, t) {
        var out = {};
        Object.keys(a).forEach(function (k) {
            var va = a[k], vb = b[k];
            if (vb === undefined) out[k] = va;
            else if (typeof va === 'number') out[k] = lerp(va, vb, t);
            else if (Array.isArray(va)) out[k] = lerpP(va, vb, t);
            else if (va && typeof va === 'object') out[k] = blendPoses(va, vb, t);
            else out[k] = t < 0.5 ? va : vb;
        });
        return out;
    }
    function fmt(n) { return Math.round(n * 10) / 10; }
    // Smooth closed path through points (Catmull-Rom as cubic Béziers)
    function smoothPath(pts) {
        var n = pts.length, d = 'M' + fmt(pts[0][0]) + ' ' + fmt(pts[0][1]);
        for (var i = 0; i < n; i++) {
            var p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
            d += 'C' + fmt(p1[0] + (p2[0] - p0[0]) / 6) + ' ' + fmt(p1[1] + (p2[1] - p0[1]) / 6) + ' ' +
                fmt(p2[0] - (p3[0] - p1[0]) / 6) + ' ' + fmt(p2[1] - (p3[1] - p1[1]) / 6) + ' ' +
                fmt(p2[0]) + ' ' + fmt(p2[1]);
        }
        return d + 'Z';
    }

    /* ------------------------------------------------------------------ body segments */
    // A segment runs from joint a to joint b. Its "front" normal points to the anterior side of the body:
    // the torso points from hip to shoulder (front is clockwise of it on screen); limbs point away from
    // the body (front is anticlockwise), so the chest, abs, biceps, quads and shins all face the same way.
    function segment(a, b, ra, rb, torso) {
        var u = unit(a, b);
        var n = torso ? [-u[1], u[0]] : [u[1], -u[0]];
        return { a: a, b: b, u: [u[0], u[1]], n: n, len: u[2], ra: ra, rb: rb, torso: !!torso };
    }
    function at(seg, t, off) {
        return [seg.a[0] + seg.u[0] * seg.len * t + seg.n[0] * off, seg.a[1] + seg.u[1] * seg.len * t + seg.n[1] * off];
    }
    // Side view: torso depth in front of and behind the hip-shoulder line, from hips (t = 0) to shoulders (t = 1)
    var TORSO_T = [-0.07, 0.0, 0.16, 0.34, 0.52, 0.7, 0.85, 0.96, 1.05];
    var TORSO_F = [9, 13, 13, 12.5, 14, 16.5, 17, 13, 7];
    var TORSO_B = [11, 18, 15, 12, 13, 15, 16, 14, 7];
    function profile(arr, t) {
        if (t <= TORSO_T[0]) return arr[0];
        for (var i = 1; i < TORSO_T.length; i++) {
            if (t <= TORSO_T[i]) return lerp(arr[i - 1], arr[i], (t - TORSO_T[i - 1]) / (TORSO_T[i] - TORSO_T[i - 1]));
        }
        return arr[arr.length - 1];
    }
    function radiusAt(seg, t, side) {
        if (seg.torso) return side >= 0 ? profile(TORSO_F, t) : profile(TORSO_B, t);
        return lerp(seg.ra, seg.rb, clamp(t, 0, 1));
    }
    function torsoPath(seg) {
        var front = [], back = [];
        for (var i = 0; i < TORSO_T.length; i++) {
            front.push(at(seg, TORSO_T[i], TORSO_F[i]));
            back.unshift(at(seg, TORSO_T[i], -TORSO_B[i]));
        }
        return smoothPath(front.concat(back));
    }
    function limbPath(seg) {
        var m = (seg.ra + seg.rb) / 2;
        return smoothPath([
            at(seg, 0, seg.ra), at(seg, 0.5, m * 1.04), at(seg, 1, seg.rb),
            [seg.b[0] + seg.u[0] * seg.rb * 0.9, seg.b[1] + seg.u[1] * seg.rb * 0.9],
            at(seg, 1, -seg.rb), at(seg, 0.5, -m * 1.04), at(seg, 0, -seg.ra),
            [seg.a[0] - seg.u[0] * seg.ra * 0.9, seg.a[1] - seg.u[1] * seg.ra * 0.9]
        ]);
    }
    // A muscle: a spindle along part of a segment, pushed towards the front (side > 0) or back (side < 0)
    function musclePath(seg, def) {
        var pts = [], lower = [], N = 10;
        for (var i = 0; i <= N; i++) {
            var s = i / N;
            var t = lerp(def.t[0], def.t[1], s);
            var peak = def.peak || 0.5;
            var sp = s < peak ? 0.5 * s / peak : 0.5 + 0.5 * (s - peak) / (1 - peak);
            var w = def.w * Math.pow(Math.sin(Math.PI * sp), 0.75) / 2;
            var off = def.side * radiusAt(seg, t, def.side) * (seg.torso ? 0.6 : 0.5);
            pts.push(at(seg, t, off + w));
            lower.unshift(at(seg, t, off - w));
        }
        return smoothPath(pts.concat(lower.slice(1, -1)));
    }

    // Where each muscle sits on the side-view figure
    var SIDE_SHAPES = {
        glutes:     { seg: 'torso', t: [-0.16, 0.2],  side: -1,  w: 17, peak: 0.42 },
        lowerBack:  { seg: 'torso', t: [0.06, 0.5],   side: -1,  w: 9 },
        lats:       { seg: 'torso', t: [0.36, 0.9],   side: -1,  w: 16, peak: 0.66 },
        upperBack:  { seg: 'torso', t: [0.74, 1.02],  side: -1,  w: 11 },
        abs:        { seg: 'torso', t: [0.1, 0.62],   side: 1,   w: 11 },
        obliques:   { seg: 'torso', t: [0.14, 0.58],  side: 0.12, w: 12 },
        chest:      { seg: 'torso', t: [0.6, 0.97],   side: 1,   w: 15, peak: 0.6 },
        traps:      { seg: 'neck',  t: [-0.6, 0.8],   side: -1,  w: 11, peak: 0.4 },
        hipFlexors: { seg: 'thigh', t: [-0.08, 0.28], side: 1,   w: 10 },
        quads:      { seg: 'thigh', t: [0.12, 0.92],  side: 1,   w: 15, peak: 0.42 },
        hamstrings: { seg: 'thigh', t: [0.12, 0.9],   side: -1,  w: 13 },
        adductors:  { seg: 'thigh', t: [0.04, 0.5],   side: 0.2, w: 9 },
        calves:     { seg: 'shank', t: [0.06, 0.6],   side: -1,  w: 12, peak: 0.35 },
        delts:      { seg: 'upper', t: [-0.18, 0.38], side: 0,   w: 21, peak: 0.36 },
        biceps:     { seg: 'upper', t: [0.24, 0.86],  side: 1,   w: 10 },
        triceps:    { seg: 'upper', t: [0.16, 0.88],  side: -1,  w: 10 },
        forearms:   { seg: 'fore',  t: [0.04, 0.62],  side: 0.15, w: 10, peak: 0.3 }
    };
    // Drawing order: what is further from the viewer first
    var LEG_MUSCLES = ['adductors', 'hipFlexors', 'quads', 'hamstrings', 'calves'];
    var TORSO_MUSCLES = ['glutes', 'lowerBack', 'lats', 'abs', 'obliques', 'chest', 'upperBack'];
    var ARM_MUSCLES = ['triceps', 'biceps', 'forearms', 'delts'];

    var MUSCLE_NAMES = {
        quads: 'Quadriceps', glutes: 'Glutes', hamstrings: 'Hamstrings', lowerBack: 'Lower back', abs: 'Abs',
        obliques: 'Obliques', calves: 'Calves', chest: 'Chest', triceps: 'Triceps', delts: 'Shoulders',
        biceps: 'Biceps', lats: 'Lats', upperBack: 'Upper back', traps: 'Traps', forearms: 'Forearms',
        hipFlexors: 'Hip flexors', adductors: 'Inner thighs'
    };

    function el(name, attrs, parent) {
        var node = document.createElementNS(SVGNS, name);
        for (var k in attrs) node.setAttribute(k, attrs[k]);
        if (parent) parent.appendChild(node);
        return node;
    }

    /* ------------------------------------------------------------------ equipment */
    // Props draw into the layer behind or in front of the figure, and record their extent so the camera can
    // frame the whole scene
    function Props(back, front) {
        this.back = back;
        this.front = front;
        this.points = [];
    }
    Props.prototype.extent = function (x0, y0, x1, y1) { this.points.push([x0, y0], [x1, y1]); };
    Props.prototype.add = function (layer, name, attrs) {
        var g = layer === 'front' ? this.front : this.back;
        if (g) el(name, attrs, g);
    };
    Props.prototype.rect = function (x, y, w, h, opts) {
        opts = opts || {};
        this.extent(x, y, x + w, y + h);
        this.add(opts.front ? 'front' : 'back', 'rect', { x: fmt(x), y: fmt(y), width: fmt(w), height: fmt(h), rx: opts.rx === undefined ? 3 : opts.rx,
            fill: opts.fill || COLORS.prop, stroke: opts.stroke || COLORS.propEdge, 'stroke-width': 1.2 });
    };
    Props.prototype.line = function (a, b, width, opts) {
        opts = opts || {};
        this.extent(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1]));
        this.add(opts.front ? 'front' : 'back', 'line', { x1: fmt(a[0]), y1: fmt(a[1]), x2: fmt(b[0]), y2: fmt(b[1]),
            stroke: opts.color || COLORS.propEdge, 'stroke-width': width, 'stroke-linecap': 'round' });
    };
    // Plates are drawn behind the figure so they never hide a working muscle; the bar end stays in front
    Props.prototype.plate = function (c, r) {
        this.extent(c[0] - r, c[1] - r, c[0] + r, c[1] + r);
        this.add('back', 'circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: r, fill: '#1A1F27', stroke: COLORS.metal, 'stroke-width': 2.2 });
        this.add('back', 'circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: fmt(r * 0.62), fill: 'none', stroke: COLORS.metal, 'stroke-opacity': 0.35, 'stroke-width': 1 });
        this.add('front', 'circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: 4.5, fill: COLORS.metal });
    };
    // Seen end-on. In the near hand it is drawn in front of the body; in the far hand, behind it.
    Props.prototype.dumbbell = function (c, near) {
        this.extent(c[0] - 10, c[1] - 10, c[0] + 10, c[1] + 10);
        this.add(near ? 'front' : 'back', 'circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: 10, fill: '#1A1F27', stroke: COLORS.metal, 'stroke-width': 2 });
        this.add(near ? 'front' : 'back', 'circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: 3, fill: COLORS.metal });
    };
    // Front view: a dumbbell is a short handle with a head at each end
    Props.prototype.dumbbellFront = function (c, deg) {
        var a = polar(c, 11, deg + 90), b = polar(c, 11, deg - 90);
        this.extent(c[0] - 16, c[1] - 16, c[0] + 16, c[1] + 16);
        this.add('front', 'line', { x1: fmt(a[0]), y1: fmt(a[1]), x2: fmt(b[0]), y2: fmt(b[1]), stroke: COLORS.metal, 'stroke-width': 3 });
        [a, b].forEach(function (p) {
            this.add('front', 'circle', { cx: fmt(p[0]), cy: fmt(p[1]), r: 5, fill: '#1A1F27', stroke: COLORS.metal, 'stroke-width': 2 });
        }, this);
    };
    Props.prototype.kettlebell = function (c, deg) {
        var body = polar(c, 13, deg);
        this.extent(body[0] - 12, body[1] - 12, body[0] + 12, body[1] + 12);
        this.add('back', 'circle', { cx: fmt(body[0]), cy: fmt(body[1]), r: 11, fill: '#1A1F27', stroke: COLORS.metal, 'stroke-width': 2.2 });
        this.add('front', 'circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: 3.5, fill: COLORS.metal });
    };
    Props.prototype.circle = function (c, r, opts) {
        opts = opts || {};
        this.extent(c[0] - r, c[1] - r, c[0] + r, c[1] + r);
        this.add(opts.front ? 'front' : 'back', 'circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: r, fill: opts.fill || COLORS.metal });
    };
    Props.prototype.ball = function (c, r) {
        this.extent(c[0] - r, c[1] - r, c[0] + r, c[1] + r);
        this.add('front', 'circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: r, fill: '#1A1F27', stroke: COLORS.metal, 'stroke-width': 2 });
    };
    Props.prototype.bench = function (x0, x1, top) {
        this.rect(x0, top, x1 - x0, 11, { rx: 4 });
        this.rect(x0 + 16, top + 11, 8, GROUND - top - 11, { rx: 1 });
        this.rect(x1 - 24, top + 11, 8, GROUND - top - 11, { rx: 1 });
    };
    Props.prototype.mat = function (x0, x1) { this.rect(x0, GROUND - 5, x1 - x0, 6, { rx: 3 }); };

    /* ------------------------------------------------------------------ front view */
    // Front view: the figure faces the viewer. "L" joints are on the right of the screen.
    function frontTorso(j) {
        var len = Math.hypot(j.neck[0] - j.pelvis[0], j.neck[1] - j.pelvis[1]);
        var u = unit(j.pelvis, j.neck), r = [-u[1], u[0]], sx = j.torsoScale || 1;
        var p = function (x, t) { return [j.pelvis[0] + u[0] * len * t + r[0] * x * sx, j.pelvis[1] + u[1] * len * t + r[1] * x * sx]; };
        // Offsets from a shoulder joint: x outwards (s = 1 for the screen-right side), y up the torso
        p.near = function (shoulder, s, x, y) { return [shoulder[0] + r[0] * x * s + u[0] * y, shoulder[1] + r[1] * x * s + u[1] * y]; };
        return p;
    }
    function frontTorsoPath(j) {
        var p = frontTorso(j), sL = j.shoulderL, sR = j.shoulderR;
        return smoothPath([
            p(7, 1.04), p.near(sL, 1, 2, 6), p.near(sL, 1, 4, -4), p(24, 0.74), p(19, 0.5), p(19, 0.3), p(21, 0.1), p(17, -0.06),
            p(0, -0.12), p(-17, -0.06), p(-21, 0.1), p(-19, 0.3), p(-19, 0.5), p(-24, 0.74), p.near(sR, -1, 4, -4), p.near(sR, -1, 2, 6), p(-7, 1.04)
        ]);
    }
    // Muscle shapes on the front torso, in torso coordinates (x across, t from pelvis to neck)
    function frontTorsoMuscle(j, id, s) {
        var p = frontTorso(j);
        switch (id) {
            case 'chest': return smoothPath([p(2 * s, 0.9), p(13 * s, 0.93), p(22 * s, 0.86), p(21 * s, 0.73), p(11 * s, 0.68), p(2 * s, 0.72)]);
            case 'abs': return smoothPath([p(-6, 0.64), p(6, 0.64), p(7, 0.4), p(6, 0.12), p(0, 0.05), p(-6, 0.12), p(-7, 0.4)]);
            case 'obliques': return smoothPath([p(11 * s, 0.6), p(17 * s, 0.56), p(18 * s, 0.32), p(15 * s, 0.14), p(11 * s, 0.24), p(10 * s, 0.44)]);
            case 'traps':
                var sh = s > 0 ? j.shoulderL : j.shoulderR;
                return smoothPath([p(5 * s, 1.07), p.near(sh, s, -9, 7), p.near(sh, s, -2, 4), p.near(sh, s, -7, 0), p(6 * s, 0.97)]);
            case 'glutes': return smoothPath([p(14 * s, 0.2), p(21 * s, 0.12), p(20 * s, -0.02), p(15 * s, -0.04), p(13 * s, 0.08)]);
            case 'lats': return smoothPath([p(20 * s, 0.8), p(24 * s, 0.74), p(21 * s, 0.56), p(18 * s, 0.6)]);
            default: return null;
        }
    }
    var FRONT_LIMB_SHAPES = {
        delts: { seg: 'upper', t: [-0.2, 0.38], side: 0, w: 20, peak: 0.36 },
        biceps: { seg: 'upper', t: [0.24, 0.86], side: 0, w: 9 },
        forearms: { seg: 'fore', t: [0.04, 0.6], side: 0, w: 9, peak: 0.3 },
        quads: { seg: 'thigh', t: [0.1, 0.9], side: 0, w: 16, peak: 0.42 },
        adductors: { seg: 'thigh', t: [0.02, 0.55], side: 'inner', w: 8 },
        hipFlexors: { seg: 'thigh', t: [-0.06, 0.26], side: 'inner', w: 9 },
        calves: { seg: 'shank', t: [0.06, 0.55], side: 'inner', w: 9, peak: 0.35 }
    };

    /* ------------------------------------------------------------------ registry */
    var EXERCISES = {};
    var GROUPS = [];
    function define(key, def) { EXERCISES[key] = def; }
    function groups(list) { GROUPS = list; }

    /* ------------------------------------------------------------------ timeline */
    function totalDuration(ex) {
        return ex.timeline.reduce(function (s, p) { return s + p.dur; }, 0);
    }
    // Phase, progress within it and movement position at time t (seconds, looping)
    function sample(ex, t) {
        var total = totalDuration(ex);
        t = ((t % total) + total) % total;
        var loopTime = t;
        var from = ex.timeline[ex.timeline.length - 1].to;
        for (var i = 0; i < ex.timeline.length; i++) {
            var p = ex.timeline[i];
            if (p.from !== undefined) from = p.from;
            if (t <= p.dur || i === ex.timeline.length - 1) {
                var k = clamp(t / p.dur, 0, 1);
                return { index: i, phase: p, k: k, m: lerp(from, p.to, ease(k)), t: loopTime, total: total };
            }
            t -= p.dur;
            from = p.to;
        }
    }
    function effort(phase) {
        if (phase.kind === 'concentric') return 1;
        if (phase.kind === 'eccentric') return 0.62;
        return phase.effort;
    }

    /* ------------------------------------------------------------------ tracker rules */
    // Each exercise says what the live tracker measures: read(j) gives the value shown, and the rules decide
    // when a rep is armed (start position reached) and counted, as the tracker does, or when a hold times.
    function measuredPoints(measure, j) {
        if (measure.points) return measure.points(j);
        return measure.joints ? measure.joints.map(function (k) { return j[k]; }) : null;
    }
    function rules(measure) {
        return {
            read: measure.read || function (j) { var p = measuredPoints(measure, j); return jointAngle(p[0], p[1], p[2]); },
            text: measure.text || function (v) { return Math.round(v) + '°'; },
            frac: measure.frac || function (v) { return clamp(v / 180, 0, 1); }
        };
    }

    /* ------------------------------------------------------------------ rendering */
    // Frame the camera on the whole movement and its equipment, keeping the floor along the bottom
    function frameFor(ex, aspect) {
        var xs = [], ys = [];
        function add(p) { if (p && isFinite(p[0]) && isFinite(p[1])) { xs.push(p[0]); ys.push(p[1]); } }
        var tos = ex.timeline.map(function (p) { return p.to; });
        var lo = Math.min.apply(null, tos), hi = Math.max.apply(null, tos);
        for (var i = 0; i <= 20; i++) {
            var j = ex.pose(lerp(lo, hi, i / 20));
            Object.keys(j).forEach(function (k) { if (Array.isArray(j[k]) && j[k].length === 2 && typeof j[k][0] === 'number') add(j[k]); });
            ['far', 'farArm'].forEach(function (k) { if (j[k]) Object.keys(j[k]).forEach(function (n) { add(j[k][n]); }); });
            if (j.head) add([j.head[0], j.head[1] - L.head]);
            if (ex.props) {
                var props = new Props(null, null);
                ex.props(j, props);
                props.points.forEach(add);
            }
        }
        var pad = 24;
        var x0 = Math.min.apply(null, xs) - pad, x1 = Math.max.apply(null, xs) + pad;
        var y0 = Math.min.apply(null, ys) - pad, y1 = GROUND + 16;
        y0 = Math.min(y0, y1 - 230);     // short scenes (seated) aren't blown up bigger than the rest
        var w = x1 - x0, h = y1 - y0;
        if (w / h < aspect) { var nw = h * aspect; x0 -= (nw - w) / 2; w = nw; }
        else { var nh = w / aspect; y0 -= nh - h; h = nh; }
        return [x0, y0, w, h].map(function (v) { return Math.round(v); });
    }

    function Model(svg) {
        this.svg = svg;
        svg.setAttribute('viewBox', '0 0 480 340');
        var defs = el('defs', {}, svg);
        var glow = el('filter', { id: 'gm-glow', x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
        el('feGaussianBlur', { stdDeviation: '4.5' }, glow);
        var floor = el('linearGradient', { id: 'gm-floor', x1: '0', y1: '0', x2: '0', y2: '1' }, defs);
        el('stop', { offset: '0', 'stop-color': '#161A20' }, floor);
        el('stop', { offset: '1', 'stop-color': '#0B0D10' }, floor);
        el('rect', { x: -800, y: GROUND, width: 2200, height: 300, fill: 'url(#gm-floor)' }, svg);
        el('line', { x1: -800, y1: GROUND, x2: 1400, y2: GROUND, stroke: COLORS.line, 'stroke-width': 1.5 }, svg);
        this.back = el('g', {}, svg);
        this.shadow = el('ellipse', { fill: '#000', opacity: 0.35, rx: 0, ry: 0 }, svg);
        this.body = el('g', {}, svg);
        this.glow = el('g', { filter: 'url(#gm-glow)', 'pointer-events': 'none' }, svg);
        this.front = el('g', {}, svg);
        this.skeleton = el('g', { 'pointer-events': 'none' }, svg);
        this.highlight = null;
    }

    Model.prototype.clear = function () {
        [this.back, this.body, this.glow, this.front, this.skeleton].forEach(function (g) {
            while (g.firstChild) g.removeChild(g.firstChild);
        });
    };

    // One muscle shape, tinted by its role and activation (fade dims far-side limbs)
    Model.prototype.muscle = function (d, id, acts, roles, fade) {
        var role = roles[id], f = fade === undefined ? 1 : fade, a = (acts[id] || 0) * f;
        var dim = this.highlight && this.highlight !== id;
        var base = el('path', { d: d, fill: f < 1 ? COLORS.bodyFar : COLORS.muscle, stroke: COLORS.line, 'stroke-width': 0.6, 'data-muscle': id }, this.body);
        if (role) {
            var color = role === 'primary' ? COLORS.primary : COLORS.secondary;
            var level = dim ? a * 0.25 : a;
            el('path', { d: d, fill: color, 'fill-opacity': fmt(0.12 * f + 0.88 * level), 'pointer-events': 'none' }, this.body);
            if (level > 0.3) el('path', { d: d, fill: color, opacity: fmt((level - 0.3) * 0.9) }, this.glow);
            base.style.cursor = 'pointer';
        }
        if (this.highlight === id) el('path', { d: d, fill: 'none', stroke: '#F3F5F7', 'stroke-width': 1.6, 'pointer-events': 'none' }, this.body);
    };

    Model.prototype.draw = function (ex, j, acts, roles, showSkeleton) {
        this.clear();
        if (ex.props) ex.props(j, new Props(this.back, this.front));
        if (j.view === 'front') this.drawFront(j, acts, roles);
        else this.drawSide(j, acts, roles);
        if (j.shadow) {
            this.shadow.setAttribute('cx', fmt(j.shadow[0])); this.shadow.setAttribute('cy', GROUND + 2);
            this.shadow.setAttribute('rx', j.shadow[1]); this.shadow.setAttribute('ry', 4);
        } else {
            this.shadow.setAttribute('rx', 0);
        }
        if (showSkeleton) drawSkeleton(this.skeleton, j, ex.measure);
    };

    Model.prototype.drawSide = function (j, acts, roles) {
        var self = this, body = this.body;
        function part(d, fill) { el('path', { d: d, fill: fill || COLORS.body }, body); }
        function foot(heel, ankle, toe, fill) {
            // Along the sole from heel to toe, with the instep on the ankle's side
            var d = unit(heel, toe), up = [d[1], -d[0]];
            if ((ankle[0] - heel[0]) * up[0] + (ankle[1] - heel[1]) * up[1] < 0) up = [-up[0], -up[1]];
            function p(base, along, out) { return [base[0] + d[0] * along + up[0] * out, base[1] + d[1] * along + up[1] * out]; }
            part(smoothPath([p(heel, 0, 6), p(ankle, 3, 4), p(toe, -4, 5), toe, p(heel, 0, -1)]), fill);
        }
        function legMuscles(segs, fade) {
            LEG_MUSCLES.forEach(function (id) {
                if (id === 'adductors' && !roles.adductors) return;
                var s = SIDE_SHAPES[id];
                self.muscle(musclePath(segs[s.seg], s), id, acts, roles, fade);
            });
        }
        function armMuscles(segs, fade) {
            ARM_MUSCLES.forEach(function (id) { var s = SIDE_SHAPES[id]; self.muscle(musclePath(segs[s.seg], s), id, acts, roles, fade); });
        }

        // Far-side limbs first (darker, behind the body), when they don't line up with the near ones
        if (j.far) {
            var fs = { thigh: segment(j.hip, j.far.knee, 15, 10), shank: segment(j.far.knee, j.far.ankle, 10, 6) };
            if (j.far.heel) foot(j.far.heel, j.far.ankle, j.far.toe, COLORS.bodyFar);
            part(limbPath(fs.shank), COLORS.bodyFar);
            part(limbPath(fs.thigh), COLORS.bodyFar);
            legMuscles(fs, 0.6);
        }
        if (j.farArm) {
            var fa = { upper: segment(j.shoulder, j.farArm.elbow, 9, 7), fore: segment(j.farArm.elbow, j.farArm.wrist, 7, 5) };
            part(limbPath(fa.upper), COLORS.bodyFar);
            part(limbPath(fa.fore), COLORS.bodyFar);
            armMuscles(fa, 0.6);
            el('circle', { cx: fmt(j.farArm.wrist[0]), cy: fmt(j.farArm.wrist[1]), r: 6, fill: COLORS.bodyFar }, body);
        }

        var segs = {
            thigh: segment(j.hip, j.knee, 15, 10),
            shank: segment(j.knee, j.ankle, 10, 6),
            torso: segment(j.hip, j.shoulder, 0, 0, true),
            neck: segment(j.shoulder, j.head, 6, 6, true),
            upper: segment(j.shoulder, j.elbow, 9, 7),
            fore: segment(j.elbow, j.wrist, 7, 5)
        };
        // Near leg, torso, neck and head, then the near arm in front
        if (j.heel) foot(j.heel, j.ankle, j.toe);
        part(limbPath(segs.shank));
        part(limbPath(segs.thigh));
        legMuscles(segs);
        part(torsoPath(segs.torso));
        part(limbPath(segment(j.shoulder, polar(j.head, L.head * 0.6, j.headDeg + 180), 7, 6)));
        TORSO_MUSCLES.forEach(function (id) { self.muscle(musclePath(segs.torso, SIDE_SHAPES[id]), id, acts, roles); });
        self.muscle(musclePath(segs.neck, SIDE_SHAPES.traps), 'traps', acts, roles);
        el('circle', { cx: fmt(j.head[0]), cy: fmt(j.head[1]), r: L.head, fill: COLORS.body }, body);
        var ear = polar(j.head, 3, j.headDeg - 90);
        el('ellipse', { cx: fmt(ear[0]), cy: fmt(ear[1]), rx: 3, ry: 4.2, fill: COLORS.line,
            transform: 'rotate(' + fmt(j.headDeg) + ' ' + fmt(ear[0]) + ' ' + fmt(ear[1]) + ')' }, body);
        part(limbPath(segs.upper));
        part(limbPath(segs.fore));
        armMuscles(segs);
        el('circle', { cx: fmt(j.wrist[0]), cy: fmt(j.wrist[1]), r: 6, fill: COLORS.body }, body);
    };

    Model.prototype.drawFront = function (j, acts, roles) {
        var self = this, body = this.body;
        function part(d) { el('path', { d: d, fill: COLORS.body }, body); }
        // Per-side emphasis (the obliques take turns in a twist); "L" is the right of the screen
        function weight(id, isL) {
            if (!j.sideWeight || !j.sideWeight[id]) return 1;
            return isL ? j.sideWeight[id].L : j.sideWeight[id].R;
        }
        function limbMuscles(seg, segName, isL) {
            Object.keys(FRONT_LIMB_SHAPES).forEach(function (id) {
                var s = FRONT_LIMB_SHAPES[id];
                if (s.seg !== segName) return;
                if ((id === 'adductors' || id === 'hipFlexors') && !roles[id]) return;
                var def = { t: s.t, w: s.w, peak: s.peak, side: s.side };
                if (s.side === 'inner') {
                    // towards the body's midline
                    def.side = seg.n[0] * (j.pelvis[0] - seg.a[0]) >= 0 ? 1 : -1;
                }
                self.muscle(musclePath(seg, def), id, acts, roles, weight(id, isL));
            });
        }
        function legs() { ['R', 'L'].forEach(function (s) {
            var isL = s === 'L';
            var thigh = segment(j['hip' + s], j['knee' + s], 14, 10), shank = segment(j['knee' + s], j['ankle' + s], 10, 6);
            var a = j['ankle' + s];
            el('ellipse', { cx: fmt(a[0] + (isL ? 4 : -4)), cy: fmt(a[1] + 6), rx: 8, ry: 5, fill: COLORS.body }, body);
            part(limbPath(shank));
            part(limbPath(thigh));
            limbMuscles(thigh, 'thigh', isL);
            limbMuscles(shank, 'shank', isL);
        }); }
        // Legs behind the torso, unless they come towards the viewer (seated with the knees up)
        if (!j.legsFront) legs();
        part(frontTorsoPath(j));
        ['glutes', 'abs', 'obliques', 'chest', 'lats', 'traps'].forEach(function (id) {
            [1, -1].forEach(function (s) {
                if ((id === 'abs' && s < 0) || (id === 'glutes' && !roles.glutes)) return;
                var d = frontTorsoMuscle(j, id, s);
                if (d) self.muscle(d, id, acts, roles, weight(id, s > 0));
            });
        });
        if (j.legsFront) legs();
        part(limbPath(segment(j.neck, j.head, 7, 6)));
        el('circle', { cx: fmt(j.head[0]), cy: fmt(j.head[1]), r: L.head, fill: COLORS.body }, body);
        // Arms
        ['R', 'L'].forEach(function (s) {
            var isL = s === 'L';
            var upper = segment(j['shoulder' + s], j['elbow' + s], 9, 7), fore = segment(j['elbow' + s], j['wrist' + s], 7, 5);
            part(limbPath(upper));
            part(limbPath(fore));
            limbMuscles(upper, 'upper', isL);
            limbMuscles(fore, 'fore', isL);
            el('circle', { cx: fmt(j['wrist' + s][0]), cy: fmt(j['wrist' + s][1]), r: 6, fill: COLORS.body }, body);
        });
    };

    // The same landmarks and lines the live tracker draws, with the angle it measures
    function drawSkeleton(g, j, measure) {
        var lines, dots;
        if (j.view === 'front') {
            lines = [['shoulderL', 'shoulderR'], ['shoulderL', 'elbowL'], ['elbowL', 'wristL'], ['shoulderR', 'elbowR'], ['elbowR', 'wristR'],
                ['shoulderL', 'hipL'], ['shoulderR', 'hipR'], ['hipL', 'hipR'], ['hipL', 'kneeL'], ['kneeL', 'ankleL'], ['hipR', 'kneeR'], ['kneeR', 'ankleR']];
            dots = ['shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'wristL', 'wristR', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR', 'head'];
        } else {
            lines = [['shoulder', 'elbow'], ['elbow', 'wrist'], ['shoulder', 'hip'], ['hip', 'knee'], ['knee', 'ankle'], ['ankle', 'heel'], ['heel', 'toe'], ['ankle', 'toe']];
            dots = ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle', 'heel', 'toe', 'head'];
        }
        lines.forEach(function (pair) {
            var a = j[pair[0]], b = j[pair[1]];
            if (!a || !b) return;
            el('line', { x1: fmt(a[0]), y1: fmt(a[1]), x2: fmt(b[0]), y2: fmt(b[1]), stroke: COLORS.primary, 'stroke-width': 3, 'stroke-linecap': 'round', opacity: 0.9 }, g);
        });
        dots.forEach(function (k) {
            if (j[k]) el('circle', { cx: fmt(j[k][0]), cy: fmt(j[k][1]), r: 3.6, fill: COLORS.secondary }, g);
        });
        var pts = measure && measuredPoints(measure, j);
        if (!pts) return;
        var a = pts[0], b = pts[1], c = pts[2];
        var u = unit(b, a), v = unit(b, c), r = 24;
        var start = [b[0] + u[0] * r, b[1] + u[1] * r], end = [b[0] + v[0] * r, b[1] + v[1] * r];
        var sweep = (u[0] * v[1] - u[1] * v[0]) > 0 ? 1 : 0;
        el('path', { d: 'M' + fmt(start[0]) + ' ' + fmt(start[1]) + 'A' + r + ' ' + r + ' 0 0 ' + sweep + ' ' + fmt(end[0]) + ' ' + fmt(end[1]),
            fill: 'none', stroke: '#F3F5F7', 'stroke-width': 2 }, g);
        var mid = [u[0] + v[0], u[1] + v[1]], ml = Math.hypot(mid[0], mid[1]) || 1;
        var label = [b[0] + mid[0] / ml * (r + 16), b[1] + mid[1] / ml * (r + 16) + 4];
        var text = el('text', { x: fmt(label[0]), y: fmt(label[1]), 'text-anchor': 'middle', fill: '#F3F5F7',
            'font-size': 13, 'font-weight': 600, 'font-family': 'JetBrains Mono, ui-monospace, monospace' }, g);
        text.textContent = Math.round(jointAngle(a, b, c)) + '°';
    }

    /* ------------------------------------------------------------------ page */
    function Guide(root) {
        this.root = root;
        this.model = new Model(root.querySelector('[data-guide-model]'));
        this.key = null;
        this.group = -1;
        this.time = 0;
        this.speed = 1;
        this.playing = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        this.showSkeleton = false;
        this.acts = {};
        this.last = null;
        this.phaseIndex = -1;
    }

    Guide.prototype.groupOf = function (key) {
        for (var i = 0; i < GROUPS.length; i++) if (GROUPS[i].items.indexOf(key) !== -1) return i;
        return 0;
    };

    // Two-level picker: muscle groups, then that group's exercises
    Guide.prototype.buildPicker = function () {
        var self = this;
        var bar = this.root.querySelector('[data-guide-groups]');
        bar.innerHTML = '';
        GROUPS.forEach(function (g, i) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'guide-group';
            b.setAttribute('data-group', i);
            b.setAttribute('aria-pressed', 'false');
            b.innerHTML = '<span></span> <span class="guide-group__count"></span>';
            b.firstChild.textContent = g.name;
            b.lastChild.textContent = String(g.items.length);
            b.addEventListener('click', function () { self.select(g.items[0]); });
            bar.appendChild(b);
        });
    };

    Guide.prototype.showGroup = function (i) {
        var self = this, root = this.root;
        if (this.group === i) return;
        this.group = i;
        root.querySelectorAll('.guide-group').forEach(function (b) { b.setAttribute('aria-pressed', String(+b.getAttribute('data-group') === i)); });
        var list = root.querySelector('[data-guide-tabs]');
        list.innerHTML = '';
        list.setAttribute('aria-label', GROUPS[i].name + ' exercises');
        GROUPS[i].items.forEach(function (key, n, items) {
            var tab = document.createElement('button');
            tab.type = 'button';
            tab.className = 'guide-tab';
            tab.id = 'tab-' + key;
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-controls', 'guide-panel');
            tab.setAttribute('aria-selected', 'false');
            tab.setAttribute('data-guide-tab', key);
            tab.textContent = EXERCISES[key].name;
            tab.addEventListener('click', function () { self.select(key); });
            tab.addEventListener('keydown', function (e) {
                var next = e.key === 'ArrowRight' ? n + 1 : e.key === 'ArrowLeft' ? n - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : null;
                if (next === null) return;
                e.preventDefault();
                self.select(items[(next + items.length) % items.length], true);
            });
            list.appendChild(tab);
        });
    };

    Guide.prototype.select = function (key, focusTab) {
        var ex = EXERCISES[key];
        if (!ex) return;
        var self = this, root = this.root;
        this.showGroup(this.groupOf(key));
        this.key = key;
        this.ex = ex;
        this.measure = rules(ex.measure);
        this.time = 0;
        this.acts = {};
        this.state = { stage: null, reps: 0, hold: 0 };
        this.phaseIndex = -1;
        this.model.highlight = null;
        this.roles = {};
        ex.muscles.forEach(function (m) { self.roles[m[0]] = m[1]; });

        root.querySelectorAll('[data-guide-tab]').forEach(function (tab) {
            var on = tab.getAttribute('data-guide-tab') === key;
            tab.setAttribute('aria-selected', on ? 'true' : 'false');
            tab.tabIndex = on ? 0 : -1;
            if (on && focusTab) tab.focus();
        });
        root.querySelector('#guide-panel').setAttribute('aria-labelledby', 'tab-' + key);
        this.frame();
        root.querySelector('[data-guide-name]').textContent = ex.name;
        root.querySelector('[data-guide-equipment]').textContent = ex.equipment;
        root.querySelector('[data-guide-summary]').textContent = ex.summary;
        root.querySelector('[data-guide-view]').textContent = ex.view === 'front' ? 'Front view' : 'Side view';
        this.model.svg.setAttribute('aria-label', 'Animated figure performing ' + ex.name.toLowerCase() + ', seen from the ' +
            (ex.view === 'front' ? 'front' : 'side') + ', with the working muscles highlighted: ' +
            ex.muscles.map(function (m) { return (m[5] || MUSCLE_NAMES[m[0]]).toLowerCase(); }).join(', ') + '.');

        // Phase strip
        var strip = root.querySelector('[data-guide-phases]');
        strip.innerHTML = '';
        var total = totalDuration(ex);
        ex.timeline.forEach(function (p, i) {
            var item = document.createElement('li');
            item.className = 'guide-phases__item guide-phases__item--' + p.kind;
            item.style.flexGrow = String(p.dur / total * 100);
            item.innerHTML = '<span class="guide-phases__label"></span>';
            item.firstChild.textContent = p.label;
            item.setAttribute('data-index', i);
            strip.appendChild(item);
        });

        // Muscles list
        var list = root.querySelector('[data-guide-muscles]');
        list.innerHTML = '';
        ex.muscles.forEach(function (m) {
            var li = document.createElement('li');
            li.className = 'muscle-row muscle-row--' + m[1];
            li.tabIndex = 0;
            li.setAttribute('data-muscle', m[0]);
            li.innerHTML = '<div class="muscle-row__head"><span class="muscle-row__name"></span><span class="muscle-row__role"></span></div>' +
                '<div class="muscle-row__bar" aria-hidden="true"><span></span></div><p class="muscle-row__what"></p>';
            li.querySelector('.muscle-row__name').textContent = m[5] || MUSCLE_NAMES[m[0]];
            li.querySelector('.muscle-row__role').textContent = m[1] === 'primary' ? 'Primary' : m[3] ? 'Stabiliser' : 'Secondary';
            li.querySelector('.muscle-row__what').textContent = m[4];
            ['mouseenter', 'focus'].forEach(function (ev) { li.addEventListener(ev, function () { self.setHighlight(m[0]); }); });
            ['mouseleave', 'blur'].forEach(function (ev) { li.addEventListener(ev, function () { self.setHighlight(null); }); });
            list.appendChild(li);
        });

        // How-to content
        var steps = root.querySelector('[data-guide-steps]');
        steps.innerHTML = '';
        ex.steps.forEach(function (s) { var li = document.createElement('li'); li.textContent = s; steps.appendChild(li); });
        var mistakes = root.querySelector('[data-guide-mistakes]');
        mistakes.innerHTML = '';
        ex.mistakes.forEach(function (m) {
            var li = document.createElement('li');
            var strong = document.createElement('strong');
            strong.textContent = m[0];
            li.appendChild(strong);
            li.appendChild(document.createTextNode(': ' + m[1]));
            mistakes.appendChild(li);
        });
        root.querySelector('[data-guide-camera]').textContent = ex.camera;
        root.querySelector('[data-guide-rule]').textContent = ex.measure.rule;
        root.querySelector('[data-guide-measure-label]').textContent = ex.measure.label;
        root.querySelector('[data-guide-count-label]').textContent = ex.measure.timed ? 'Demo hold:' : 'Demo reps:';
        var link = root.querySelector('[data-guide-tracker]');
        link.href = '../exercises/' + ex.tracker;
        link.querySelector('span').textContent = 'Open the ' + (ex.trackerName || ex.name.toLowerCase()) + ' tracker';
        root.querySelector('[data-guide-reps]').textContent = ex.measure.timed ? '0 s' : '0';

        if (history.replaceState) history.replaceState(null, '', '#' + key);
        this.render(0);
    };

    // Square on phones, wider on larger screens (matches the stage's CSS aspect ratio)
    Guide.prototype.frame = function () {
        var phone = window.matchMedia('(max-width: 599px)').matches;
        this.model.svg.setAttribute('viewBox', frameFor(this.ex, phone ? 1 : 480 / 340).join(' '));
    };

    Guide.prototype.setHighlight = function (id) {
        this.model.highlight = id;
        this.root.querySelectorAll('.muscle-row').forEach(function (row) {
            row.classList.toggle('is-highlighted', row.getAttribute('data-muscle') === id);
        });
        if (!this.playing) this.render(0);
    };

    Guide.prototype.render = function (dt) {
        var ex = this.ex, self = this, root = this.root;
        var s = sample(ex, this.time);
        var j = ex.pose(s.m);
        var eff = effort(s.phase);

        // Muscle activation, eased so phase changes fade rather than jump
        var smoothing = dt > 0 ? 1 - Math.exp(-dt / 0.18) : 1;
        ex.muscles.forEach(function (m) {
            var target = m[2] * (m[3] ? 0.35 + 0.45 * eff : eff);
            var prev = self.acts[m[0]];
            self.acts[m[0]] = prev === undefined ? target : prev + (target - prev) * smoothing;
        });
        this.model.draw(ex, j, this.acts, this.roles, this.showSkeleton);

        root.querySelectorAll('.muscle-row').forEach(function (row) {
            var a = self.acts[row.getAttribute('data-muscle')] || 0;
            row.querySelector('.muscle-row__bar span').style.width = Math.round(a * 100) + '%';
        });
        if (s.index !== this.phaseIndex) {
            this.phaseIndex = s.index;
            root.querySelector('[data-guide-phase]').textContent = s.phase.label;
            var kind = root.querySelector('[data-guide-kind]');
            kind.textContent = s.phase.kind === 'concentric' ? 'Lifting · concentric' : s.phase.kind === 'eccentric' ? 'Lowering · eccentric' : 'Hold';
            kind.className = 'guide-phase__kind guide-phase__kind--' + s.phase.kind;
            root.querySelectorAll('.guide-phases__item').forEach(function (item, i) { item.classList.toggle('is-current', i === s.index); });
        }
        root.querySelector('[data-guide-playhead]').style.left = (s.t / s.total * 100) + '%';

        // What the tracker would see, and its rules applied to the demo
        var measure = ex.measure, value = this.measure.read(j), st = this.state, label;
        root.querySelector('[data-guide-angle]').textContent = this.measure.text(value, j);
        root.querySelector('[data-guide-angle-bar]').style.width = Math.round(this.measure.frac(value) * 100) + '%';
        if (measure.timed) {
            if (measure.holding(j, value)) {
                st.hold += dt;
                st.stage = 'counted';
                label = 'Holding: the timer runs';
            } else {
                st.stage = 'armed';
                label = 'Get into position';
            }
            root.querySelector('[data-guide-reps]').textContent = Math.floor(st.hold) + ' s';
        } else {
            var before = st.reps;
            if (measure.step) {
                label = measure.step(st, j, value);
            } else if (measure.arm(j, value)) {
                st.stage = 'armed';
            } else if (st.stage === 'armed' && measure.count(j, value)) {
                st.stage = 'counted';
                st.reps++;
            }
            if (!label) label = st.stage === 'armed' ? 'Armed' : st.stage === 'counted' ? 'Rep counted' : 'Waiting for the start position';
            if (st.reps !== before) root.querySelector('[data-guide-reps]').textContent = String(st.reps);
        }
        var state = root.querySelector('[data-guide-state]');
        if (state.textContent !== label) {
            state.textContent = label;
            state.className = 'guide-measure__state' + (st.stage ? ' is-' + st.stage : '');
        }
    };

    Guide.prototype.loop = function () {
        var self = this;
        function frame(now) {
            var dt = self.last === null ? 0 : Math.min((now - self.last) / 1000, 0.1);
            self.last = now;
            if (self.playing) {
                self.time += dt * self.speed;
                self.render(dt * self.speed);
            }
            requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
    };

    Guide.prototype.setPlaying = function (on) {
        this.playing = on;
        var btn = this.root.querySelector('[data-guide-play]');
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        btn.querySelector('span').textContent = on ? 'Pause' : 'Play';
        btn.classList.toggle('is-paused', !on);
    };

    function init() {
        var root = document.querySelector('[data-guide]');
        if (!root || !GROUPS.length) return;
        var guide = new Guide(root);
        guide.buildPicker();
        root.querySelector('[data-guide-play]').addEventListener('click', function () { guide.setPlaying(!guide.playing); });
        root.querySelectorAll('input[name="guide-speed"]').forEach(function (input) {
            input.addEventListener('change', function () { guide.speed = parseFloat(input.value); });
        });
        var skeleton = root.querySelector('[data-guide-skeleton]');
        skeleton.addEventListener('change', function () {
            guide.showSkeleton = skeleton.checked;
            if (!guide.playing) guide.render(0);
        });
        guide.model.svg.addEventListener('mouseover', function (e) {
            var id = e.target.getAttribute && e.target.getAttribute('data-muscle');
            if (id && guide.roles[id]) guide.setHighlight(id);
        });
        guide.model.svg.addEventListener('mouseleave', function () { guide.setHighlight(null); });

        var start = (location.hash || '').replace('#', '');
        guide.select(EXERCISES[start] ? start : GROUPS[0].items[0]);
        guide.setPlaying(guide.playing);
        window.matchMedia('(max-width: 599px)').addEventListener('change', function () { guide.frame(); });
        window.addEventListener('hashchange', function () {
            var key = location.hash.replace('#', '');
            if (EXERCISES[key] && key !== guide.key) guide.select(key);
        });
        guide.loop();
        // For tests and screenshots: draw any exercise at a given movement position
        window.__guide = guide;
        window.__guideFrame = function (key, m, withSkeleton) {
            if (guide.key !== key) guide.select(key);
            guide.setPlaying(false);
            guide.showSkeleton = !!withSkeleton;
            var acts = {};
            guide.ex.muscles.forEach(function (mm) { acts[mm[0]] = mm[2]; });
            guide.model.draw(guide.ex, guide.ex.pose(m), acts, guide.roles, guide.showSkeleton);
        };
    }

    window.GuideKit = {
        GROUND: GROUND, L: L, polar: polar, lerp: lerp, lerpP: lerpP, ease: ease, smooth: smooth, clamp: clamp, unit: unit,
        dirOf: dirOf, ik: ik, foreshorten: foreshorten, jointAngle: jointAngle, blendPoses: blendPoses, segment: segment, at: at,
        define: define, groups: groups, exercises: EXERCISES
    };

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else setTimeout(init, 0);
})();
