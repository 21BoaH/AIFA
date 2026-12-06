/* Exercise guides: an animated figure performs each lift while the muscles doing the work light up.
 *
 * The figure is drawn in SVG from a side view and posed by forward kinematics: each exercise gives a few
 * joint angles for its start and end positions, and the animation eases between them along a timeline of
 * phases (lowering, pausing, lifting). Muscles are shapes attached to the body segments; how brightly each
 * one glows follows the phase: hardest while lifting (concentric), less while lowering (eccentric), least
 * when the weight is resting. No dependencies, so it also works inside the Android and iOS apps.
 */
(function () {
    'use strict';

    var SVGNS = 'http://www.w3.org/2000/svg';
    var GROUND = 322;
    var DEADLIFT_PLATE = 32;            // 45 cm plates: the bar starts 22.5 cm off the floor
    // Segment lengths in SVG units (about 1.4 per cm for a 175 cm person)
    var L = { shank: 62, thigh: 64, torso: 74, neck: 17, head: 14, upper: 44, fore: 40, foot: 25, heel: 8 };

    var COLORS = {
        body: '#2C333E', bodyFar: '#1B2028', muscle: '#374050', line: '#48515F',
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
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function unit(a, b) {
        var dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy) || 1;
        return [dx / d, dy / d, d];
    }
    // Knee or elbow for a root and an end point: two bones of lengths l1 and l2, bending to the side given
    // by sign (+1 bends clockwise from the root-to-end line, on screen)
    function ik(root, end, l1, l2, sign) {
        var u = unit(root, end);
        var d = clamp(u[2], Math.abs(l1 - l2) + 0.01, l1 + l2 - 0.01);
        var a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
        var h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
        return [root[0] + u[0] * a - u[1] * h * sign, root[1] + u[1] * a + u[0] * h * sign];
    }
    // An elbow that swings out to the side looks shorter from the side: pull it towards the shoulder-hand line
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
    // Torso depth in front of and behind the hip-shoulder line, from the hips (t = 0) to the shoulders (t = 1)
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
    var MUSCLE_SHAPES = {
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
        calves:     { seg: 'shank', t: [0.06, 0.6],   side: -1,  w: 12, peak: 0.35 },
        delts:      { seg: 'upper', t: [-0.18, 0.38], side: 0,   w: 21, peak: 0.36 },
        biceps:     { seg: 'upper', t: [0.24, 0.86],  side: 1,   w: 10 },
        triceps:    { seg: 'upper', t: [0.16, 0.88],  side: -1,  w: 10 },
        forearms:   { seg: 'fore',  t: [0.04, 0.62],  side: 0.15, w: 10, peak: 0.3 }
    };
    // Drawing order: what is further from the viewer first
    var LAYERS = {
        legs: ['hipFlexors', 'quads', 'hamstrings', 'calves'],
        torso: ['glutes', 'lowerBack', 'lats', 'abs', 'obliques', 'chest', 'upperBack'],
        neck: ['traps'],
        arm: ['triceps', 'biceps', 'forearms', 'delts']
    };
    var MUSCLE_NAMES = {
        quads: 'Quadriceps', glutes: 'Glutes', hamstrings: 'Hamstrings', lowerBack: 'Lower back', abs: 'Abs',
        obliques: 'Obliques', calves: 'Calves', chest: 'Chest', triceps: 'Triceps', delts: 'Shoulders',
        biceps: 'Biceps', lats: 'Lats', upperBack: 'Upper back', traps: 'Traps', forearms: 'Forearms',
        hipFlexors: 'Hip flexors'
    };

    /* ------------------------------------------------------------------ poses */
    // Each pose returns the joints for a movement position m (0 = start, 1 = the far end of the rep)
    function legFromAnkle(ankle, shank, thigh) {
        var knee = polar(ankle, L.shank, shank);
        return { ankle: ankle, knee: knee, hip: polar(knee, L.thigh, thigh) };
    }
    function finishUpper(j, torsoDeg, headDeg) {
        j.shoulder = polar(j.hip, L.torso, torsoDeg);
        j.neckBase = polar(j.shoulder, 3, torsoDeg);
        j.head = polar(j.neckBase, L.neck + 4, headDeg);
        j.headDeg = headDeg;
        return j;
    }
    function feet(j, toward) {
        // Heel behind the ankle, toes forward, both on the floor
        j.heel = [j.ankle[0] - L.heel * toward, GROUND - 3];
        j.toe = [j.ankle[0] + L.foot * toward, GROUND - 2];
        return j;
    }

    var POSES = {
        squat: function (m) {
            var e = m;
            var ankle = [234, GROUND - 9];
            var j = legFromAnkle(ankle, lerp(2, 33, e), lerp(0, -95, e));
            // Balance: lean the torso just enough to keep the bar over mid-foot
            var torso = Math.asin(clamp((ankle[0] + 11 - j.hip[0]) / L.torso, -0.2, 0.9)) * 180 / Math.PI;
            finishUpper(j, torso, torso * 0.35);
            // Bar across the upper back; hands hold it, elbows pointing down and back
            j.bar = polar(polar(j.shoulder, 7, torso - 90), 2, torso + 180);
            j.elbow = polar(j.shoulder, 32, torso + 204);
            j.wrist = j.bar;
            return feet(j, 1);
        },
        bench: function (m) {
            var j = { hip: [284, 237] };
            finishUpper(j, 272, 270);
            j.ankle = [354, GROUND - 9];
            j.knee = ik(j.hip, j.ankle, L.thigh, L.shank, -1);
            feet(j, 1);
            // The bar comes down to the lower chest and presses back up over the shoulders (a slight J-curve)
            var top = [j.shoulder[0] + 2, j.shoulder[1] - (L.upper + L.fore) + 1];
            var chest = [j.shoulder[0] + 19, j.shoulder[1] - 20];
            j.bar = [lerp(top[0], chest[0], Math.pow(m, 1.4)), lerp(top[1], chest[1], m)];
            j.wrist = j.bar;
            j.elbow = foreshorten(ik(j.shoulder, j.wrist, L.upper, L.fore, 1), j.shoulder, j.wrist, 0.8);
            return j;
        },
        deadlift: function (m) {
            var e = m;
            var ankle = [236, GROUND - 9];
            // Shins stay vertical until the bar is low, so the knees are out of its way
            var j = legFromAnkle(ankle, 11 * Math.pow(e, 2.2), lerp(0, -71, e));
            // The bar moves straight up and down over mid-foot, from the floor (resting on 45 cm plates) to
            // arm's length at lockout. Straight arms reach it from the shoulders, which fixes the torso angle.
            var arm = L.upper + L.fore;
            var barX = ankle[0] + 11;
            var top = Math.sqrt(arm * arm - 100);
            var standing = polar(ankle, L.shank + L.thigh + L.torso, 0);
            var barY = lerp(standing[1] + top, GROUND - DEADLIFT_PLATE, e);
            j.bar = [barX, barY];
            var reach = unit(j.hip, j.bar);
            var a = (L.torso * L.torso - arm * arm + reach[2] * reach[2]) / (2 * reach[2]);
            var h = Math.sqrt(Math.max(0, L.torso * L.torso - a * a));
            j.shoulder = [j.hip[0] + reach[0] * a + reach[1] * h, j.hip[1] + reach[1] * a - reach[0] * h];
            var torso = Math.atan2(j.shoulder[0] - j.hip[0], j.hip[1] - j.shoulder[1]) * 180 / Math.PI;
            j.neckBase = polar(j.shoulder, 3, torso);
            j.headDeg = torso * 0.72;
            j.head = polar(j.neckBase, L.neck + 4, j.headDeg);
            j.elbow = lerpP(j.shoulder, j.bar, L.upper / arm);
            j.wrist = j.bar;
            return feet(j, 1);
        },
        pullUps: function (m) {
            var e = m;
            var bar = [240, 26];
            var j = { bar: bar, wrist: [bar[0] - 1, bar[1] + 3] };
            j.shoulder = lerpP([bar[0] - 4, bar[1] + 92], [bar[0] - 15, bar[1] + 13], e);
            j.elbow = foreshorten(ik(j.shoulder, j.wrist, L.upper, L.fore, 1), j.shoulder, j.wrist, 0.5);
            var lean = lerp(2, 12, e);          // hips drift forward as the chest rises to the bar
            j.hip = polar(j.shoulder, L.torso, 180 - lean);
            var torso = 360 - lean;
            j.neckBase = polar(j.shoulder, 3, torso);
            j.headDeg = lerp(-4, -22, e);       // chin up and over the bar at the top
            j.head = polar(j.neckBase, L.neck + 4, j.headDeg);
            // Legs hang with the knees a little bent, feet together
            j.knee = polar(j.hip, L.thigh, 180 - lean + lerp(4, 14, e));
            j.ankle = polar(j.knee, L.shank, 180 - lean + lerp(28, 40, e));
            j.heel = polar(j.ankle, L.heel, 360 - lean + 30);
            j.toe = polar(j.ankle, L.foot * 0.9, 180 - lean + 62);
            return j;
        },
        situps: function (m) {
            var e = m;
            var j = { hip: [236, GROUND - 17] };
            var torso = lerp(271, 366, e);      // from lying flat to sitting up tall
            finishUpper(j, torso, torso + lerp(14, 22, e));
            j.ankle = [304, GROUND - 9];
            j.knee = ik(j.hip, j.ankle, L.thigh, L.shank, -1);
            feet(j, 1);
            // Arms crossed over the chest
            var seg = segment(j.hip, j.shoulder, 0, 0, true);
            j.elbow = at(seg, 0.5, 21);
            j.wrist = at(seg, 0.9, 16);
            return j;
        }
    };

    /* ------------------------------------------------------------------ exercises */
    // Timeline phases: kind is concentric (lifting), eccentric (lowering) or hold; `to` is the movement
    // position the phase ends at; effort is how hard a hold is (a weight resting on the rack scores low).
    // Muscles: [id, role, weight, steady]: steady muscles brace the body throughout instead of moving it.
    var EXERCISES = {
        squat: {
            name: 'Squat', equipment: 'Barbell · back squat', tracker: 'squat_web.html', trackerLabel: 'Open the squat tracker',
            summary: 'Sit back and down between your heels until your thighs pass parallel, then drive up to standing.',
            timeline: [
                { label: 'Stand tall', kind: 'hold', to: 0, dur: 0.8, effort: 0.12 },
                { label: 'Sit back and down', kind: 'eccentric', to: 1, dur: 1.8 },
                { label: 'Pause at depth', kind: 'hold', to: 1, dur: 0.35, effort: 0.6 },
                { label: 'Drive up', kind: 'concentric', to: 0, dur: 1.3 }
            ],
            muscles: [
                ['quads', 'primary', 1, false, 'Straighten the knees to stand up'],
                ['glutes', 'primary', 0.95, false, 'Extend the hips out of the bottom'],
                ['hamstrings', 'secondary', 0.5, false, 'Help extend the hips'],
                ['lowerBack', 'secondary', 0.6, true, 'Hold the spine neutral under the bar'],
                ['abs', 'secondary', 0.5, true, 'Brace the trunk', 'Core'],
                ['calves', 'secondary', 0.4, true, 'Keep the feet planted and balanced']
            ],
            measure: { label: 'Knee angle', joints: ['hip', 'knee', 'ankle'], arm: { below: 100 }, count: { above: 160 },
                rule: 'A rep arms when the knee bends past 100° and counts when you stand back up past 160° (hips extended too).' },
            steps: [
                'Set the bar across your upper back, feet shoulder-width apart, toes turned out a little.',
                'Breathe in, brace your core, and bend at the hips and knees together.',
                'Sit down until your hip crease drops below your knees. Keep your chest up and your knees over your toes.',
                'Drive through your whole foot and stand tall, hips and knees fully straight.'
            ],
            mistakes: [
                ['Knees caving in', 'push them out in line with your toes.'],
                ['Heels lifting', 'keep your weight over mid-foot.'],
                ['Chest dropping forward', 'the tracker flags it as KEEP YOUR CHEST UP.'],
                ['Stopping short', 'half squats don’t count, so go below parallel.']
            ],
            camera: 'Stand side-on to the camera with your whole body in frame.'
        },
        bench: {
            name: 'Bench Press', equipment: 'Barbell · flat bench', tracker: 'bench_press_web.html', trackerLabel: 'Open the bench press tracker',
            summary: 'Lower the bar to your chest under control and press it back up to straight arms.',
            timeline: [
                { label: 'Lock out', kind: 'hold', to: 0, dur: 0.7, effort: 0.2 },
                { label: 'Lower to the chest', kind: 'eccentric', to: 1, dur: 1.6 },
                { label: 'Touch', kind: 'hold', to: 1, dur: 0.3, effort: 0.65 },
                { label: 'Press up', kind: 'concentric', to: 0, dur: 1.2 }
            ],
            muscles: [
                ['chest', 'primary', 1, false, 'Drive the arms up and together'],
                ['triceps', 'primary', 0.85, false, 'Straighten the elbows to lock out'],
                ['delts', 'primary', 0.75, false, 'Front of the shoulders help press', 'Front delts'],
                ['lats', 'secondary', 0.35, true, 'Keep the shoulders stable on the bench'],
                ['forearms', 'secondary', 0.35, true, 'Grip and stack the wrists over the elbows']
            ],
            measure: { label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'], arm: { below: 90 }, count: { above: 160 },
                rule: 'A rep arms when the elbow bends past 90° with the bar at your chest and counts at lockout past 160°.' },
            steps: [
                'Lie with your eyes under the bar, feet flat, and your shoulder blades squeezed together.',
                'Grip a little wider than your shoulders and unrack the bar to straight arms over your shoulders.',
                'Lower it under control to your lower chest, elbows about 45° from your sides.',
                'Press up and slightly back until your elbows lock out over your shoulders.'
            ],
            mistakes: [
                ['Bouncing off the chest', 'touch, then press.'],
                ['Elbows flared to 90°', 'it strains the shoulders.'],
                ['Hips lifting off the bench', 'keep them down and your feet planted.'],
                ['Half reps', 'the bar has to reach your chest to count.']
            ],
            camera: 'Lie side-on to the camera with your arms in view.'
        },
        deadlift: {
            name: 'Deadlift', equipment: 'Barbell · from the floor', tracker: 'deadlift_web.html', trackerLabel: 'Open the deadlift tracker',
            summary: 'Push the floor away and drive your hips forward to stand up with the bar, back flat the whole way.',
            timeline: [
                { label: 'Set up', kind: 'hold', to: 1, dur: 0.7, effort: 0.35 },
                { label: 'Lift', kind: 'concentric', to: 0, dur: 1.5 },
                { label: 'Lock out', kind: 'hold', to: 0, dur: 0.6, effort: 0.3 },
                { label: 'Lower', kind: 'eccentric', to: 1, dur: 1.5 }
            ],
            muscles: [
                ['glutes', 'primary', 1, false, 'Drive the hips forward to stand'],
                ['hamstrings', 'primary', 0.95, false, 'Extend the hips from the hinge'],
                ['lowerBack', 'primary', 0.9, true, 'Keep the back flat under load'],
                ['quads', 'secondary', 0.6, false, 'Push the floor away off the ground'],
                ['lats', 'secondary', 0.5, true, 'Keep the bar close to the legs'],
                ['traps', 'secondary', 0.55, true, 'Hold the shoulders under the load'],
                ['forearms', 'secondary', 0.6, true, 'Grip the bar']
            ],
            measure: { label: 'Hip angle', joints: ['shoulder', 'hip', 'knee'], arm: { below: 90 }, count: { above: 160 },
                rule: 'A rep arms when the hips hinge past 90° and counts at a full lockout: hips past 160° and knees past 155°.' },
            steps: [
                'Stand with the bar over mid-foot, feet hip-width apart, and grip just outside your legs.',
                'Hinge down: hips back, shins to the bar, chest up and back flat.',
                'Push the floor away and keep the bar close as it passes your knees.',
                'Finish standing tall with hips and knees locked, without leaning back.',
                'Lower it by pushing your hips back first, then bend your knees once the bar passes them.'
            ],
            mistakes: [
                ['Rounding the lower back', 'the tracker flags it as KEEP YOUR BACK STRAIGHT.'],
                ['Bar drifting away from you', 'drag it up your legs.'],
                ['Hips shooting up first', 'the chest and hips rise together.'],
                ['Leaning back at the top', 'just stand tall.']
            ],
            camera: 'Stand side-on to the camera with your whole body in frame.'
        },
        pullUps: {
            name: 'Pull-Up', equipment: 'Pull-up bar · overhand grip', tracker: 'pullUps_web.html', trackerLabel: 'Open the pull-up tracker',
            summary: 'Pull yourself up from a dead hang until your chin clears the bar, then lower all the way down.',
            timeline: [
                { label: 'Dead hang', kind: 'hold', to: 0, dur: 0.7, effort: 0.25 },
                { label: 'Pull up', kind: 'concentric', to: 1, dur: 1.3 },
                { label: 'Chin over the bar', kind: 'hold', to: 1, dur: 0.4, effort: 0.75 },
                { label: 'Lower slowly', kind: 'eccentric', to: 0, dur: 1.7 }
            ],
            muscles: [
                ['lats', 'primary', 1, false, 'Pull the elbows down to the ribs'],
                ['biceps', 'primary', 0.8, false, 'Bend the elbows'],
                ['upperBack', 'primary', 0.7, false, 'Squeeze the shoulder blades down and back'],
                ['delts', 'secondary', 0.45, false, 'Back of the shoulders help pull', 'Rear delts'],
                ['forearms', 'secondary', 0.65, true, 'Hang on to the bar'],
                ['abs', 'secondary', 0.4, true, 'Stop the body swinging', 'Core']
            ],
            measure: { label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'], arm: { above: 150 }, count: { chinOverBar: true },
                rule: 'A rep arms at a dead hang (elbows straighter than 150°) and counts once your head rises above your hands.' },
            steps: [
                'Hang from the bar with straight arms, hands just wider than your shoulders, palms facing away.',
                'Start by pulling your shoulder blades down and back.',
                'Drive your elbows down towards your ribs until your chin is over the bar.',
                'Lower yourself all the way back to straight arms, under control.'
            ],
            mistakes: [
                ['Kipping or swinging', 'keep the body still.'],
                ['Not reaching a dead hang', 'straighten your arms fully between reps.'],
                ['Shrugging to the ears', 'keep your shoulders down.'],
                ['Chin short of the bar', 'it has to clear the bar to count.']
            ],
            camera: 'Face the camera, or turn your back to it, with your hands and head in frame.'
        },
        situps: {
            name: 'Sit-Up', equipment: 'Bodyweight · mat', tracker: 'situps_web.html', trackerLabel: 'Open the sit-up tracker',
            summary: 'Curl your torso up from lying to sitting with your knees bent and feet flat, then lower slowly.',
            timeline: [
                { label: 'Lie back', kind: 'hold', to: 0, dur: 0.6, effort: 0.06 },
                { label: 'Curl up', kind: 'concentric', to: 1, dur: 1.2 },
                { label: 'Sit tall', kind: 'hold', to: 1, dur: 0.35, effort: 0.3 },
                { label: 'Lower slowly', kind: 'eccentric', to: 0, dur: 1.5 }
            ],
            muscles: [
                ['abs', 'primary', 1, false, 'Curl the spine and lift the torso'],
                ['hipFlexors', 'primary', 0.8, false, 'Pull the torso up towards the thighs'],
                ['obliques', 'secondary', 0.55, false, 'Help curl and steady the trunk'],
                ['quads', 'secondary', 0.3, true, 'Hold the bent-knee position', 'Quads (rectus femoris)']
            ],
            measure: { label: 'Hip angle', joints: ['shoulder', 'hip', 'knee'], arm: { above: 120 }, count: { below: 70 },
                rule: 'A rep arms when you lie back (hip angle above 120°) and counts when you sit all the way up (below 70°).' },
            steps: [
                'Lie on your back with your knees bent about 90° and your feet flat and anchored.',
                'Cross your arms over your chest, or rest your fingertips lightly at your ears.',
                'Curl up: head and shoulder blades first, then sit all the way up.',
                'Lower back down slowly, one vertebra at a time.'
            ],
            mistakes: [
                ['Pulling on your neck', 'let your abs do the lifting.'],
                ['Feet lifting off the floor', 'anchor them or slow down.'],
                ['Swinging up with momentum', 'curl up under control.'],
                ['Legs straight', 'it strains the lower back, and the tracker flags it.']
            ],
            camera: 'Lie side-on to the camera with your knees bent.'
        }
    };
    var ORDER = ['squat', 'bench', 'deadlift', 'pullUps', 'situps'];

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

    // Frame the camera on the whole movement and its equipment, keeping the floor along the bottom
    var PROP_BOUNDS = {
        squat: function (j) { return [[j.bar[0] - 23, j.bar[1] - 23], [j.bar[0] + 23, j.bar[1] + 23]]; },
        bench: function (j) { return [[162, 128], [322, GROUND], [j.bar[0] - 23, j.bar[1] - 23], [j.bar[0] + 23, j.bar[1]]]; },
        deadlift: function (j) { return [[j.bar[0] - DEADLIFT_PLATE, j.bar[1] - DEADLIFT_PLATE], [j.bar[0] + DEADLIFT_PLATE, GROUND]]; },
        pullUps: function (j) { return [[j.bar[0] - 6, j.bar[1] - 16], [307, j.bar[1]]]; },
        situps: function () { return [[112, GROUND - 5], [362, GROUND]]; }
    };
    function frameFor(key, aspect) {
        var xs = [], ys = [];
        function add(p) { xs.push(p[0]); ys.push(p[1]); }
        for (var i = 0; i <= 12; i++) {
            var j = POSES[key](i / 12);
            ['ankle', 'knee', 'hip', 'shoulder', 'elbow', 'wrist', 'heel', 'toe'].forEach(function (n) { if (j[n]) add(j[n]); });
            add([j.head[0], j.head[1] - L.head]);
            PROP_BOUNDS[key](j).forEach(add);
        }
        var pad = 26;
        var x0 = Math.min.apply(null, xs) - pad, x1 = Math.max.apply(null, xs) + pad;
        var y0 = Math.min.apply(null, ys) - pad, y1 = GROUND + 16;
        var w = x1 - x0, h = y1 - y0;
        if (w / h < aspect) { var nw = h * aspect; x0 -= (nw - w) / 2; w = nw; }
        else { var nh = w / aspect; y0 -= nh - h; h = nh; }
        return [x0, y0, w, h].map(function (v) { return Math.round(v); });
    }

    /* ------------------------------------------------------------------ rendering */
    function el(name, attrs, parent) {
        var node = document.createElementNS(SVGNS, name);
        for (var k in attrs) node.setAttribute(k, attrs[k]);
        if (parent) parent.appendChild(node);
        return node;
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
        el('rect', { x: -600, y: GROUND, width: 1700, height: 200, fill: 'url(#gm-floor)' }, svg);
        el('line', { x1: -600, y1: GROUND, x2: 1100, y2: GROUND, stroke: COLORS.line, 'stroke-width': 1.5 }, svg);
        this.back = el('g', {}, svg);          // props behind the body
        this.shadow = el('ellipse', { fill: '#000', opacity: 0.35 }, svg);
        this.body = el('g', {}, svg);
        this.glow = el('g', { filter: 'url(#gm-glow)', 'pointer-events': 'none' }, svg);
        this.front = el('g', {}, svg);         // props in front of the body
        this.skeleton = el('g', { 'pointer-events': 'none' }, svg);
        this.highlight = null;
        this.onHover = null;
    }

    Model.prototype.draw = function (key, joints, acts, roles, showSkeleton, measureJoints) {
        var self = this;
        [this.back, this.body, this.glow, this.front, this.skeleton].forEach(function (g) {
            while (g.firstChild) g.removeChild(g.firstChild);
        });
        var j = joints;
        drawProps(key, j, this.back, this.front);

        if (key === 'squat' || key === 'deadlift') {
            this.shadow.setAttribute('cx', j.ankle[0] + 8); this.shadow.setAttribute('cy', GROUND + 2);
            this.shadow.setAttribute('rx', 46); this.shadow.setAttribute('ry', 4);
        } else {
            this.shadow.setAttribute('rx', 0);
        }

        var segs = {
            thigh: segment(j.hip, j.knee, 15, 10),
            shank: segment(j.knee, j.ankle, 10, 6),
            torso: segment(j.hip, j.shoulder, 0, 0, true),
            neck: segment(j.shoulder, j.head, 6, 6, true),
            upper: segment(j.shoulder, j.elbow, 9, 7),
            fore: segment(j.elbow, j.wrist, 7, 5)
        };

        var body = this.body;
        function part(d, fill) { return el('path', { d: d, fill: fill || COLORS.body }, body); }
        function muscles(ids) {
            ids.forEach(function (id) {
                var shape = MUSCLE_SHAPES[id];
                var d = musclePath(segs[shape.seg], shape);
                var role = roles[id];
                var a = acts[id] || 0;
                var dim = self.highlight && self.highlight !== id;
                var base = el('path', { d: d, fill: COLORS.muscle, stroke: COLORS.line, 'stroke-width': 0.6, 'data-muscle': id }, body);
                if (role) {
                    var color = role === 'primary' ? COLORS.primary : COLORS.secondary;
                    var level = dim ? a * 0.25 : a;
                    el('path', { d: d, fill: color, 'fill-opacity': fmt(0.12 + 0.88 * level), 'pointer-events': 'none' }, body);
                    if (level > 0.3) el('path', { d: d, fill: color, opacity: fmt((level - 0.3) * 0.9) }, self.glow);
                    base.style.cursor = 'pointer';
                }
                if (self.highlight === id) {
                    el('path', { d: d, fill: 'none', stroke: '#F3F5F7', 'stroke-width': 1.6, 'pointer-events': 'none' }, body);
                }
            });
        }

        // Legs (one side; the other is hidden behind it in a side view)
        part(smoothPath([[j.heel[0], j.heel[1] - 6], [j.ankle[0] + 3, j.ankle[1] - 4],
            [j.toe[0] - 4, j.toe[1] - 5], [j.toe[0], j.toe[1]], [j.heel[0], j.heel[1] + 1]]), COLORS.body);
        part(limbPath(segs.shank));
        part(limbPath(segs.thigh));
        muscles(LAYERS.legs);
        // Torso, neck, head
        part(torsoPath(segs.torso));
        part(limbPath(segment(j.shoulder, polar(j.head, L.head * 0.6, j.headDeg + 180), 7, 6)));
        muscles(LAYERS.torso);
        muscles(LAYERS.neck);
        el('circle', { cx: fmt(j.head[0]), cy: fmt(j.head[1]), r: L.head, fill: COLORS.body }, body);
        var ear = polar(j.head, 3, j.headDeg - 90);
        el('ellipse', { cx: fmt(ear[0]), cy: fmt(ear[1]), rx: 3, ry: 4.2, fill: COLORS.line,
            transform: 'rotate(' + fmt(j.headDeg) + ' ' + fmt(ear[0]) + ' ' + fmt(ear[1]) + ')' }, body);
        // Arm on the near side, in front of the torso
        part(limbPath(segs.upper));
        part(limbPath(segs.fore));
        muscles(LAYERS.arm);
        el('circle', { cx: fmt(j.wrist[0]), cy: fmt(j.wrist[1]), r: 6, fill: COLORS.body }, body);

        if (showSkeleton) drawSkeleton(this.skeleton, j, measureJoints);
    };

    function drawProps(key, j, back, front) {
        var metal = COLORS.metal;
        // Plates are drawn behind the figure so they never hide a working muscle; the bar end stays in front
        function plate(c, r) {
            el('circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: r, fill: '#1A1F27', stroke: metal, 'stroke-width': 2.2 }, back);
            el('circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: r * 0.62, fill: 'none', stroke: metal, 'stroke-opacity': 0.35, 'stroke-width': 1 }, back);
            el('circle', { cx: fmt(c[0]), cy: fmt(c[1]), r: 4.5, fill: metal }, front);
        }
        if (key === 'squat') {
            plate(j.bar, 23);
        } else if (key === 'bench') {
            // Rack uprights behind the head, then the bench
            el('rect', { x: 176, y: 128, width: 7, height: GROUND - 128, rx: 2, fill: COLORS.prop, stroke: COLORS.propEdge }, back);
            el('rect', { x: 170, y: 150, width: 18, height: 5, rx: 2, fill: COLORS.propEdge }, back);
            el('rect', { x: 162, y: 252, width: 160, height: 11, rx: 4, fill: COLORS.prop, stroke: COLORS.propEdge }, back);
            el('rect', { x: 178, y: 263, width: 8, height: GROUND - 263, fill: COLORS.prop, stroke: COLORS.propEdge }, back);
            el('rect', { x: 298, y: 263, width: 8, height: GROUND - 263, fill: COLORS.prop, stroke: COLORS.propEdge }, back);
            plate(j.bar, 23);
        } else if (key === 'deadlift') {
            plate(j.bar, DEADLIFT_PLATE);
        } else if (key === 'pullUps') {
            el('rect', { x: 298, y: j.bar[1] - 16, width: 9, height: GROUND - j.bar[1] + 16, rx: 2, fill: COLORS.prop, stroke: COLORS.propEdge }, back);
            el('rect', { x: j.bar[0], y: j.bar[1] - 3, width: 300 - j.bar[0], height: 6, fill: COLORS.propEdge }, back);
            el('circle', { cx: j.bar[0], cy: j.bar[1], r: 5.5, fill: metal }, front);
        } else if (key === 'situps') {
            el('rect', { x: 112, y: GROUND - 5, width: 250, height: 6, rx: 3, fill: COLORS.prop, stroke: COLORS.propEdge }, back);
        }
    }

    // The same landmarks and lines the live tracker draws, with the angle it measures
    function drawSkeleton(g, j, measure) {
        var lines = [['shoulder', 'elbow'], ['elbow', 'wrist'], ['shoulder', 'hip'], ['hip', 'knee'], ['knee', 'ankle'], ['ankle', 'heel'], ['heel', 'toe'], ['ankle', 'toe']];
        lines.forEach(function (pair) {
            var a = j[pair[0]], b = j[pair[1]];
            el('line', { x1: fmt(a[0]), y1: fmt(a[1]), x2: fmt(b[0]), y2: fmt(b[1]), stroke: COLORS.primary, 'stroke-width': 3, 'stroke-linecap': 'round', opacity: 0.9 }, g);
        });
        ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle', 'heel', 'toe'].forEach(function (k) {
            el('circle', { cx: fmt(j[k][0]), cy: fmt(j[k][1]), r: 3.6, fill: COLORS.secondary }, g);
        });
        el('circle', { cx: fmt(j.head[0]), cy: fmt(j.head[1]), r: 3.6, fill: COLORS.secondary }, g);
        if (!measure) return;
        var a = j[measure[0]], b = j[measure[1]], c = j[measure[2]];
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
        this.time = 0;
        this.speed = 1;
        this.playing = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        this.showSkeleton = false;
        this.acts = {};
        this.reps = 0;
        this.stage = null;
        this.last = null;
        this.phaseIndex = -1;
    }

    Guide.prototype.select = function (key, focusTab) {
        var ex = EXERCISES[key];
        if (!ex) return;
        var self = this, root = this.root;
        this.key = key;
        this.ex = ex;
        this.time = 0;
        this.acts = {};
        this.reps = 0;
        this.stage = null;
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
        this.frame();
        root.querySelector('[data-guide-name]').textContent = ex.name;
        root.querySelector('[data-guide-equipment]').textContent = ex.equipment;
        root.querySelector('[data-guide-summary]').textContent = ex.summary;
        this.model.svg.setAttribute('aria-label', 'Animated figure performing a ' + ex.name.toLowerCase() +
            ', with the working muscles highlighted: ' + ex.muscles.map(function (m) { return (m[5] || MUSCLE_NAMES[m[0]]).toLowerCase(); }).join(', ') + '.');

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
        var link = root.querySelector('[data-guide-tracker]');
        link.href = '../exercises/' + ex.tracker;
        link.querySelector('span').textContent = ex.trackerLabel;
        root.querySelector('[data-guide-reps]').textContent = '0';

        if (history.replaceState) history.replaceState(null, '', '#' + key);
        this.render(0);
    };

    // Square on phones, wider on larger screens (matches the stage's CSS aspect ratio)
    Guide.prototype.frame = function () {
        var phone = window.matchMedia('(max-width: 599px)').matches;
        this.model.svg.setAttribute('viewBox', frameFor(this.key, phone ? 1 : 480 / 340).join(' '));
    };

    Guide.prototype.setHighlight = function (id) {
        this.model.highlight = id;
        this.root.querySelectorAll('.muscle-row').forEach(function (row) {
            row.classList.toggle('is-highlighted', row.getAttribute('data-muscle') === id);
        });
        if (!this.playing) this.render(0);
    };

    Guide.prototype.render = function (dt) {
        var ex = this.ex, self = this;
        var s = sample(ex, this.time);
        var joints = POSES[this.key](s.m);
        var eff = effort(s.phase);

        // Muscle activation, eased so phase changes fade rather than jump
        var smoothing = dt > 0 ? 1 - Math.exp(-dt / 0.18) : 1;
        ex.muscles.forEach(function (m) {
            var target = m[2] * (m[3] ? 0.35 + 0.45 * eff : eff);
            var prev = self.acts[m[0]];
            self.acts[m[0]] = prev === undefined ? target : prev + (target - prev) * smoothing;
        });

        var measure = ex.measure;
        this.model.draw(this.key, joints, this.acts, this.roles, this.showSkeleton, measure.joints);

        // Live readouts
        var root = this.root;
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

        // What the tracker would see: the same angle, and its rep rules applied to the demo
        var angle = jointAngle(joints[measure.joints[0]], joints[measure.joints[1]], joints[measure.joints[2]]);
        root.querySelector('[data-guide-angle]').textContent = Math.round(angle) + '°';
        root.querySelector('[data-guide-angle-bar]').style.width = clamp(angle / 180 * 100, 0, 100) + '%';
        var armed = measure.arm.below !== undefined ? angle < measure.arm.below : angle > measure.arm.above;
        var counted;
        if (measure.count.chinOverBar) counted = joints.head[1] + L.head * 0.6 < joints.bar[1];
        else counted = measure.count.above !== undefined ? angle > measure.count.above && (this.key !== 'deadlift' ||
            jointAngle(joints.hip, joints.knee, joints.ankle) > 155) : angle < measure.count.below;
        if (armed) this.stage = 'armed';
        else if (counted && this.stage === 'armed') {
            this.stage = 'counted';
            this.reps++;
            root.querySelector('[data-guide-reps]').textContent = String(this.reps);
        }
        var state = root.querySelector('[data-guide-state]');
        var text = this.stage === 'armed' ? 'Armed' : this.stage === 'counted' ? 'Rep counted' : 'Waiting for the start position';
        if (state.textContent !== text) {
            state.textContent = text;
            state.className = 'guide-measure__state' + (this.stage ? ' is-' + this.stage : '');
        }
        this.lastSample = s;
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
        if (!root) return;
        var guide = new Guide(root);
        var tabs = Array.prototype.slice.call(root.querySelectorAll('[data-guide-tab]'));
        tabs.forEach(function (tab, i) {
            tab.addEventListener('click', function () { guide.select(tab.getAttribute('data-guide-tab')); });
            tab.addEventListener('keydown', function (e) {
                var next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : null;
                if (next === null) return;
                e.preventDefault();
                guide.select(tabs[(next + tabs.length) % tabs.length].getAttribute('data-guide-tab'), true);
            });
        });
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
        guide.select(EXERCISES[start] ? start : ORDER[0]);
        guide.setPlaying(guide.playing);
        window.matchMedia('(max-width: 599px)').addEventListener('change', function () { guide.frame(); });
        window.addEventListener('hashchange', function () {
            var key = location.hash.replace('#', '');
            if (EXERCISES[key] && key !== guide.key) guide.select(key);
        });
        guide.loop();
        // For tests and screenshots: pose any exercise at a given movement position
        window.__guide = guide;
        window.__guidePoses = POSES;
        window.__guideFrame = function (key, m, skeleton) {
            if (guide.key !== key) guide.select(key);
            guide.setPlaying(false);
            guide.showSkeleton = !!skeleton;
            var acts = {};
            guide.ex.muscles.forEach(function (mm) { acts[mm[0]] = mm[2]; });
            guide.model.draw(key, POSES[key](m), acts, guide.roles, guide.showSkeleton, guide.ex.measure.joints);
        };
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
