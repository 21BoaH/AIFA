/* The exercises shown on the guides page, registered with the engine in guides.js.
 *
 * Each exercise gives:
 *   pose(m)       joint positions for a movement position m (side view, or front view with view: 'front')
 *   props(j, p)   the equipment, drawn with the Props helpers
 *   timeline      phases {label, kind: concentric | eccentric | hold, to, dur, effort?, from?}; the animation eases
 *                 m from one phase's `to` to the next
 *   muscles       [id, role, weight, steady, what it does, name?]; steady muscles brace the body throughout
 *   measure       what the live tracker reads and its rules: arm(j, v) and count(j, v) for reps, step() for
 *                 multi-stage movements, or timed with holding(j, v)
 *
 * Coordinates are SVG units (about 1.4 per cm). Directions are degrees: 0 up, 90 forward, 180 down, 270 back.
 * The figure faces right; in a side view we see its left side, so the near arm and leg are the left ones.
 */
(function () {
    'use strict';
    var K = window.GuideKit;
    if (!K) return;
    var GROUND = K.GROUND, L = K.L, polar = K.polar, lerp = K.lerp, lerpP = K.lerpP, smooth = K.smooth, clamp = K.clamp,
        unit = K.unit, dirOf = K.dirOf, ik = K.ik, foreshorten = K.foreshorten, angle = K.jointAngle, blendPoses = K.blendPoses,
        segment = K.segment, at = K.at;

    var FOOT_Y = GROUND - 9;            // ankle height, standing on the floor
    var ARM = L.upper + L.fore;
    var LEG = L.thigh + L.shank;
    var EDGE = '#3A4250';

    /* ------------------------------------------------------------------ pose helpers */
    function legFromAnkle(ankle, shank, thigh) {
        var knee = polar(ankle, L.shank, shank);
        return { ankle: ankle, knee: knee, hip: polar(knee, L.thigh, thigh) };
    }
    // Shoulders, neck and head from the hip, for a torso direction and head direction
    function torso(j, torsoDeg, headDeg) {
        j.shoulder = polar(j.hip, L.torso, torsoDeg);
        j.neckBase = polar(j.shoulder, 3, torsoDeg);
        j.headDeg = headDeg === undefined ? torsoDeg : headDeg;
        j.head = polar(j.neckBase, L.neck + 4, j.headDeg);
        return j;
    }
    // Head and neck for a shoulder found some other way
    function headFrom(j, torsoDeg, headDeg) {
        j.neckBase = polar(j.shoulder, 3, torsoDeg);
        j.headDeg = headDeg;
        j.head = polar(j.neckBase, L.neck + 4, headDeg);
        return j;
    }
    // Heel behind the ankle and toes in front, flat on the ground under it
    function feet(j, dir, ground) {
        var g = ground === undefined ? GROUND : ground;
        dir = dir || 1;
        j.heel = [j.ankle[0] - L.heel * dir, g - 3];
        j.toe = [j.ankle[0] + L.foot * dir, g - 2];
        return j;
    }
    // A foot in the air or tilted: sole along foot direction deg, toes pointing that way
    function footAt(ankle, deg) {
        return { heel: polar(polar(ankle, L.heel, deg + 180), 6, deg + 90), toe: polar(polar(ankle, L.foot, deg), 7, deg + 90) };
    }
    function armAngles(j, upperDeg, foreDeg, upperLen, foreLen) {
        j.elbow = polar(j.shoulder, upperLen || L.upper, upperDeg);
        j.wrist = polar(j.elbow, foreLen || L.fore, foreDeg);
        return j;
    }
    // Hands to a point; sign picks which way the elbow bends (+1 bends back, behind the shoulder-hand line)
    function reach(j, wrist, sign, k) {
        j.wrist = wrist;
        var e = ik(j.shoulder, wrist, L.upper, L.fore, sign);
        j.elbow = k ? foreshorten(e, j.shoulder, wrist, k) : e;
        return j;
    }
    function knee(hip, ankle) { return ik(hip, ankle, L.thigh, L.shank, -1); }   // knees always bend forward
    function standingLegs(x) { return legFromAnkle([x, FOOT_Y], 0, 0); }
    function shade(j, w) { j.shadow = [j.ankle[0] + 8, w || 44]; return j; }
    function torsoPoint(j, t, off) { return at(segment(j.hip, j.shoulder, 0, 0, true), t, off); }

    // Front view: the figure faces the viewer. "L" joints are the figure's left, on the right of the screen.
    // o: pelvis, lean (torso direction), len (projected torso length), twist (degrees), shrug (shoulder lift),
    //    ankles {L, R}, knees {L, R} (optional), headTilt
    function frontBody(o) {
        var j = { view: 'front', pelvis: o.pelvis };
        var td = o.lean || 0, len = o.len || 77, scale = Math.cos((o.twist || 0) * Math.PI / 180);
        j.neck = polar(o.pelvis, len, td);
        if (o.neckShift) j.neck = [j.neck[0] + o.neckShift, j.neck[1]];
        if (o.twist) j.torsoScale = scale;
        var u = unit(o.pelvis, j.neck), r = [-u[1], u[0]], base = lerpP(o.pelvis, j.neck, 0.93);
        var half = 23 * scale, lift = o.shrug || 0;
        j.shoulderL = [base[0] + r[0] * half + u[0] * lift, base[1] + r[1] * half + u[1] * lift];
        j.shoulderR = [base[0] - r[0] * half + u[0] * lift, base[1] - r[1] * half + u[1] * lift];
        j.head = polar(j.neck, L.neck + L.head - 5, dirOf(o.pelvis, j.neck) + (o.headTilt || 0));
        if (o.headShift) j.head = [j.head[0] + o.headShift, j.head[1]];
        j.hipL = [o.pelvis[0] + r[0] * 12, o.pelvis[1] + r[1] * 12];
        j.hipR = [o.pelvis[0] - r[0] * 12, o.pelvis[1] - r[1] * 12];
        j.ankleL = o.ankles.L;
        j.ankleR = o.ankles.R;
        j.kneeL = o.knees ? o.knees.L : lerpP(j.hipL, j.ankleL, L.thigh / LEG);
        j.kneeR = o.knees ? o.knees.R : lerpP(j.hipR, j.ankleR, L.thigh / LEG);
        return j;
    }
    // Arm angles are given for the left arm (right of the screen); the right arm mirrors them
    function frontArm(j, side, upperDeg, foreDeg, upperLen, foreLen) {
        var mirror = side === 'R';
        var up = mirror ? 360 - upperDeg : upperDeg, fore = mirror ? 360 - foreDeg : foreDeg;
        j['elbow' + side] = polar(j['shoulder' + side], upperLen || L.upper, up);
        j['wrist' + side] = polar(j['elbow' + side], foreLen || L.fore, fore);
    }
    function frontArms(j, upperDeg, foreDeg, upperLen, foreLen) {
        frontArm(j, 'L', upperDeg, foreDeg, upperLen, foreLen);
        frontArm(j, 'R', upperDeg, foreDeg, upperLen, foreLen);
        return j;
    }
    function shoulderWidth(j) { return Math.hypot(j.shoulderL[0] - j.shoulderR[0], j.shoulderL[1] - j.shoulderR[1]); }

    // Rules shared by many trackers
    function below(n) { return function (j, v) { return v < n; }; }
    function above(n) { return function (j, v) { return v > n; }; }
    function tilt(j) { return Math.abs(dirOf(j.hip, j.shoulder)); }     // torso from vertical: 0 upright, 90 flat
    function percent(v) { return Math.round(v * 100) + '%'; }

    var D = K.define;

    /* ================================================================== CHEST & SHOULDERS */
    D('bench', {
        name: 'Bench Press', equipment: 'Barbell · flat bench', tracker: 'bench_press_web.html',
        summary: 'Lower the bar to your chest under control and press it back up to straight arms.',
        timeline: [
            { label: 'Lock out', kind: 'hold', to: 0, dur: 0.7, effort: 0.2 },
            { label: 'Lower to the chest', kind: 'eccentric', to: 1, dur: 1.6 },
            { label: 'Touch', kind: 'hold', to: 1, dur: 0.3, effort: 0.65 },
            { label: 'Press up', kind: 'concentric', to: 0, dur: 1.2 }
        ],
        pose: function (m) {
            var j = torso({ hip: [284, 237] }, 272, 270);
            j.ankle = [354, FOOT_Y];
            j.knee = knee(j.hip, j.ankle);
            feet(j, 1);
            // The bar comes down to the lower chest and presses back up over the shoulders (a slight J-curve)
            var top = [j.shoulder[0] + 2, j.shoulder[1] - ARM + 1];
            var chest = [j.shoulder[0] + 19, j.shoulder[1] - 20];
            j.bar = [lerp(top[0], chest[0], Math.pow(m, 1.4)), lerp(top[1], chest[1], m)];
            return reach(j, j.bar, 1, 0.8);
        },
        props: function (j, p) {
            p.rect(176, 128, 7, GROUND - 128, { rx: 2 });
            p.rect(170, 150, 18, 5, { rx: 2, fill: EDGE });
            p.bench(162, 322, 252);
            p.plate(j.bar, 23);
        },
        muscles: [
            ['chest', 'primary', 1, false, 'Drive the arms up and together'],
            ['triceps', 'primary', 0.85, false, 'Straighten the elbows to lock out'],
            ['delts', 'primary', 0.75, false, 'Front of the shoulders help press', 'Front delts'],
            ['lats', 'secondary', 0.35, true, 'Keep the shoulders stable on the bench'],
            ['forearms', 'secondary', 0.35, true, 'Grip and stack the wrists over the elbows']
        ],
        measure: { label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'], arm: below(90), count: above(160),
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
    });

    D('shoulderPress', {
        name: 'Shoulder Press', equipment: 'Dumbbells · standing', tracker: 'shoulderPress_web.html',
        summary: 'Press the weights from your shoulders to straight arms overhead, then lower them back under control.',
        timeline: [
            { label: 'Weights at the shoulders', kind: 'hold', to: 0, dur: 0.7, effort: 0.3 },
            { label: 'Press overhead', kind: 'concentric', to: 1, dur: 1.2 },
            { label: 'Lock out', kind: 'hold', to: 1, dur: 0.4, effort: 0.45 },
            { label: 'Lower to the shoulders', kind: 'eccentric', to: 0, dur: 1.6 }
        ],
        pose: function (m) {
            var j = feet(standingLegs(236), 1);
            torso(j, lerp(1, -2, m), lerp(2, -3, m));
            // At the bottom the elbows point out to the sides and a little forward, so from the side the upper arm
            // looks short; it lengthens as it rises overhead
            armAngles(j, lerp(140, -4, m), lerp(5, -2, m), lerp(28, L.upper, m), L.fore);
            return shade(j);
        },
        props: function (j, p) { p.dumbbell(j.wrist, true); },
        muscles: [
            ['delts', 'primary', 1, false, 'Lift the arms overhead', 'Shoulders (front and side delts)'],
            ['triceps', 'primary', 0.85, false, 'Straighten the elbows at the top'],
            ['traps', 'secondary', 0.5, false, 'Rotate the shoulder blades up as the arms rise'],
            ['chest', 'secondary', 0.3, false, 'Upper chest helps start the press', 'Upper chest'],
            ['abs', 'secondary', 0.5, true, 'Brace so you don’t lean back', 'Core']
        ],
        measure: {
            label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'],
            arm: function (j, v) { return v < 100 && j.wrist[1] < j.elbow[1]; },
            count: function (j, v) {
                return v > 150 && j.shoulder[1] - j.elbow[1] > 0.5 * Math.hypot(j.elbow[0] - j.shoulder[0], j.elbow[1] - j.shoulder[1]) && j.wrist[1] < j.head[1];
            },
            rule: 'A rep arms with the weights racked at your shoulders (elbows bent past 100°, hands above the elbows) and counts at lockout: elbows past 150° with your hands above your head.'
        },
        steps: [
            'Stand tall with your feet hip-width apart and the dumbbells at shoulder height, palms facing forward.',
            'Brace your core and squeeze your glutes so your lower back doesn’t arch.',
            'Press the weights straight up until your arms are straight overhead, biceps by your ears.',
            'Lower them back to your shoulders under control.'
        ],
        mistakes: [
            ['Leaning back', 'the tracker flags it as KEEP YOUR TORSO UPRIGHT.'],
            ['Stopping short of lockout', 'straighten your arms fully overhead.'],
            ['Pressing out in front', 'the weights finish over your shoulders, not your face.'],
            ['Using your legs', 'a push press is a different lift; keep your knees still.']
        ],
        camera: 'Face the camera, starting with the weights at your shoulders.'
    });

    D('lateralRaise', {
        name: 'Lateral Raise', equipment: 'Dumbbells · standing', tracker: 'lateralRaise_web.html', view: 'front',
        summary: 'Raise the weights out to your sides until your arms are level with your shoulders, then lower them slowly.',
        timeline: [
            { label: 'Arms by your sides', kind: 'hold', to: 0, dur: 0.6, effort: 0.1 },
            { label: 'Raise to the sides', kind: 'concentric', to: 1, dur: 1.1 },
            { label: 'Shoulder height', kind: 'hold', to: 1, dur: 0.4, effort: 0.8 },
            { label: 'Lower slowly', kind: 'eccentric', to: 0, dur: 1.6 }
        ],
        pose: function (m) {
            var j = frontBody({ pelvis: [240, 187], ankles: { L: [252, FOOT_Y], R: [228, FOOT_Y] } });
            // A soft bend in the elbows, leading with them; the hands stay just below elbow height
            frontArms(j, lerp(170, 94, m), lerp(166, 102, m));
            j.shadow = [240, 40];
            return j;
        },
        props: function (j, p) { p.dumbbell(j.wristL, true); p.dumbbell(j.wristR, true); },
        muscles: [
            ['delts', 'primary', 1, false, 'Side delts lift the arms out to the sides', 'Side delts'],
            ['traps', 'secondary', 0.5, false, 'Upper traps help near the top'],
            ['forearms', 'secondary', 0.3, true, 'Hold the dumbbells'],
            ['abs', 'secondary', 0.35, true, 'Keep the torso still', 'Core']
        ],
        measure: {
            label: 'Arm raise',
            read: function (j) { return (angle(j.hipL, j.shoulderL, j.elbowL) + angle(j.hipR, j.shoulderR, j.elbowR)) / 2; },
            points: function (j) { return [j.hipL, j.shoulderL, j.elbowL]; },
            arm: below(35), count: above(75),
            rule: 'The tracker averages both arms’ hip–shoulder–elbow angle. A rep arms with your arms by your sides (under 35°) and counts at shoulder height (over 75°).'
        },
        steps: [
            'Stand tall with a dumbbell in each hand by your sides, elbows slightly bent.',
            'Raise your arms out to the sides, leading with your elbows.',
            'Stop when your arms are level with your shoulders, hands no higher than your elbows.',
            'Lower slowly back to your sides.'
        ],
        mistakes: [
            ['Swinging the weights up', 'use a weight you can lift slowly.'],
            ['Shrugging', 'keep your shoulders down, away from your ears.'],
            ['Bending the elbows a lot', 'the tracker flags it as KEEP YOUR ARMS NEARLY STRAIGHT.'],
            ['Leaning to one side', 'the tracker flags it as KEEP YOUR TORSO UPRIGHT.']
        ],
        camera: 'Face the camera with your arms by your sides to start.'
    });

    D('pushUps', {
        name: 'Push-Up', equipment: 'Bodyweight', tracker: 'pushUps_web.html',
        summary: 'Lower your chest to the floor with your body in a straight line, then push back up to straight arms.',
        timeline: [
            { label: 'Top, arms straight', kind: 'hold', to: 0, dur: 0.6, effort: 0.3 },
            { label: 'Lower', kind: 'eccentric', to: 1, dur: 1.4 },
            { label: 'Chest near the floor', kind: 'hold', to: 1, dur: 0.3, effort: 0.7 },
            { label: 'Push up', kind: 'concentric', to: 0, dur: 1.1 }
        ],
        pose: function (m) {
            // The body pivots on the toes as one straight line; the hands stay planted under the shoulders
            var toe = [118, GROUND - 2];
            var ankle = polar(toe, L.foot * 0.85, 325);
            var body = LEG + L.torso;
            var topY = GROUND - 6 - ARM + 0.6, botY = GROUND - 40;
            function shoulderAt(y) { var dy = ankle[1] - y; return [ankle[0] + Math.sqrt(body * body - dy * dy), y]; }
            var hand = [shoulderAt(topY)[0] + 2, GROUND - 6];
            var s = shoulderAt(lerp(topY, botY, m));
            var u = unit(ankle, s);
            var j = { ankle: ankle, toe: toe, heel: polar(ankle, L.heel, 325) };
            j.knee = [ankle[0] + u[0] * L.shank, ankle[1] + u[1] * L.shank];
            j.hip = [ankle[0] + u[0] * LEG, ankle[1] + u[1] * LEG];
            j.shoulder = s;
            var td = dirOf(j.hip, j.shoulder);
            headFrom(j, td, td - 8);
            reach(j, hand, 1, 0.8);
            j.shadow = [lerp(ankle[0], s[0], 0.5), 96];
            return j;
        },
        muscles: [
            ['chest', 'primary', 1, false, 'Push the body away from the floor'],
            ['triceps', 'primary', 0.85, false, 'Straighten the elbows'],
            ['delts', 'primary', 0.65, false, 'Front of the shoulders help push', 'Front delts'],
            ['abs', 'secondary', 0.55, true, 'Hold the body in a straight plank', 'Core'],
            ['glutes', 'secondary', 0.35, true, 'Stop the hips sagging']
        ],
        measure: { label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'], arm: below(90), count: above(160),
            rule: 'In a push-up position (body tilted forward, feet near hip height), a rep arms when the elbows bend past 90° and counts when they straighten past 160°.' },
        steps: [
            'Start in a high plank: hands under your shoulders, body straight from head to heels.',
            'Brace your core and squeeze your glutes.',
            'Bend your elbows, about 45° from your sides, and lower your chest towards the floor.',
            'Push the floor away until your arms are straight again.'
        ],
        mistakes: [
            ['Hips sagging or piking', 'the tracker flags it as LOWER YOUR HIPS or LIFT YOUR HIPS.'],
            ['Elbows flared straight out', 'tuck them to about 45°.'],
            ['Half reps', 'go until your elbows pass 90°.'],
            ['Head dropping', 'keep your neck in line with your body.']
        ],
        camera: 'Get into position side-on to the camera with your whole body in frame.'
    });

    D('frontRaise', {
        name: 'Front Raise', equipment: 'Dumbbells · standing', tracker: 'frontRaise_web.html',
        summary: 'Raise the weights in front of you to shoulder height with nearly straight arms, then lower them slowly.',
        timeline: [
            { label: 'Arms down', kind: 'hold', to: 0, dur: 0.6, effort: 0.1 },
            { label: 'Raise in front', kind: 'concentric', to: 1, dur: 1.1 },
            { label: 'Shoulder height', kind: 'hold', to: 1, dur: 0.4, effort: 0.8 },
            { label: 'Lower slowly', kind: 'eccentric', to: 0, dur: 1.6 }
        ],
        pose: function (m) {
            var j = feet(standingLegs(236), 1);
            torso(j, 1, 2);
            armAngles(j, lerp(168, 88, m), lerp(164, 82, m));
            return shade(j);
        },
        props: function (j, p) { p.dumbbell(j.wrist, true); },
        muscles: [
            ['delts', 'primary', 1, false, 'Front delts lift the arm forward', 'Front delts'],
            ['chest', 'secondary', 0.4, false, 'Upper chest helps lift', 'Upper chest'],
            ['traps', 'secondary', 0.35, false, 'Steady the shoulder blades'],
            ['abs', 'secondary', 0.4, true, 'Stop the body swinging', 'Core'],
            ['lowerBack', 'secondary', 0.35, true, 'Keep you upright']
        ],
        measure: { label: 'Arm raise', joints: ['hip', 'shoulder', 'elbow'], arm: below(35), count: above(80),
            rule: 'The tracker reads the hip–shoulder–elbow angle. A rep arms with your arms down (under 35°) and counts at shoulder height (over 80°).' },
        steps: [
            'Stand tall holding the dumbbells in front of your thighs, palms facing you.',
            'Keep a soft bend in your elbows and brace your core.',
            'Raise the weights in front of you to shoulder height.',
            'Lower them slowly back to your thighs.'
        ],
        mistakes: [
            ['Swinging with the body', 'the tracker flags it as KEEP YOUR TORSO STILL.'],
            ['Bent arms', 'the tracker flags it as KEEP YOUR ARMS NEARLY STRAIGHT.'],
            ['Going too high', 'stop at shoulder height.'],
            ['Dropping the weights', 'lower them as slowly as you lift them.']
        ],
        camera: 'Stand side-on to the camera with your arms straight.'
    });

    D('dips', {
        name: 'Dip', equipment: 'Parallel bars', tracker: 'dips_web.html',
        summary: 'Lower yourself between the bars until your elbows bend past 90°, then press back up to straight arms.',
        timeline: [
            { label: 'Arms locked', kind: 'hold', to: 0, dur: 0.6, effort: 0.3 },
            { label: 'Lower', kind: 'eccentric', to: 1, dur: 1.5 },
            { label: 'Bottom', kind: 'hold', to: 1, dur: 0.3, effort: 0.75 },
            { label: 'Press up', kind: 'concentric', to: 0, dur: 1.1 }
        ],
        pose: function (m) {
            var hand = [240, 175];
            var j = { shoulder: lerpP([hand[0] - 2, hand[1] - ARM + 1], [hand[0] + 6, hand[1] - 52], m) };
            var lean = lerp(6, 22, m);              // lean forward a little as you go down
            j.hip = polar(j.shoulder, L.torso, lean + 180);
            headFrom(j, lean, lean * 0.6);
            reach(j, hand, 1, 0.85);
            // Knees bent, feet crossed behind
            j.knee = polar(j.hip, L.thigh, 172 - lean * 0.3);
            j.ankle = polar(j.knee, L.shank, 245);
            var f = footAt(j.ankle, 178);
            j.heel = f.heel; j.toe = f.toe;
            j.bar = hand;
            return j;
        },
        props: function (j, p) {
            var y = j.bar[1] + 5;
            p.rect(j.bar[0] - 78, y, 120, 7, { rx: 3, fill: EDGE });
            p.rect(j.bar[0] - 70, y + 7, 8, GROUND - y - 7, { rx: 1 });
            p.rect(j.bar[0] + 28, y + 7, 8, GROUND - y - 7, { rx: 1 });
        },
        muscles: [
            ['triceps', 'primary', 1, false, 'Straighten the elbows to press up'],
            ['chest', 'primary', 0.85, false, 'Lower chest pushes the body up', 'Lower chest'],
            ['delts', 'secondary', 0.6, false, 'Front of the shoulders help press', 'Front delts'],
            ['abs', 'secondary', 0.35, true, 'Keep the body from swinging', 'Core']
        ],
        measure: {
            label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'], arm: below(90), count: above(150),
            rule: 'Supported on the bars (hands below the elbows, torso within 45° of upright), a rep arms when the elbows bend past 90° and counts at lockout past 150°.'
        },
        steps: [
            'Grip the bars and press up to straight arms, shoulders down and chest up.',
            'Bend your knees and cross your feet behind you.',
            'Lower yourself by bending your elbows, leaning forward slightly, until they pass 90°.',
            'Press back up until your arms are straight.'
        ],
        mistakes: [
            ['Going too deep', 'stop a little past 90° if your shoulders complain.'],
            ['Shrugging', 'keep your shoulders away from your ears.'],
            ['Swinging the legs', 'keep them still behind you.'],
            ['Half reps', 'the elbows have to pass 90° to count.']
        ],
        camera: 'Get on the bars side-on to the camera with your upper body and arms in frame.'
    });

    D('shrugs', {
        name: 'Shrug', equipment: 'Dumbbells · standing', tracker: 'shrugs_web.html', view: 'front',
        summary: 'With straight arms, lift your shoulders straight up towards your ears, hold, then lower them all the way.',
        timeline: [
            { label: 'Shoulders down', kind: 'hold', to: 0, dur: 0.8, effort: 0.25 },
            { label: 'Shrug up', kind: 'concentric', to: 1, dur: 0.8 },
            { label: 'Squeeze', kind: 'hold', to: 1, dur: 0.6, effort: 0.9 },
            { label: 'Lower', kind: 'eccentric', to: 0, dur: 1.1 }
        ],
        pose: function (m) {
            var lift = 12 * m;
            var j = frontBody({ pelvis: [240, 187], shrug: lift, ankles: { L: [252, FOOT_Y], R: [228, FOOT_Y] } });
            frontArms(j, 176, 177);
            j.lift = lift / shoulderWidth(j);       // shoulder lift, in shoulder widths
            j.shadow = [240, 40];
            return j;
        },
        props: function (j, p) { p.dumbbell(j.wristL, true); p.dumbbell(j.wristR, true); },
        muscles: [
            ['traps', 'primary', 1, false, 'Lift the shoulders', 'Upper traps'],
            ['forearms', 'secondary', 0.6, true, 'Hold the weights'],
            ['delts', 'secondary', 0.25, true, 'Keep the shoulders packed'],
            ['abs', 'secondary', 0.3, true, 'Keep you upright', 'Core']
        ],
        measure: {
            label: 'Shoulder lift', read: function (j) { return j.lift; }, text: percent, frac: function (v) { return clamp(v / 0.25, 0, 1); },
            arm: below(0.04), count: above(0.1),
            rule: 'Stand still at the start so the tracker learns your resting shoulder height. A rep counts when your shoulders rise more than 10% of your shoulder width above it, after coming back down within 4%.'
        },
        steps: [
            'Stand tall with a dumbbell in each hand at your sides, arms straight.',
            'Lift your shoulders straight up towards your ears.',
            'Hold the squeeze for a moment at the top.',
            'Lower your shoulders all the way back down.'
        ],
        mistakes: [
            ['Bending the elbows', 'the tracker flags it as KEEP YOUR ARMS STRAIGHT.'],
            ['Rolling the shoulders', 'move straight up and down.'],
            ['Pushing the head forward', 'keep your chin level.'],
            ['Tiny reps', 'lift high and lower all the way.']
        ],
        camera: 'Face the camera with your shoulders and hips in frame, and stand still at Start to calibrate.'
    });

    /* ================================================================== BACK */
    D('pullUps', {
        name: 'Pull-Up', equipment: 'Pull-up bar · overhand grip', tracker: 'pullUps_web.html',
        summary: 'Pull yourself up from a dead hang until your chin clears the bar, then lower all the way down.',
        timeline: [
            { label: 'Dead hang', kind: 'hold', to: 0, dur: 0.7, effort: 0.25 },
            { label: 'Pull up', kind: 'concentric', to: 1, dur: 1.3 },
            { label: 'Chin over the bar', kind: 'hold', to: 1, dur: 0.4, effort: 0.75 },
            { label: 'Lower slowly', kind: 'eccentric', to: 0, dur: 1.7 }
        ],
        pose: function (m) {
            var bar = [240, 26];
            var j = { bar: bar };
            j.shoulder = lerpP([bar[0] - 4, bar[1] + 92], [bar[0] - 15, bar[1] + 13], m);
            reach(j, [bar[0] - 1, bar[1] + 3], 1, 0.5);
            var lean = lerp(2, 12, m);          // hips drift forward as the chest rises to the bar
            j.hip = polar(j.shoulder, L.torso, 180 - lean);
            headFrom(j, 360 - lean, lerp(-4, -22, m));   // chin up and over the bar at the top
            // Legs hang with the knees a little bent, feet together
            j.knee = polar(j.hip, L.thigh, 180 - lean + lerp(4, 14, m));
            j.ankle = polar(j.knee, L.shank, 180 - lean + lerp(28, 40, m));
            j.heel = polar(j.ankle, L.heel, 360 - lean + 30);
            j.toe = polar(j.ankle, L.foot * 0.9, 180 - lean + 62);
            return j;
        },
        props: function (j, p) {
            p.rect(298, j.bar[1] - 16, 9, GROUND - j.bar[1] + 16, { rx: 2 });
            p.rect(j.bar[0], j.bar[1] - 3, 300 - j.bar[0], 6, { rx: 0, fill: EDGE });
            p.circle(j.bar, 5.5, { front: true });
        },
        muscles: [
            ['lats', 'primary', 1, false, 'Pull the elbows down to the ribs'],
            ['biceps', 'primary', 0.8, false, 'Bend the elbows'],
            ['upperBack', 'primary', 0.7, false, 'Squeeze the shoulder blades down and back'],
            ['delts', 'secondary', 0.45, false, 'Back of the shoulders help pull', 'Rear delts'],
            ['forearms', 'secondary', 0.65, true, 'Hang on to the bar'],
            ['abs', 'secondary', 0.4, true, 'Stop the body swinging', 'Core']
        ],
        measure: {
            label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'], arm: above(150),
            count: function (j) { return j.head[1] + L.head * 0.6 < j.bar[1]; },
            rule: 'A rep arms at a dead hang (elbows straighter than 150°) and counts once your head rises above your hands.'
        },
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
    });

    D('latPullDown', {
        name: 'Lat Pulldown', equipment: 'Cable machine · wide bar', tracker: 'latPullDown_web.html', view: 'front',
        summary: 'Sitting tall, pull the bar down to your upper chest by driving your elbows down, then let it rise slowly.',
        timeline: [
            { label: 'Arms up, stretched', kind: 'hold', to: 0, dur: 0.6, effort: 0.3 },
            { label: 'Pull down', kind: 'concentric', to: 1, dur: 1.1 },
            { label: 'Bar at the chest', kind: 'hold', to: 1, dur: 0.4, effort: 0.85 },
            { label: 'Let it rise', kind: 'eccentric', to: 0, dur: 1.6 }
        ],
        pose: function (m) {
            var pelvis = [240, GROUND - 64];
            var j = frontBody({
                pelvis: pelvis, len: 74,
                ankles: { L: [266, FOOT_Y], R: [214, FOOT_Y] },
                knees: { L: [264, GROUND - 58], R: [216, GROUND - 58] }
            });
            j.legsFront = true;
            // Elbows sweep down and out to the sides; at the bottom they are back behind the body, so the
            // forearms point towards the camera and look short
            frontArms(j, lerp(22, 160, m), lerp(12, 14, m), lerp(L.upper, 38, m), lerp(L.fore, 28, smooth(m)));
            return j;
        },
        props: function (j, p) {
            var x = j.pelvis[0], top = 46;
            p.rect(x - 7, top, 14, GROUND - top, { rx: 2 });
            p.rect(x - 46, top - 6, 92, 9, { rx: 3 });
            p.rect(x - 32, GROUND - 52, 64, 9, { rx: 3 });
            p.rect(x - 5, GROUND - 43, 10, 43, { rx: 1 });
            p.rect(x - 34, j.kneeL[1] - 21, 68, 9, { rx: 4, front: true });
            var mid = lerpP(j.wristL, j.wristR, 0.5);
            p.line([x, top + 3], mid, 1.5, { color: '#8A93A1' });
            p.line([j.wristR[0] - 18, j.wristR[1] + 5], [j.wristL[0] + 18, j.wristL[1] + 5], 4, { color: '#8A93A1', front: true });
        },
        muscles: [
            ['lats', 'primary', 1, false, 'Pull the elbows down to your sides'],
            ['biceps', 'primary', 0.7, false, 'Bend the elbows'],
            ['delts', 'secondary', 0.45, false, 'Back of the shoulders help pull', 'Rear delts'],
            ['forearms', 'secondary', 0.55, true, 'Grip the bar'],
            ['abs', 'secondary', 0.3, true, 'Keep you sitting upright', 'Core']
        ],
        measure: {
            label: 'Hands vs. shoulders',
            read: function (j) { return ((j.wristL[1] + j.wristR[1]) - (j.shoulderL[1] + j.shoulderR[1])) / 2 / shoulderWidth(j); },
            text: function (v) { return Math.abs(v).toFixed(2) + (v < 0 ? ' above' : ' below'); },
            frac: function (v) { return clamp((v + 0.5) / 0.6, 0, 1); },
            arm: below(-0.5), count: above(0.1),
            rule: 'The tracker measures your hands’ height against your shoulders, in shoulder widths. A rep arms with your hands more than half a shoulder width above your shoulders and counts when they come down past 0.1 below.'
        },
        steps: [
            'Sit with your thighs under the pad and grip the bar wider than your shoulders.',
            'Sit tall, chest up, arms fully stretched overhead.',
            'Pull the bar down to your upper chest by driving your elbows down and back.',
            'Let the bar rise slowly until your arms are straight again.'
        ],
        mistakes: [
            ['Leaning far back', 'the tracker flags it as SIT UPRIGHT.'],
            ['Pulling behind the neck', 'bring the bar to the front of your chest.'],
            ['Using momentum', 'pull smoothly and control the way up.'],
            ['Half reps', 'let your arms straighten fully at the top.']
        ],
        camera: 'Sit facing the camera with both arms and shoulders in view.'
    });

    D('barbellRow', {
        name: 'Barbell Row', equipment: 'Barbell · bent over', tracker: 'barbellRow_web.html',
        summary: 'Hinged forward with a flat back, row the bar to your stomach by driving your elbows back, then lower it.',
        timeline: [
            { label: 'Arms straight', kind: 'hold', to: 0, dur: 0.6, effort: 0.35 },
            { label: 'Row', kind: 'concentric', to: 1, dur: 1.0 },
            { label: 'Squeeze', kind: 'hold', to: 1, dur: 0.4, effort: 0.85 },
            { label: 'Lower', kind: 'eccentric', to: 0, dur: 1.4 }
        ],
        pose: function (m) {
            var j = feet(legFromAnkle([224, FOOT_Y], 16, -32), 1);
            var td = 52;
            torso(j, td, td + 18);
            // The bar hangs under the shoulders and is pulled to just under the ribs
            var bottom = polar(j.shoulder, ARM - 0.6, 186);
            var top = torsoPoint(j, 1 - 32 / L.torso, 20);
            reach(j, lerpP(bottom, top, m), 1);
            j.bar = j.wrist;
            return shade(j, 50);
        },
        props: function (j, p) { p.plate(j.bar, 23); },
        muscles: [
            ['lats', 'primary', 1, false, 'Pull the elbows back'],
            ['upperBack', 'primary', 0.9, false, 'Squeeze the shoulder blades together'],
            ['biceps', 'secondary', 0.6, false, 'Bend the elbows'],
            ['delts', 'secondary', 0.55, false, 'Back of the shoulders help pull', 'Rear delts'],
            ['lowerBack', 'secondary', 0.7, true, 'Hold the hinge with a flat back'],
            ['hamstrings', 'secondary', 0.4, true, 'Hold the hips back'],
            ['forearms', 'secondary', 0.5, true, 'Grip the bar']
        ],
        measure: { label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'], arm: above(150), count: below(90),
            rule: 'Hinged forward with a flat back, a rep arms with your arms straight (over 150°) and counts when the bar comes up to your body (elbows under 90°).' },
        steps: [
            'Hold the bar with a shoulder-width overhand grip, knees soft.',
            'Hinge at the hips until your torso is well forward, back flat, the bar hanging under your shoulders.',
            'Row the bar to your lower ribs by driving your elbows back.',
            'Lower it until your arms are straight, without standing up.'
        ],
        mistakes: [
            ['Rounding the back', 'the tracker flags it as KEEP YOUR BACK STRAIGHT.'],
            ['Standing up as you row', 'keep the hinge the same the whole set.'],
            ['Jerking the weight', 'pull smoothly, pause, then lower.'],
            ['Pulling to the chest', 'aim for your lower ribs.']
        ],
        camera: 'Stand side-on to the camera, hinged forward with a flat back.'
    });

    D('deadlift', {
        name: 'Deadlift', equipment: 'Barbell · from the floor', tracker: 'deadlift_web.html',
        summary: 'Push the floor away and drive your hips forward to stand up with the bar, back flat the whole way.',
        timeline: [
            { label: 'Set up', kind: 'hold', to: 1, dur: 0.7, effort: 0.35 },
            { label: 'Lift', kind: 'concentric', to: 0, dur: 1.5 },
            { label: 'Lock out', kind: 'hold', to: 0, dur: 0.6, effort: 0.3 },
            { label: 'Lower', kind: 'eccentric', to: 1, dur: 1.5 }
        ],
        pose: function (m) {
            var ankle = [236, FOOT_Y];
            // Shins stay vertical until the bar is low, so the knees are out of its way
            var j = legFromAnkle(ankle, 11 * Math.pow(m, 2.2), lerp(0, -71, m));
            // The bar moves straight up and down over mid-foot, from the floor (resting on 45 cm plates) to
            // arm's length at lockout. Straight arms reach it from the shoulders, which fixes the torso angle.
            var barX = ankle[0] + 11;
            var standing = polar(ankle, LEG + L.torso, 0);
            var barY = lerp(standing[1] + Math.sqrt(ARM * ARM - 100), GROUND - 32, m);
            j.bar = [barX, barY];
            j.shoulder = hingeShoulder(j.hip, j.bar);
            var td = dirOf(j.hip, j.shoulder);
            headFrom(j, td, td * 0.72);
            j.elbow = lerpP(j.shoulder, j.bar, L.upper / ARM);
            j.wrist = j.bar;
            return shade(feet(j, 1), 46);
        },
        props: function (j, p) { p.plate(j.bar, 32); },
        muscles: [
            ['glutes', 'primary', 1, false, 'Drive the hips forward to stand'],
            ['hamstrings', 'primary', 0.95, false, 'Extend the hips from the hinge'],
            ['lowerBack', 'primary', 0.9, true, 'Keep the back flat under load'],
            ['quads', 'secondary', 0.6, false, 'Push the floor away off the ground'],
            ['lats', 'secondary', 0.5, true, 'Keep the bar close to the legs'],
            ['traps', 'secondary', 0.55, true, 'Hold the shoulders under the load'],
            ['forearms', 'secondary', 0.6, true, 'Grip the bar']
        ],
        measure: {
            label: 'Hip angle', joints: ['shoulder', 'hip', 'knee'], arm: below(90),
            count: function (j, v) { return v > 160 && angle(j.hip, j.knee, j.ankle) > 155; },
            rule: 'A rep arms when the hips hinge past 90° and counts at a full lockout: hips past 160° and knees past 155°.'
        },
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
    });
    // The shoulder that is a torso length from the hip and an arm's length from the bar (straight arms)
    function hingeShoulder(hip, bar) {
        var r = unit(hip, bar);
        var a = (L.torso * L.torso - ARM * ARM + r[2] * r[2]) / (2 * r[2]);
        var h = Math.sqrt(Math.max(0, L.torso * L.torso - a * a));
        return [hip[0] + r[0] * a + r[1] * h, hip[1] + r[1] * a - r[0] * h];
    }

    D('romanianDeadlift', {
        name: 'Romanian Deadlift', equipment: 'Barbell · from standing', tracker: 'romanianDeadlift_web.html',
        summary: 'With soft knees, push your hips back and slide the bar down your legs to mid-shin, then drive your hips forward to stand.',
        timeline: [
            { label: 'Stand tall', kind: 'hold', to: 0, dur: 0.6, effort: 0.25 },
            { label: 'Hinge back', kind: 'eccentric', to: 1, dur: 1.7 },
            { label: 'Stretch', kind: 'hold', to: 1, dur: 0.3, effort: 0.7 },
            { label: 'Hips forward', kind: 'concentric', to: 0, dur: 1.3 }
        ],
        pose: function (m) {
            var ankle = [232, FOOT_Y];
            // Knees bend only a little; the hips travel back. The bar stays over mid-foot, in front of the shins.
            var j = legFromAnkle(ankle, lerp(2, 10, m), lerp(0, -22, m));
            var barX = ankle[0] + 17;
            var stand = polar(polar(ankle, LEG, 0), L.torso, 0);
            var topY = stand[1] + Math.sqrt(ARM * ARM - Math.pow(barX - stand[0], 2)) - 0.5;
            j.bar = [barX, lerp(topY, GROUND - 48, m)];
            j.shoulder = hingeShoulder(j.hip, j.bar);
            var td = dirOf(j.hip, j.shoulder);
            headFrom(j, td, td * 0.7);
            j.elbow = lerpP(j.shoulder, j.bar, L.upper / ARM);
            j.wrist = j.bar;
            return shade(feet(j, 1), 46);
        },
        props: function (j, p) { p.plate(j.bar, 32); },
        muscles: [
            ['hamstrings', 'primary', 1, false, 'Lengthen under load, then pull the hips through'],
            ['glutes', 'primary', 0.9, false, 'Drive the hips forward to stand'],
            ['lowerBack', 'primary', 0.75, true, 'Keep the back flat in the hinge'],
            ['lats', 'secondary', 0.4, true, 'Keep the bar against your legs'],
            ['forearms', 'secondary', 0.55, true, 'Grip the bar']
        ],
        measure: { label: 'Hip angle', joints: ['shoulder', 'hip', 'knee'], arm: below(110), count: above(165),
            rule: 'A rep arms when the hips hinge past 110° and counts when you stand tall again, hips past 165°.' },
        steps: [
            'Stand tall holding the bar at your thighs, feet hip-width apart, knees soft.',
            'Push your hips back and let the bar slide down your thighs, back flat.',
            'Go until you feel a strong stretch in your hamstrings, around mid-shin.',
            'Drive your hips forward to stand tall, squeezing your glutes.'
        ],
        mistakes: [
            ['Squatting it down', 'the tracker flags it as HINGE AT THE HIPS, NOT THE KNEES.'],
            ['Rounding the back', 'the tracker flags it as KEEP YOUR BACK STRAIGHT.'],
            ['Bar drifting forward', 'keep it touching your legs.'],
            ['Leaning back at the top', 'just stand tall.']
        ],
        camera: 'Stand side-on to the camera with your whole body in frame.'
    });

    D('singleArmRow', {
        name: 'Single-Arm Row', equipment: 'Dumbbell · bench', tracker: 'singleArmRow_web.html',
        summary: 'With one hand and knee on a bench and a flat back, row the dumbbell to your hip, then lower it to a full stretch.',
        timeline: [
            { label: 'Arm hanging', kind: 'hold', to: 0, dur: 0.6, effort: 0.3 },
            { label: 'Row to the hip', kind: 'concentric', to: 1, dur: 1.0 },
            { label: 'Squeeze', kind: 'hold', to: 1, dur: 0.4, effort: 0.85 },
            { label: 'Lower', kind: 'eccentric', to: 0, dur: 1.4 }
        ],
        pose: function (m) {
            var benchTop = GROUND - 62;
            // Far knee and far hand on the bench; the near foot on the floor; the near arm rows
            var farKnee = [200, benchTop - 8];
            var j = { hip: [200, benchTop - 8 - L.thigh] };
            var td = 84;
            torso(j, td, 70);
            j.far = { knee: farKnee, ankle: [farKnee[0] - L.shank, benchTop - 7] };
            var farHand = [j.shoulder[0] + 4, benchTop - 5];
            j.farArm = { wrist: farHand, elbow: foreshorten(ik(j.shoulder, farHand, L.upper, L.fore, 1), j.shoulder, farHand, 0.5) };
            j.ankle = [j.hip[0] + 12, FOOT_Y];
            j.knee = knee(j.hip, j.ankle);
            feet(j, 1);
            var bottom = polar(j.shoulder, ARM - 0.6, 182);
            var top = torsoPoint(j, 1 - 40 / L.torso, 18);
            reach(j, lerpP(bottom, top, m), 1);
            return j;
        },
        props: function (j, p) {
            p.bench(108, 300, GROUND - 62);
            p.dumbbell(j.wrist, true);
        },
        muscles: [
            ['lats', 'primary', 1, false, 'Pull the elbow back past the body'],
            ['upperBack', 'primary', 0.8, false, 'Squeeze the shoulder blade back'],
            ['biceps', 'secondary', 0.55, false, 'Bend the elbow'],
            ['delts', 'secondary', 0.5, false, 'Back of the shoulder helps pull', 'Rear delts'],
            ['forearms', 'secondary', 0.5, true, 'Grip the dumbbell'],
            ['obliques', 'secondary', 0.4, true, 'Stop the torso twisting']
        ],
        measure: {
            label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'], arm: above(150),
            count: function (j, v) { return v < 90 && angle(j.hip, j.shoulder, j.elbow) < 55; },
            rule: 'A rep arms with the working arm hanging straight (over 150°) and counts when the dumbbell reaches your hip: elbow under 90° with the upper arm back alongside your torso (within 55°).'
        },
        steps: [
            'Put one knee and the same-side hand on a bench, the other foot on the floor.',
            'Flatten your back and let the dumbbell hang straight under your shoulder.',
            'Row it to your hip by driving your elbow back and up, close to your side.',
            'Lower it to a full stretch, then switch sides after the set.'
        ],
        mistakes: [
            ['Rowing to the chest', 'the tracker flags it as DRIVE YOUR ELBOW BACK.'],
            ['Rounding the back', 'the tracker flags it as KEEP YOUR BACK STRAIGHT.'],
            ['Twisting the torso', 'keep your shoulders square to the bench.'],
            ['Short reps', 'let the arm hang straight at the bottom.']
        ],
        camera: 'Set up side-on, with the working arm closest to the camera.'
    });

    /* ================================================================== ARMS */
    D('bicepsCurl', {
        name: 'Biceps Curl', equipment: 'Dumbbells · alternating', tracker: 'bicepsCurl_web.html',
        summary: 'Keeping your elbows at your sides, curl one dumbbell up to your shoulder and lower it, then the other.',
        timeline: [
            { label: 'Arms straight', kind: 'hold', to: 0, dur: 0.5, effort: 0.1 },
            { label: 'Curl the left arm', kind: 'concentric', to: 1, dur: 0.9 },
            { label: 'Squeeze', kind: 'hold', to: 1, dur: 0.3, effort: 0.8 },
            { label: 'Lower it', kind: 'eccentric', to: 0, dur: 1.2 },
            { label: 'Curl the right arm', kind: 'concentric', to: -1, dur: 0.9 },
            { label: 'Squeeze', kind: 'hold', to: -1, dur: 0.3, effort: 0.8 },
            { label: 'Lower it', kind: 'eccentric', to: 0, dur: 1.2 }
        ],
        pose: function (m) {
            var j = feet(standingLegs(236), 1);
            torso(j, 0, 2);
            function curl(t) { return lerp(176, 26, t); }
            var near = Math.max(m, 0), far = Math.max(-m, 0);
            armAngles(j, 178, curl(near));
            var farElbow = polar(j.shoulder, L.upper, 182);
            j.farArm = { elbow: farElbow, wrist: polar(farElbow, L.fore, curl(far)) };
            j.active = m < 0 ? 'right' : 'left';
            return shade(j);
        },
        props: function (j, p) { p.dumbbell(j.farArm.wrist, false); p.dumbbell(j.wrist, true); },
        muscles: [
            ['biceps', 'primary', 1, false, 'Bend the elbow to lift the weight'],
            ['forearms', 'secondary', 0.6, false, 'Help bend the elbow and grip', 'Forearms (brachioradialis)'],
            ['delts', 'secondary', 0.25, true, 'Hold the upper arm still', 'Front delts'],
            ['abs', 'secondary', 0.3, true, 'Stop you leaning back', 'Core']
        ],
        measure: {
            label: 'Elbow angle',
            points: function (j) { return j.active === 'right' ? [j.shoulder, j.farArm.elbow, j.farArm.wrist] : [j.shoulder, j.elbow, j.wrist]; },
            // Per arm: down when straight (> 150), up when curled (< 60). A left curl then a right curl is one rep.
            step: function (st, j) {
                var left = angle(j.shoulder, j.elbow, j.wrist), right = angle(j.shoulder, j.farArm.elbow, j.farArm.wrist);
                st.next = st.next || 'left';
                if (left > 150) st.left = 'down';
                else if (left < 60 && st.left === 'down') { st.left = 'up'; if (st.next === 'left') st.next = 'right'; }
                if (right > 150) st.right = 'down';
                else if (right < 60 && st.right === 'down') {
                    st.right = 'up';
                    if (st.next === 'right') { st.reps++; st.next = 'left'; st.left = null; st.right = null; st.stage = 'counted'; return 'Rep counted'; }
                }
                if (st.next === 'right') { st.stage = 'armed'; return 'Left done: now the right arm'; }
                if (st.stage === 'counted') return 'Rep counted';
                return 'Curl the left arm';
            },
            rule: 'Each arm counts a curl when it goes from straight (over 150°) to fully curled (under 60°). A left curl followed by a right curl is one rep.'
        },
        steps: [
            'Stand tall with a dumbbell in each hand, arms straight, palms facing forward.',
            'Keep your elbows pinned to your sides.',
            'Curl the left dumbbell up to your shoulder, then lower it all the way.',
            'Do the same with the right arm. That’s one rep.'
        ],
        mistakes: [
            ['Elbows drifting forward', 'the tracker flags it as KEEP YOUR ELBOWS AT YOUR SIDES.'],
            ['Swinging the body', 'the tracker flags it as KEEP YOUR TORSO UPRIGHT.'],
            ['Half reps', 'straighten your arm fully at the bottom.'],
            ['Dropping the weight', 'lower it slower than you lift it.']
        ],
        camera: 'Face the camera with your elbows at your sides: left arm first, then right.'
    });

    D('overheadTricepExtension', {
        name: 'Overhead Tricep Extension', equipment: 'Dumbbell · two hands', tracker: 'overheadTricepExtension_web.html',
        summary: 'With your elbows pointing up, lower the dumbbell behind your head, then straighten your arms to lift it back up.',
        timeline: [
            { label: 'Arms straight up', kind: 'hold', to: 0, dur: 0.6, effort: 0.3 },
            { label: 'Lower behind the head', kind: 'eccentric', to: 1, dur: 1.5 },
            { label: 'Stretch', kind: 'hold', to: 1, dur: 0.3, effort: 0.7 },
            { label: 'Extend', kind: 'concentric', to: 0, dur: 1.1 }
        ],
        pose: function (m) {
            var j = feet(standingLegs(236), 1);
            torso(j, 0, 4);
            armAngles(j, -8, lerp(354, 200, m));
            return shade(j);
        },
        props: function (j, p) { p.dumbbell(j.wrist, false); },
        muscles: [
            ['triceps', 'primary', 1, false, 'Straighten the elbows (the long head works hardest overhead)'],
            ['delts', 'secondary', 0.4, true, 'Hold the arms up'],
            ['forearms', 'secondary', 0.35, true, 'Hold the dumbbell'],
            ['abs', 'secondary', 0.4, true, 'Stop the lower back arching', 'Core']
        ],
        measure: {
            label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'], arm: below(60), count: above(150),
            rule: 'With your elbows above your shoulders, a rep arms when the weight is lowered behind your head (under 60°) and counts at lockout (over 150°).'
        },
        steps: [
            'Stand tall holding one dumbbell with both hands under the top plate.',
            'Press it overhead and point your elbows up, close to your head.',
            'Lower the dumbbell behind your head by bending only your elbows.',
            'Straighten your arms to lift it back up.'
        ],
        mistakes: [
            ['Elbows dropping forward', 'the tracker asks you to RAISE YOUR ELBOWS OVERHEAD.'],
            ['Elbows flaring wide', 'keep them close to your head.'],
            ['Arching the lower back', 'brace your core.'],
            ['Short reps', 'lower until your elbows pass 60°.']
        ],
        camera: 'Stand side-on to the camera with your elbows pointing up.'
    });

    D('tricepKickback', {
        name: 'Tricep Kickback', equipment: 'Dumbbells · hinged', tracker: 'tricepKickback_web.html',
        summary: 'Hinged forward with your upper arms by your sides, straighten your elbows to kick the weights back, then return.',
        timeline: [
            { label: 'Elbows bent', kind: 'hold', to: 0, dur: 0.6, effort: 0.25 },
            { label: 'Kick back', kind: 'concentric', to: 1, dur: 0.9 },
            { label: 'Squeeze', kind: 'hold', to: 1, dur: 0.4, effort: 0.85 },
            { label: 'Return', kind: 'eccentric', to: 0, dur: 1.2 }
        ],
        pose: function (m) {
            var j = feet(legFromAnkle([228, FOOT_Y], 10, -22), 1);
            var td = 60;
            torso(j, td, td + 15);
            armAngles(j, 238, lerp(142, 238, m));
            return shade(j, 48);
        },
        props: function (j, p) { p.dumbbell(j.wrist, true); },
        muscles: [
            ['triceps', 'primary', 1, false, 'Straighten the elbow against gravity'],
            ['delts', 'secondary', 0.45, true, 'Hold the upper arm back by your side', 'Rear delts'],
            ['lowerBack', 'secondary', 0.45, true, 'Hold the hinge'],
            ['forearms', 'secondary', 0.3, true, 'Hold the dumbbell']
        ],
        measure: { label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'], arm: below(90), count: above(150),
            rule: 'Hinged forward (torso at least 30° from upright), a rep arms with the elbow bent past 90° and counts when the arm straightens back past 150°.' },
        steps: [
            'Hinge forward with a flat back, knees soft, a dumbbell in each hand.',
            'Lift your upper arms so they are alongside your torso, elbows bent about 90°.',
            'Straighten your elbows to push the weights back until your arms are straight.',
            'Bend them back to 90°, keeping your upper arms still.'
        ],
        mistakes: [
            ['Upper arm swinging', 'the tracker flags it as KEEP YOUR UPPER ARM BY YOUR SIDE.'],
            ['Standing too upright', 'the tracker asks you to HINGE FORWARD.'],
            ['Swinging the weight', 'pause at the top.'],
            ['Rounding the back', 'keep it flat while you hinge.']
        ],
        camera: 'Hinge forward side-on, with the working arm closest to the camera.'
    });

    D('skullCrushers', {
        name: 'Skull Crusher', equipment: 'EZ bar · flat bench', tracker: 'skullCrushers_web.html',
        summary: 'Lying on a bench with your upper arms pointing up, lower the bar towards your forehead, then straighten your arms.',
        timeline: [
            { label: 'Arms straight', kind: 'hold', to: 0, dur: 0.6, effort: 0.3 },
            { label: 'Lower to the forehead', kind: 'eccentric', to: 1, dur: 1.5 },
            { label: 'Bottom', kind: 'hold', to: 1, dur: 0.3, effort: 0.7 },
            { label: 'Extend', kind: 'concentric', to: 0, dur: 1.1 }
        ],
        pose: function (m) {
            var j = torso({ hip: [284, 237] }, 272, 270);
            j.ankle = [354, FOOT_Y];
            j.knee = knee(j.hip, j.ankle);
            feet(j, 1);
            armAngles(j, 352, lerp(352, 236, m));
            j.bar = j.wrist;
            return j;
        },
        props: function (j, p) { p.bench(162, 322, 252); p.plate(j.bar, 17); },
        muscles: [
            ['triceps', 'primary', 1, false, 'Straighten the elbows'],
            ['forearms', 'secondary', 0.4, true, 'Grip the bar'],
            ['delts', 'secondary', 0.35, true, 'Hold the upper arms still'],
            ['chest', 'secondary', 0.2, true, 'Steady the shoulders']
        ],
        measure: {
            label: 'Elbow angle', joints: ['shoulder', 'elbow', 'wrist'],
            arm: function (j, v) { return v < 80 && Math.abs(dirOf(j.shoulder, j.elbow)) < 40; },
            count: above(150),
            rule: 'Lying back with your upper arms pointing up (within 40° of vertical), a rep arms when the elbows bend past 80° and counts when they straighten past 150°.'
        },
        steps: [
            'Lie on a flat bench holding the bar over your chest with straight arms.',
            'Tilt your arms slightly back towards your head so your upper arms point up and a little back.',
            'Bend only your elbows to lower the bar towards your forehead.',
            'Straighten your arms to lift it back up.'
        ],
        mistakes: [
            ['Upper arms moving', 'the tracker flags it as KEEP YOUR UPPER ARMS STILL.'],
            ['Elbows flaring out', 'keep them shoulder-width.'],
            ['Going too heavy', 'control the bar near your head.'],
            ['Lifting your head', 'keep it on the bench.']
        ],
        camera: 'Lie on the bench side-on to the camera, upper arms pointing up.'
    });

    /* ================================================================== CORE */
    D('situps', {
        name: 'Sit-Up', equipment: 'Bodyweight · mat', tracker: 'situps_web.html',
        summary: 'Curl your torso up from lying to sitting with your knees bent and feet flat, then lower slowly.',
        timeline: [
            { label: 'Lie back', kind: 'hold', to: 0, dur: 0.6, effort: 0.06 },
            { label: 'Curl up', kind: 'concentric', to: 1, dur: 1.2 },
            { label: 'Sit tall', kind: 'hold', to: 1, dur: 0.35, effort: 0.3 },
            { label: 'Lower slowly', kind: 'eccentric', to: 0, dur: 1.5 }
        ],
        pose: function (m) {
            var j = { hip: [236, GROUND - 17] };
            var td = lerp(271, 366, m);         // from lying flat to sitting up tall
            torso(j, td, td + lerp(14, 22, m));
            j.ankle = [304, FOOT_Y];
            j.knee = knee(j.hip, j.ankle);
            feet(j, 1);
            // Arms crossed over the chest
            j.elbow = torsoPoint(j, 0.5, 21);
            j.wrist = torsoPoint(j, 0.9, 16);
            return j;
        },
        props: function (j, p) { p.mat(112, 362); },
        muscles: [
            ['abs', 'primary', 1, false, 'Curl the spine and lift the torso'],
            ['hipFlexors', 'primary', 0.8, false, 'Pull the torso up towards the thighs'],
            ['obliques', 'secondary', 0.55, false, 'Help curl and steady the trunk'],
            ['quads', 'secondary', 0.3, true, 'Hold the bent-knee position', 'Quads (rectus femoris)']
        ],
        measure: { label: 'Hip angle', joints: ['shoulder', 'hip', 'knee'], arm: above(120), count: below(70),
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
    });

    // Plank, from kneeling on the forearms (m = 0) to a straight plank on the toes (m = 1)
    var PLANK = (function () {
        var elbow = [300, GROUND - 7];
        var shoulder = [elbow[0] - 2, elbow[1] - L.upper];
        function kneeling() {
            var j = { shoulder: shoulder, knee: [196, GROUND - 9] };
            j.ankle = polar(j.knee, L.shank, 284);
            j.hip = ik(j.knee, shoulder, L.thigh, L.torso, -1);
            j.toe = [j.ankle[0] + 13, GROUND - 2];
            j.heel = polar(j.ankle, L.heel, 327);
            return j;
        }
        function plank() {
            var ankle = [0, GROUND - 22];
            var len = LEG + L.torso, dy = ankle[1] - shoulder[1];
            ankle[0] = shoulder[0] - Math.sqrt(len * len - dy * dy);
            var u = unit(ankle, shoulder);
            var j = { shoulder: shoulder, ankle: ankle };
            j.knee = [ankle[0] + u[0] * L.shank, ankle[1] + u[1] * L.shank];
            j.hip = [ankle[0] + u[0] * LEG, ankle[1] + u[1] * LEG];
            j.toe = [ankle[0] + 13, GROUND - 2];
            j.heel = polar(ankle, L.heel, 327);
            return j;
        }
        return { kneel: kneeling(), plank: plank(), elbow: elbow };
    })();
    D('plank', {
        name: 'Plank', equipment: 'Bodyweight · forearms', tracker: 'plank_web.html',
        summary: 'Hold your body in one straight line from shoulders to ankles, on your forearms and toes.',
        timeline: [
            { label: 'Kneel on your forearms', kind: 'hold', to: 0, dur: 0.8, effort: 0.15 },
            { label: 'Lift into the plank', kind: 'concentric', to: 1, dur: 1.0 },
            { label: 'Hold the line', kind: 'hold', to: 1, dur: 4.2, effort: 0.85 },
            { label: 'Knees down', kind: 'eccentric', to: 0, dur: 0.9 }
        ],
        pose: function (m) {
            var j = blendPoses(PLANK.kneel, PLANK.plank, smooth(m));
            var td = dirOf(j.hip, j.shoulder);
            headFrom(j, td, td - 6);
            j.elbow = PLANK.elbow;
            j.wrist = [PLANK.elbow[0] + L.fore - 2, GROUND - 6];
            return j;
        },
        props: function (j, p) { p.mat(70, 380); },
        muscles: [
            ['abs', 'primary', 1, false, 'Stop the hips sagging towards the floor', 'Core (abs)'],
            ['obliques', 'secondary', 0.6, false, 'Brace the sides of the trunk'],
            ['glutes', 'secondary', 0.55, true, 'Keep the hips level'],
            ['quads', 'secondary', 0.45, true, 'Lock the knees straight'],
            ['delts', 'secondary', 0.45, true, 'Hold the shoulders over the elbows']
        ],
        measure: {
            label: 'Body line', joints: ['shoulder', 'hip', 'ankle'], timed: true,
            holding: function (j, v) { var t = tilt(j); return v > 150 && t > 55 && t < 125 && j.elbow[1] > j.shoulder[1]; },
            rule: 'The timer runs while you are level on your forearms with your body straight from shoulders to ankles (over 150°). It pauses as soon as your hips sag or pike.'
        },
        steps: [
            'Kneel on the floor with your elbows under your shoulders and your forearms flat.',
            'Step your feet back onto your toes so your body makes one straight line.',
            'Brace your abs and squeeze your glutes; keep your neck in line.',
            'Breathe steadily and hold for as long as the line stays straight.'
        ],
        mistakes: [
            ['Hips sagging', 'the tracker flags it as LIFT YOUR HIPS.'],
            ['Hips piked up', 'the tracker flags it as LOWER YOUR HIPS.'],
            ['Elbows in front of the shoulders', 'stack them underneath.'],
            ['Holding your breath', 'breathe slowly through the hold.']
        ],
        camera: 'Get into position side-on, on your forearms and toes, body in a straight line.'
    });

    D('legRaises', {
        name: 'Leg Raise', equipment: 'Bodyweight · mat', tracker: 'legRaises_web.html',
        summary: 'Lying on your back with straight legs, raise them until they point at the ceiling, then lower them without touching the floor.',
        timeline: [
            { label: 'Legs out, heels hovering', kind: 'hold', to: 0, dur: 0.6, effort: 0.35 },
            { label: 'Raise', kind: 'concentric', to: 1, dur: 1.2 },
            { label: 'Legs vertical', kind: 'hold', to: 1, dur: 0.3, effort: 0.35 },
            { label: 'Lower slowly', kind: 'eccentric', to: 0, dur: 1.7 }
        ],
        pose: function (m) {
            var j = { hip: [210, GROUND - 17] };
            torso(j, 271, 279);
            var leg = lerp(86, 4, m);
            j.knee = polar(j.hip, L.thigh, leg);
            j.ankle = polar(j.knee, L.shank, leg);
            j.toe = polar(polar(j.ankle, L.foot * 0.85, leg - 70), 4, leg);
            j.heel = polar(j.ankle, L.heel, leg + 110);
            // Arms flat on the floor by your sides
            j.elbow = [j.shoulder[0] + L.upper, GROUND - 9];
            j.wrist = [j.elbow[0] + L.fore, GROUND - 8];
            return j;
        },
        props: function (j, p) { p.mat(96, 380); },
        muscles: [
            ['abs', 'primary', 1, false, 'Lower abs tilt the pelvis and hold the lower back down', 'Abs (lower)'],
            ['hipFlexors', 'primary', 0.9, false, 'Lift the legs'],
            ['obliques', 'secondary', 0.45, true, 'Steady the trunk'],
            ['quads', 'secondary', 0.35, true, 'Keep the legs straight', 'Quads (rectus femoris)']
        ],
        measure: { label: 'Hip angle', joints: ['shoulder', 'hip', 'ankle'], arm: above(160), count: below(110),
            rule: 'Lying on your back, a rep arms with your legs out flat (shoulder–hip–ankle over 160°) and counts when they rise past 110°.' },
        steps: [
            'Lie on your back with your legs straight and your arms by your sides, palms down.',
            'Press your lower back into the floor.',
            'Keeping your legs straight, raise them until they point at the ceiling.',
            'Lower them slowly, stopping just before your heels touch the floor.'
        ],
        mistakes: [
            ['Bending the knees', 'the tracker flags it as KEEP YOUR LEGS STRAIGHT.'],
            ['Lower back arching', 'keep it pressed down.'],
            ['Dropping the legs', 'lower slower than you lift.'],
            ['Swinging up', 'use your abs, not momentum.']
        ],
        camera: 'Lie side-on to the camera with your legs straight.'
    });

    D('russianTwists', {
        name: 'Russian Twist', equipment: 'Medicine ball · seated', tracker: 'russianTwists_web.html', view: 'front',
        summary: 'Sitting leaned back with your knees bent, rotate your torso to touch the ball beside one hip, then the other.',
        timeline: [
            { label: 'Twist to the left', kind: 'concentric', to: 1, dur: 0.9 },
            { label: 'Touch', kind: 'hold', to: 1, dur: 0.25, effort: 0.7 },
            { label: 'Twist to the right', kind: 'concentric', to: -1, dur: 1.4 },
            { label: 'Touch', kind: 'hold', to: -1, dur: 0.25, effort: 0.7 },
            { label: 'Back to the centre', kind: 'eccentric', to: 0, dur: 0.8 }
        ],
        pose: function (m) {
            // Seated and leaning back, knees bent and apart, heels down. Seen from the front the torso looks
            // shorter (it leans away from the camera) and narrower as it turns.
            var pelvis = [240, GROUND - 22], tw = m * 38;
            var lean = Math.sin(tw * Math.PI / 180);
            var j = frontBody({
                pelvis: pelvis, len: 62, twist: tw, neckShift: 12 * lean, headShift: 4 * lean,
                ankles: { L: [256, FOOT_Y], R: [224, FOOT_Y] },
                knees: { L: [276, GROUND - 52], R: [204, GROUND - 52] }
            });
            var ball = [pelvis[0] + 46 * lean, pelvis[1] - 30 + 6 * Math.abs(lean)];
            ['L', 'R'].forEach(function (s) {
                var hand = [ball[0] + (s === 'L' ? 9 : -9), ball[1]];
                var e = ik(j['shoulder' + s], hand, L.upper, L.fore, s === 'L' ? -1 : 1);
                j['elbow' + s] = foreshorten(e, j['shoulder' + s], hand, 0.35);
                j['wrist' + s] = hand;
            });
            j.ball = ball;
            var left = clamp(m, 0, 1), right = clamp(-m, 0, 1);
            j.sideWeight = { obliques: { L: 0.45 + 0.55 * left, R: 0.45 + 0.55 * right } };
            return j;
        },
        props: function (j, p) { p.mat(160, 320); p.ball(j.ball, 11); },
        muscles: [
            ['obliques', 'primary', 1, false, 'Rotate the torso side to side'],
            ['abs', 'primary', 0.75, true, 'Hold the lean-back position'],
            ['hipFlexors', 'secondary', 0.55, true, 'Hold the legs up'],
            ['delts', 'secondary', 0.3, true, 'Hold the ball in front of you']
        ],
        measure: {
            label: 'Hands to the side',
            read: function (j) { return ((j.wristL[0] + j.wristR[0]) / 2 - j.pelvis[0]) / (j.hipL[0] - j.hipR[0]); },
            text: function (v) { return Math.abs(v).toFixed(1) + (Math.abs(v) < 0.05 ? '' : v > 0 ? ' left' : ' right'); },
            frac: function (v) { return clamp(Math.abs(v) / 1.2, 0, 1); },
            // A touch is the hands passing 0.8 hip widths to one side; two touches (left and right) are one rep
            step: function (st, j, v) {
                var reached = v < -0.8 ? 'right' : v > 0.8 ? 'left' : null;
                if (reached && reached !== st.lastSide) {
                    st.lastSide = reached;
                    st.touches = (st.touches || 0) + 1;
                    if (st.touches % 2 === 0) { st.reps++; st.stage = 'counted'; }
                    else st.stage = 'armed';
                }
                if (!st.lastSide) return 'Twist to one side';
                return st.stage === 'counted' ? 'Rep counted' : 'Touched the ' + st.lastSide + ': now the other side';
            },
            rule: 'The tracker measures how far your hands are to the side of your hips, in hip widths. Each time they pass 0.8 to a new side is a touch; two touches, one each side, are one rep.'
        },
        steps: [
            'Sit with your knees bent and heels on the floor, or lifted for a harder version.',
            'Lean back with a straight back until you feel your abs working.',
            'Holding the ball in front of your chest, rotate your torso to bring it beside one hip.',
            'Rotate through the centre to the other side. Left and right is one rep.'
        ],
        mistakes: [
            ['Moving only the arms', 'turn your shoulders, not just your hands.'],
            ['Rounding the back', 'stay long through your spine.'],
            ['Rushing', 'pause briefly at each side.'],
            ['Standing or kneeling', 'the tracker asks you to SIT DOWN WITH YOUR KNEES BENT.']
        ],
        camera: 'Sit facing the camera with your knees bent, and twist to each side.'
    });

    /* ================================================================== LEGS */
    D('squat', {
        name: 'Squat', equipment: 'Barbell · back squat', tracker: 'squat_web.html',
        summary: 'Sit back and down between your heels until your thighs pass parallel, then drive up to standing.',
        timeline: [
            { label: 'Stand tall', kind: 'hold', to: 0, dur: 0.8, effort: 0.12 },
            { label: 'Sit back and down', kind: 'eccentric', to: 1, dur: 1.8 },
            { label: 'Pause at depth', kind: 'hold', to: 1, dur: 0.35, effort: 0.6 },
            { label: 'Drive up', kind: 'concentric', to: 0, dur: 1.3 }
        ],
        pose: function (m) {
            var ankle = [234, FOOT_Y];
            var j = legFromAnkle(ankle, lerp(2, 33, m), lerp(0, -95, m));
            // Balance: lean the torso just enough to keep the bar over mid-foot
            var td = Math.asin(clamp((ankle[0] + 11 - j.hip[0]) / L.torso, -0.2, 0.9)) * 180 / Math.PI;
            torso(j, td, td * 0.35);
            // Bar across the upper back; hands hold it, elbows pointing down and back
            j.bar = polar(polar(j.shoulder, 7, td - 90), 2, td + 180);
            j.elbow = polar(j.shoulder, 32, td + 204);
            j.wrist = j.bar;
            return shade(feet(j, 1), 46);
        },
        props: function (j, p) { p.plate(j.bar, 23); },
        muscles: [
            ['quads', 'primary', 1, false, 'Straighten the knees to stand up'],
            ['glutes', 'primary', 0.95, false, 'Extend the hips out of the bottom'],
            ['hamstrings', 'secondary', 0.5, false, 'Help extend the hips'],
            ['lowerBack', 'secondary', 0.6, true, 'Hold the spine neutral under the bar'],
            ['abs', 'secondary', 0.5, true, 'Brace the trunk', 'Core'],
            ['calves', 'secondary', 0.4, true, 'Keep the feet planted and balanced']
        ],
        measure: {
            label: 'Knee angle', joints: ['hip', 'knee', 'ankle'], arm: below(100),
            count: function (j, v) { return v > 160 && angle(j.shoulder, j.hip, j.knee) > 150; },
            rule: 'A rep arms when the knee bends past 100° and counts when you stand back up past 160° (hips extended too).'
        },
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
    });

    D('lunges', {
        name: 'Lunge', equipment: 'Bodyweight · forward lunge', tracker: 'lunges_web.html',
        summary: 'Step forward and lower until both knees are bent about 90°, then push back to standing.',
        timeline: [
            { label: 'Stand tall', kind: 'hold', to: 0, dur: 0.6, effort: 0.1 },
            { label: 'Step and lower', kind: 'eccentric', to: 1, dur: 1.6 },
            { label: 'Bottom', kind: 'hold', to: 1, dur: 0.35, effort: 0.7 },
            { label: 'Push back up', kind: 'concentric', to: 0, dur: 1.3 }
        ],
        pose: function (m) {
            var standX = 182;
            // Front foot steps out first; the hips travel forward and then drop
            var sf = clamp(m / 0.6, 0, 1);
            var front = [lerp(standX, 298, smooth(sf)), FOOT_Y - 16 * Math.sin(Math.PI * sf)];
            var hip = [lerp(standX + 1, 234, smooth(clamp(m / 0.75, 0, 1))), lerp(FOOT_Y - LEG, 250, smooth(clamp((m - 0.3) / 0.7, 0, 1)))];
            // Back foot pivots onto its toes
            var backToe = [standX + L.foot, GROUND - 2];
            var a = 52 * smooth(clamp((m - 0.15) / 0.85, 0, 1)) * Math.PI / 180;
            var back = [backToe[0] - L.foot * Math.cos(a) + 7 * Math.sin(a), backToe[1] - 7 * Math.cos(a) - L.foot * Math.sin(a)];
            var j = { hip: hip, ankle: front };
            j.knee = knee(hip, front);
            j.heel = [front[0] - L.heel, front[1] + 6];
            j.toe = [front[0] + L.foot, front[1] + 7];
            j.far = { knee: knee(hip, back), ankle: back, toe: backToe, heel: footAt(back, dirOf(back, backToe)).heel };
            torso(j, 2, 4);
            // Hands on the hips
            reach(j, torsoPoint(j, 0.12, 6), 1, 0.55);
            j.shadow = [hip[0] + 8, 70];
            return j;
        },
        muscles: [
            ['quads', 'primary', 1, false, 'Front leg straightens the knee to rise'],
            ['glutes', 'primary', 0.9, false, 'Front leg extends the hip'],
            ['hamstrings', 'secondary', 0.45, false, 'Help extend the hip'],
            ['adductors', 'secondary', 0.4, false, 'Steady the knee and hip'],
            ['calves', 'secondary', 0.35, true, 'Balance on the back foot'],
            ['abs', 'secondary', 0.35, true, 'Keep the torso upright', 'Core']
        ],
        measure: {
            label: 'Front knee', joints: ['hip', 'knee', 'ankle'],
            arm: function (j, v) {
                var split = Math.abs(j.ankle[0] - j.far.ankle[0]) > LEG * 0.5;
                return v < 100 && split && angle(j.hip, j.far.knee, j.far.ankle) < 135;
            },
            count: function (j, v) { return v > 150; },
            rule: 'In a split stance (feet at least half a leg apart), a rep arms when the front knee bends past 100° with the back knee bending too, and counts when you rise back past 150°.'
        },
        steps: [
            'Stand tall with your feet hip-width apart and your hands on your hips.',
            'Take a long step forward.',
            'Lower your back knee towards the floor until both knees are bent about 90°.',
            'Push through your front heel to step back to standing, then switch legs.'
        ],
        mistakes: [
            ['Leaning forward', 'the tracker flags it as KEEP YOUR TORSO UPRIGHT.'],
            ['Short step', 'the tracker asks you to STEP INTO A LUNGE.'],
            ['Back knee staying high', 'the tracker asks you to DROP YOUR BACK KNEE.'],
            ['Front knee caving in', 'keep it over your toes.']
        ],
        camera: 'Stand side-on to the camera with your whole body in frame.'
    });

    D('bulgarianSplitSquat', {
        name: 'Bulgarian Split Squat', equipment: 'Bench · dumbbells', tracker: 'bulgarianSplitSquat_web.html',
        summary: 'With your rear foot on a bench, lower straight down on the front leg until the knee bends past 90°, then stand back up.',
        timeline: [
            { label: 'Top', kind: 'hold', to: 0, dur: 0.6, effort: 0.25 },
            { label: 'Lower', kind: 'eccentric', to: 1, dur: 1.6 },
            { label: 'Bottom', kind: 'hold', to: 1, dur: 0.35, effort: 0.75 },
            { label: 'Drive up', kind: 'concentric', to: 0, dur: 1.2 }
        ],
        pose: function (m) {
            var front = [262, FOOT_Y], rear = [142, GROUND - 64];
            var j = { hip: [lerp(216, 210, m), lerp(196, 250, m)], ankle: front };
            j.knee = knee(j.hip, front);
            feet(j, 1);
            j.far = { knee: ik(j.hip, rear, L.thigh, L.shank, -1), ankle: rear, heel: [rear[0] + 4, rear[1] - 7], toe: [rear[0] - 22, rear[1] + 5] };
            var td = lerp(6, 16, m);
            torso(j, td, td * 0.5);
            armAngles(j, 179, 178);
            return shade(j, 40);
        },
        props: function (j, p) { p.bench(56, 162, GROUND - 56); p.dumbbell(j.wrist, true); },
        muscles: [
            ['quads', 'primary', 1, false, 'Front leg straightens the knee'],
            ['glutes', 'primary', 0.9, false, 'Front leg extends the hip'],
            ['adductors', 'secondary', 0.45, false, 'Steady the front knee'],
            ['hamstrings', 'secondary', 0.4, false, 'Help extend the hip'],
            ['calves', 'secondary', 0.35, true, 'Balance on the front foot'],
            ['abs', 'secondary', 0.35, true, 'Keep the torso steady', 'Core']
        ],
        measure: { label: 'Front knee', joints: ['hip', 'knee', 'ankle'], arm: below(100), count: above(150),
            rule: 'The tracker watches the front (planted) leg: a rep arms when its knee bends past 100° and counts when it straightens past 150°.' },
        steps: [
            'Stand a big step in front of a bench and rest the top of your rear foot on it.',
            'Hold the dumbbells at your sides with your chest up.',
            'Lower straight down until your front knee bends past 90° and your rear knee nears the floor.',
            'Drive through your front heel to stand back up. Switch legs after the set.'
        ],
        mistakes: [
            ['Chest falling forward', 'the tracker flags it as KEEP YOUR CHEST UP.'],
            ['Front foot too close', 'your knee shoots past your toes; step further out.'],
            ['Pushing off the back leg', 'the front leg does the work.'],
            ['Shallow reps', 'the front knee has to pass 100° to count.']
        ],
        camera: 'Set up side-on, with the rear foot on a bench and your whole body in frame.'
    });

    D('wallSit', {
        name: 'Wall Sit', equipment: 'Wall · bodyweight', tracker: 'wallSit_web.html',
        summary: 'With your back flat on a wall, slide down until your knees bend about 90° and hold it.',
        timeline: [
            { label: 'Back against the wall', kind: 'hold', to: 0, dur: 0.7, effort: 0.1 },
            { label: 'Slide down to 90°', kind: 'eccentric', to: 1, dur: 1.3 },
            { label: 'Hold', kind: 'hold', to: 1, dur: 4.2, effort: 0.85 },
            { label: 'Slide back up', kind: 'concentric', to: 0, dur: 1.0 }
        ],
        pose: function (m) {
            var wall = 150, ankle = [wall + 18 + L.thigh, FOOT_Y];
            var topY = ankle[1] - Math.sqrt(LEG * LEG - L.thigh * L.thigh) + 0.6;
            var j = { hip: [wall + 18, lerp(topY, ankle[1] - L.shank, m)], ankle: ankle };
            j.knee = knee(j.hip, ankle);
            feet(j, 1);
            torso(j, 0, 0);
            armAngles(j, 181, 178);
            return shade(j, 40);
        },
        props: function (j, p) { p.rect(96, 40, 54, GROUND - 40, { rx: 0 }); },
        muscles: [
            ['quads', 'primary', 1, false, 'Hold the knees bent against your body weight'],
            ['glutes', 'secondary', 0.55, false, 'Hold the hips'],
            ['adductors', 'secondary', 0.35, true, 'Keep the knees in line'],
            ['calves', 'secondary', 0.3, true, 'Keep the feet planted'],
            ['abs', 'secondary', 0.3, true, 'Keep the back flat on the wall', 'Core']
        ],
        measure: {
            label: 'Knee angle', joints: ['hip', 'knee', 'ankle'], timed: true,
            holding: function (j, v) { return v >= 80 && v <= 110 && tilt(j) < 25; },
            rule: 'The timer runs while your knees are bent between 80° and 110° with your torso upright. It pauses if you slide up or sink too low.'
        },
        steps: [
            'Stand with your back flat against a wall and your feet about a thigh’s length out from it.',
            'Slide down the wall until your thighs are parallel to the floor and your knees bend about 90°.',
            'Keep your knees over your ankles and your whole back on the wall.',
            'Hold, breathing steadily, then slide back up.'
        ],
        mistakes: [
            ['Back leaving the wall', 'the tracker flags it as KEEP YOUR BACK AGAINST THE WALL.'],
            ['Not low enough', 'the tracker asks you to SLIDE DOWN TO 90°.'],
            ['Hands on the thighs', 'let your legs do the work.'],
            ['Knees past the toes', 'move your feet further from the wall.']
        ],
        camera: 'Set up side-on to the camera with your back against the wall.'
    });

    D('calfRaises', {
        name: 'Calf Raise', equipment: 'Bodyweight · standing', tracker: 'calfRaises_web.html',
        summary: 'With straight legs, rise up onto the balls of your feet as high as you can, then lower your heels back down.',
        timeline: [
            { label: 'Heels down', kind: 'hold', to: 0, dur: 0.6, effort: 0.2 },
            { label: 'Rise up', kind: 'concentric', to: 1, dur: 0.8 },
            { label: 'Hold at the top', kind: 'hold', to: 1, dur: 0.5, effort: 0.9 },
            { label: 'Lower', kind: 'eccentric', to: 0, dur: 1.2 }
        ],
        pose: function (m) {
            // The foot rotates about the ball of the foot
            var toe = [261, GROUND - 2], a = 40 * m * Math.PI / 180;
            var d = [-Math.cos(a), -Math.sin(a)], up = [Math.sin(a), -Math.cos(a)];
            var ankle = [toe[0] + d[0] * L.foot + up[0] * 7, toe[1] + d[1] * L.foot + up[1] * 7];
            var j = legFromAnkle(ankle, 0, 0);
            j.toe = toe;
            j.heel = [toe[0] + d[0] * (L.foot + L.heel) - up[0], toe[1] + d[1] * (L.foot + L.heel) - up[1]];
            torso(j, 0, 2);
            armAngles(j, 180, 178);
            j.lift = (GROUND - 1 - j.heel[1]) / L.shank;      // heel lift above standing flat, in shin lengths
            j.shadow = [toe[0] - 18, 40];
            return j;
        },
        muscles: [
            ['calves', 'primary', 1, false, 'Point the feet to lift the heels'],
            ['quads', 'secondary', 0.25, true, 'Keep the knees straight'],
            ['abs', 'secondary', 0.3, true, 'Balance', 'Core']
        ],
        measure: {
            label: 'Heel lift', read: function (j) { return j.lift; }, text: percent, frac: function (v) { return clamp(v / 0.3, 0, 1); },
            arm: below(0.03), count: above(0.08),
            rule: 'Stand flat at the start so the tracker learns your heel height. A rep counts when your heels rise more than 8% of your shin length above it, after coming back down within 3%.'
        },
        steps: [
            'Stand tall with your feet hip-width apart, holding something for balance if you need to.',
            'Keep your legs straight.',
            'Rise onto the balls of your feet as high as you can and pause.',
            'Lower your heels slowly back to the floor.'
        ],
        mistakes: [
            ['Bending the knees', 'the tracker flags it as KEEP YOUR LEGS STRAIGHT.'],
            ['Bouncing', 'pause at the top and the bottom.'],
            ['Rolling to the outside of the feet', 'push through the big toe.'],
            ['Small range', 'go all the way up.']
        ],
        camera: 'Stand side-on with your feet in frame, flat on the floor at Start to calibrate.'
    });

    D('gluteBridge', {
        name: 'Glute Bridge', equipment: 'Bodyweight · mat', tracker: 'gluteBridge_web.html',
        summary: 'Lying on your back with your knees bent, drive your hips up until your body is straight from shoulders to knees, then lower.',
        timeline: [
            { label: 'Hips down', kind: 'hold', to: 0, dur: 0.6, effort: 0.1 },
            { label: 'Drive the hips up', kind: 'concentric', to: 1, dur: 0.9 },
            { label: 'Squeeze', kind: 'hold', to: 1, dur: 0.6, effort: 0.9 },
            { label: 'Lower', kind: 'eccentric', to: 0, dur: 1.2 }
        ],
        pose: function (m) {
            var shoulder = [150, GROUND - 24];
            var j = { shoulder: shoulder, hip: polar(shoulder, L.torso, lerp(90, 67, m)) };
            var td = dirOf(j.hip, j.shoulder);
            headFrom(j, td, 280);
            j.ankle = [286, FOOT_Y];
            j.knee = knee(j.hip, j.ankle);
            feet(j, 1);
            j.elbow = [shoulder[0] + L.upper - 1, GROUND - 11];
            j.wrist = [j.elbow[0] + L.fore - 1, GROUND - 8];
            return j;
        },
        props: function (j, p) { p.mat(96, 350); },
        muscles: [
            ['glutes', 'primary', 1, false, 'Extend the hips to lift them'],
            ['hamstrings', 'secondary', 0.55, false, 'Help extend the hips'],
            ['lowerBack', 'secondary', 0.35, true, 'Hold the top without arching'],
            ['abs', 'secondary', 0.35, true, 'Keep the ribs down', 'Core']
        ],
        measure: {
            label: 'Hip angle', joints: ['shoulder', 'hip', 'knee'], arm: below(140),
            count: function (j, v) { return v > 165 && angle(j.hip, j.knee, j.ankle) < 140; },
            rule: 'Lying on your back, a rep arms with your hips down (under 140°) and counts when they lift to a straight line (over 165°) with your knees still bent.'
        },
        steps: [
            'Lie on your back with your knees bent and your feet flat, hip-width apart.',
            'Rest your arms on the floor by your sides.',
            'Push through your heels and squeeze your glutes to lift your hips until your body is straight from shoulders to knees.',
            'Hold for a moment, then lower your hips back down.'
        ],
        mistakes: [
            ['Legs straightening', 'the tracker flags it as KEEP YOUR KNEES BENT.'],
            ['Arching the lower back', 'stop when your body is straight.'],
            ['Pushing through the toes', 'drive through your heels.'],
            ['Rushing', 'squeeze at the top.']
        ],
        camera: 'Lie side-on to the camera with your knees bent and feet flat.'
    });

    // Step-up keyframes: hip, lead foot, trailing foot and torso lean
    var STEP = {
        box: [236, GROUND - 46, 96, 46],
        keys: [
            { at: 0, hip: [192, FOOT_Y - LEG], lead: [190, FOOT_Y], trail: [190, FOOT_Y], td: 2 },
            { at: 0.3, hip: [206, 192], lead: [268, GROUND - 55], trail: [190, FOOT_Y], td: 12 },
            { at: 0.62, hip: [240, 162], lead: [268, GROUND - 55], trail: [216, 282], td: 14 },
            { at: 1, hip: [269, GROUND - 55 - LEG], lead: [268, GROUND - 55], trail: [266, GROUND - 55], td: 2 }
        ]
    };
    D('stepUps', {
        name: 'Step-Up', equipment: 'Box or bench', tracker: 'stepUps_web.html',
        summary: 'Plant one foot on the box and drive through it to stand up tall on top, then step back down.',
        timeline: [
            { label: 'Stand facing the box', kind: 'hold', to: 0, dur: 0.5, effort: 0.1 },
            { label: 'Foot onto the box', kind: 'hold', to: 0.3, dur: 0.7, effort: 0.3 },
            { label: 'Drive up', kind: 'concentric', to: 1, dur: 1.1 },
            { label: 'Stand tall on the box', kind: 'hold', to: 1, dur: 0.4, effort: 0.4 },
            { label: 'Step down', kind: 'eccentric', to: 0, dur: 1.5 }
        ],
        pose: function (m) {
            var k = STEP.keys, i = 1;
            while (i < k.length - 1 && m > k[i].at) i++;
            var a = k[i - 1], b = k[i], raw = clamp((m - a.at) / (b.at - a.at), 0, 1), t = smooth(raw);
            var hip = lerpP(a.hip, b.hip, t), lead = lerpP(a.lead, b.lead, t), trail = lerpP(a.trail, b.trail, t);
            // A stepping foot rises first and then moves forward, clearing the box edge
            function step(from, to, lift) {
                var x = smooth(clamp((raw - 0.25) / 0.75, 0, 1)), y = smooth(Math.min(1, raw * 1.5));
                return [lerp(from[0], to[0], x), lerp(from[1], to[1], y) - lift * Math.sin(Math.PI * raw)];
            }
            if (i === 1) lead = step(a.lead, b.lead, 18);
            if (i === 3) trail = step(a.trail, b.trail, 24);
            var j = { hip: hip, ankle: lead };
            j.knee = knee(hip, lead);
            j.heel = [lead[0] - L.heel, lead[1] + 6];
            j.toe = [lead[0] + L.foot, lead[1] + 7];
            var onFloor = trail[1] >= FOOT_Y - 0.5;
            var tilt = onFloor ? 0 : 30 * Math.sin(Math.PI * clamp((m - 0.3) / 0.7, 0, 1));
            var tf = onFloor ? { heel: [trail[0] - L.heel, GROUND - 3], toe: [trail[0] + L.foot, GROUND - 2] } : footAt(trail, 90 + tilt);
            j.far = { knee: knee(hip, trail), ankle: trail, heel: tf.heel, toe: tf.toe };
            var td = lerp(a.td, b.td, t);
            torso(j, td, td * 0.5);
            armAngles(j, 180 - td * 0.6, 176 - td * 0.6);
            j.shadow = [hip[0] + 6, 50];
            return j;
        },
        props: function (j, p) { var b = STEP.box; p.rect(b[0], b[1], b[2], b[3], { rx: 3 }); },
        muscles: [
            ['quads', 'primary', 1, false, 'Lead leg straightens the knee to stand up'],
            ['glutes', 'primary', 0.9, false, 'Lead leg extends the hip'],
            ['hamstrings', 'secondary', 0.4, false, 'Help extend the hip'],
            ['calves', 'secondary', 0.35, false, 'Push off and balance'],
            ['abs', 'secondary', 0.3, true, 'Keep the torso steady', 'Core']
        ],
        measure: {
            label: 'Lead knee', joints: ['hip', 'knee', 'ankle'],
            arm: function (j, v) { return FOOT_Y - j.ankle[1] > 0.2 * LEG && v < 110; },
            count: function (j, v) { return FOOT_Y - j.ankle[1] > 0.2 * LEG && v > 160 && angle(j.shoulder, j.hip, j.knee) > 160; },
            rule: 'A rep arms when one foot is up on the box with its knee bent past 110°, and counts when you stand tall on it: knee and hips straighter than 160°. Stepping back down never counts.'
        },
        steps: [
            'Stand facing a sturdy box or bench, about knee height.',
            'Place your whole lead foot on the box.',
            'Drive through that heel to stand up tall on the box, bringing the other foot up.',
            'Step back down with control and repeat. Switch the lead leg after the set.'
        ],
        mistakes: [
            ['Leaning far forward', 'the tracker flags it as KEEP YOUR CHEST UP.'],
            ['Pushing off the back foot', 'let the lead leg do the work.'],
            ['Only the toes on the box', 'plant your whole foot.'],
            ['Not standing tall', 'straighten the hip and knee at the top.']
        ],
        camera: 'Stand side-on with the box in front of you and your whole body in frame.'
    });

    /* ================================================================== FULL BODY */
    // Burpee keyframes: stand, squat with hands down, plank, squat, stand, jump with arms up, land
    var BURPEE = (function () {
        var ankle = [236, FOOT_Y];
        function stand(lift, armsUp) {
            var a = [ankle[0], ankle[1] - lift];
            var j = legFromAnkle(a, 0, 0);
            if (lift) { var f = footAt(a, 150); j.heel = f.heel; j.toe = f.toe; } else feet(j, 1);
            torso(j, 0, armsUp ? -6 : 2);
            if (armsUp) armAngles(j, 4, -4); else armAngles(j, 179, 177);
            return j;
        }
        function squat() {
            var j = feet(legFromAnkle(ankle, 38, -95), 1);
            torso(j, 64, 76);
            reach(j, [j.shoulder[0] + 12, GROUND - 6], 1, 0.9);
            return j;
        }
        function plank() {
            var hand = [292, GROUND - 6];
            var s = [hand[0] - 2, hand[1] - ARM + 0.6];
            var a = [0, GROUND - 22], len = LEG + L.torso, dy = a[1] - s[1];
            a[0] = s[0] - Math.sqrt(len * len - dy * dy);
            var u = unit(a, s);
            var j = { ankle: a, shoulder: s, knee: [a[0] + u[0] * L.shank, a[1] + u[1] * L.shank], hip: [a[0] + u[0] * LEG, a[1] + u[1] * LEG] };
            j.toe = [a[0] + 13, GROUND - 2];
            j.heel = polar(a, L.heel, 327);
            var td = dirOf(j.hip, s);
            headFrom(j, td, td - 6);
            reach(j, hand, 1, 0.8);
            return j;
        }
        var sq = squat();
        return [stand(0), sq, plank(), sq, stand(0), stand(22, true), stand(0)];
    })();
    D('burpees', {
        name: 'Burpee', equipment: 'Bodyweight', tracker: 'burpees_web.html',
        summary: 'Squat, jump your feet back to a plank, jump them back in, then stand and jump with your arms overhead.',
        timeline: [
            { label: 'Stand', kind: 'hold', from: 0, to: 0, dur: 0.4, effort: 0.1 },
            { label: 'Squat, hands down', kind: 'eccentric', to: 1, dur: 0.7 },
            { label: 'Jump the feet back', kind: 'concentric', to: 2, dur: 0.5 },
            { label: 'Plank', kind: 'hold', to: 2, dur: 0.35, effort: 0.6 },
            { label: 'Jump the feet in', kind: 'concentric', to: 3, dur: 0.5 },
            { label: 'Stand up', kind: 'concentric', to: 4, dur: 0.6 },
            { label: 'Jump, arms up', kind: 'concentric', to: 5, dur: 0.45 },
            { label: 'Land softly', kind: 'eccentric', to: 6, dur: 0.45 }
        ],
        pose: function (m) {
            var i = clamp(Math.floor(m), 0, 5), t = smooth(clamp(m - i, 0, 1));
            var j = blendPoses(BURPEE[i], BURPEE[i + 1], t);
            j.shadow = [244, 60];
            return j;
        },
        muscles: [
            ['quads', 'primary', 1, false, 'Squat down, stand up and jump'],
            ['chest', 'primary', 0.7, false, 'Hold and lower the plank'],
            ['glutes', 'secondary', 0.7, false, 'Drive the stand and the jump'],
            ['delts', 'secondary', 0.55, false, 'Support the plank and swing the arms up'],
            ['triceps', 'secondary', 0.45, false, 'Hold straight arms in the plank'],
            ['abs', 'secondary', 0.6, false, 'Hold the plank and bring the feet in', 'Core'],
            ['calves', 'secondary', 0.55, false, 'Jump and land']
        ],
        measure: {
            label: 'Torso tilt', read: tilt,
            points: function (j) { return [[j.hip[0], j.hip[1] - 40], j.hip, j.shoulder]; },
            frac: function (v) { return clamp(v / 90, 0, 1); },
            // Stand, then a plank (torso tilted past 60°, body straight), then stand again, then reach overhead
            step: function (st, j, v) {
                var knee = angle(j.hip, j.knee, j.ankle), line = angle(j.shoulder, j.hip, j.ankle);
                var standing = v < 30 && knee > 150 && line > 150, inPlank = v > 60 && line > 140;
                var reach = j.wrist[1] < j.head[1];
                if (!st.seq && standing) st.seq = 'stand';
                else if (st.seq === 'stand' && inPlank) st.seq = 'plank';
                else if (st.seq === 'plank' && standing) st.seq = 'rise';
                if (st.seq === 'rise' && reach) { st.reps++; st.seq = 'stand'; st.stage = 'counted'; return 'Rep counted'; }
                if (st.seq === 'plank' || st.seq === 'rise') st.stage = 'armed';
                if (st.seq === 'plank') return 'Plank reached: now stand up';
                if (st.seq === 'rise') return 'Standing: jump with your arms up';
                return st.stage === 'counted' ? 'Rep counted' : st.seq ? 'Standing: get down to a plank' : 'Waiting for the start position';
            },
            rule: 'A rep needs every stage in order: standing, then a plank (torso tilted past 60°, body straight), standing again, and a jump with your hands above your head.'
        },
        steps: [
            'Stand tall, then squat down and put your hands on the floor in front of your feet.',
            'Jump your feet back into a straight plank.',
            'Jump your feet back in towards your hands.',
            'Stand up and jump, reaching your arms overhead. Land softly and go again.'
        ],
        mistakes: [
            ['Sagging hips in the plank', 'keep the body straight.'],
            ['Skipping the jump', 'the reach overhead finishes the rep.'],
            ['Landing stiff-legged', 'bend your knees to absorb it.'],
            ['Rounding the back in the squat', 'keep your chest up.']
        ],
        camera: 'Stay side-on to the camera with your whole body in frame.'
    });

    D('jumpingJacks', {
        name: 'Jumping Jack', equipment: 'Bodyweight', tracker: 'jumpingJacks_web.html', view: 'front',
        summary: 'Jump your feet out wide while swinging your arms overhead, then jump back to feet together, arms down.',
        timeline: [
            { label: 'Feet together', kind: 'hold', to: 0, dur: 0.3, effort: 0.15 },
            { label: 'Jump out, arms up', kind: 'concentric', to: 1, dur: 0.5 },
            { label: 'Open', kind: 'hold', to: 1, dur: 0.15, effort: 0.5 },
            { label: 'Jump in, arms down', kind: 'eccentric', to: 0, dur: 0.5 }
        ],
        pose: function (m) {
            var hop = 14 * Math.sin(Math.PI * m);
            var half = lerp(9, 44, m);
            var reachY = Math.sqrt(LEG * LEG - Math.pow(half - 12, 2)) - 0.5;
            var j = frontBody({ pelvis: [240, FOOT_Y - reachY - hop], ankles: { L: [240 + half, FOOT_Y - hop], R: [240 - half, FOOT_Y - hop] } });
            frontArms(j, lerp(176, 12, m), lerp(178, 4, m));
            j.shadow = [240, lerp(30, 70, m)];
            return j;
        },
        muscles: [
            ['calves', 'primary', 1, false, 'Spring off the floor and land'],
            ['delts', 'primary', 0.8, false, 'Swing the arms up overhead', 'Shoulders'],
            ['glutes', 'secondary', 0.6, false, 'Push the legs out to the sides', 'Glutes (outer hip)'],
            ['adductors', 'secondary', 0.55, false, 'Pull the legs back together'],
            ['quads', 'secondary', 0.45, false, 'Absorb each landing'],
            ['abs', 'secondary', 0.3, true, 'Keep the torso steady', 'Core']
        ],
        measure: {
            label: 'Feet apart',
            read: function (j) { return Math.abs(j.ankleL[0] - j.ankleR[0]) / shoulderWidth(j); },
            text: function (v) { return v.toFixed(1) + '×'; },
            frac: function (v) { return clamp((v - 0.8) / 0.4, 0, 1); },
            arm: function (j, v) { return v > 1.2 && j.wristL[1] < j.head[1] && j.wristR[1] < j.head[1]; },
            count: function (j, v) { return v < 0.8 && j.wristL[1] > j.shoulderL[1] && j.wristR[1] > j.shoulderR[1]; },
            rule: 'Feet apart is measured in shoulder widths. A jack opens with both hands above your head and your feet more than 1.2 shoulder widths apart, and counts when you land closed: feet within 0.8, hands below your shoulders.'
        },
        steps: [
            'Stand tall with your feet together and your arms by your sides.',
            'Jump your feet out wider than your shoulders while swinging your arms up overhead.',
            'Jump back to feet together, arms down by your sides.',
            'Keep a steady rhythm, landing softly on the balls of your feet.'
        ],
        mistakes: [
            ['Half jacks', 'the hands have to go above your head.'],
            ['Feet barely moving', 'jump wider than your shoulders.'],
            ['Landing heavily', 'stay light on the balls of your feet.'],
            ['Bent arms', 'swing them long and straight.']
        ],
        camera: 'Face the camera with your whole body in frame.'
    });

    D('kettlebellSwings', {
        name: 'Kettlebell Swing', equipment: 'Kettlebell · two hands', tracker: 'kettlebellSwings_web.html',
        summary: 'Hike the bell back between your legs, then snap your hips forward so it floats up to chest height on straight arms.',
        timeline: [
            { label: 'Float at chest height', kind: 'hold', to: 0, dur: 0.25, effort: 0.35 },
            { label: 'Swing back, hinge', kind: 'eccentric', to: 1, dur: 0.75 },
            { label: 'Hike', kind: 'hold', to: 1, dur: 0.12, effort: 0.7 },
            { label: 'Snap the hips forward', kind: 'concentric', to: 0, dur: 0.65 }
        ],
        pose: function (m) {
            var j = feet(legFromAnkle([228, FOOT_Y], lerp(2, 12, m), lerp(0, -40, m)), 1);
            var td = lerp(-3, 72, m);
            torso(j, td, td * 0.6);
            var arm = lerp(94, 206, m);
            j.elbow = polar(j.shoulder, L.upper, arm);
            j.wrist = polar(j.elbow, L.fore, arm);
            j.armDeg = arm;
            return shade(j, 46);
        },
        props: function (j, p) { p.kettlebell(j.wrist, j.armDeg); },
        muscles: [
            ['glutes', 'primary', 1, false, 'Snap the hips forward'],
            ['hamstrings', 'primary', 0.9, false, 'Load in the hinge and extend the hips'],
            ['lowerBack', 'secondary', 0.6, true, 'Keep the back flat'],
            ['quads', 'secondary', 0.4, false, 'Lock the knees at the top'],
            ['abs', 'secondary', 0.45, true, 'Brace at the top, no leaning back', 'Core'],
            ['forearms', 'secondary', 0.5, true, 'Grip the bell'],
            ['delts', 'secondary', 0.25, true, 'Guide the bell; the hips lift it']
        ],
        measure: {
            label: 'Hip angle', joints: ['shoulder', 'hip', 'knee'], arm: below(110),
            count: function (j, v) { return v > 165 && angle(j.hip, j.knee, j.ankle) > 160 && angle(j.hip, j.shoulder, j.elbow) > 70; },
            rule: 'A rep arms when you hinge with the bell hiked back (hips under 110°) and counts when your hips and knees snap straight (over 165° and 160°) with the bell floating up, arms more than 70° from your body.'
        },
        steps: [
            'Stand with your feet a little wider than your hips, the bell on the floor in front of you.',
            'Hinge to grab it and hike it back between your legs.',
            'Snap your hips forward hard so the bell floats up to chest height on straight arms.',
            'Let it swing back down, hinging at the hips, and go straight into the next rep.'
        ],
        mistakes: [
            ['Lifting with the arms', 'the tracker flags it as KEEP YOUR ARMS STRAIGHT.'],
            ['Rounding the back', 'the tracker flags it as KEEP YOUR BACK STRAIGHT.'],
            ['Squatting the swing', 'it’s a hinge: hips back, shins nearly vertical.'],
            ['Leaning back at the top', 'stand tall like a plank.']
        ],
        camera: 'Stand side-on to the camera with your whole body in frame.'
    });

    K.groups([
        { name: 'Chest & Shoulders', items: ['bench', 'shoulderPress', 'lateralRaise', 'pushUps', 'frontRaise', 'dips', 'shrugs'] },
        { name: 'Back', items: ['pullUps', 'latPullDown', 'barbellRow', 'deadlift', 'romanianDeadlift', 'singleArmRow'] },
        { name: 'Arms', items: ['bicepsCurl', 'overheadTricepExtension', 'tricepKickback', 'skullCrushers'] },
        { name: 'Core', items: ['situps', 'plank', 'legRaises', 'russianTwists'] },
        { name: 'Legs', items: ['squat', 'lunges', 'bulgarianSplitSquat', 'wallSit', 'calfRaises', 'gluteBridge', 'stepUps'] },
        { name: 'Full Body', items: ['burpees', 'jumpingJacks', 'kettlebellSwings'] }
    ]);
})();
