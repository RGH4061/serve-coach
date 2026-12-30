// forehand.js
// Turns per-frame detections into forehand measurements. Same frame format as the serve:
//   { t, pose: [33 points {x, y, v}] or null, ball: {x, y, conf} or null, racket }
// Best filmed side-on: camera at the side of the court, so the shot travels across the picture.
//
// Key moments:
//   backswing  end of the take-back (hitting hand furthest back)
//   drop       hitting hand lowest before swinging forward (racquet below the ball)
//   contact    hitting hand at its fastest, refined with the ball if seen nearby
//   finish     end of the follow-through (hitting hand highest after contact)

import { J, mid, dist, median, angleAt, smoothPoses, playerHeightPx, analyseFlow, METRICS } from './analysis.js';

export const FH_PHASES = {
  prep:    { label: 'Unit turn', hint: 'Turn and take-back' },
  load:    { label: 'Load & drop', hint: 'Legs bent, racquet below the ball' },
  contact: { label: 'Contact', hint: 'Out in front, eyes still' },
  finish:  { label: 'Follow-through', hint: 'Low to high, weight forward' },
};

export const FH_METRICS = {
  takeBack:      { level: 1, plain: 'turning and taking the racquet back', phase: 'prep', scale: [0, 0.9], label: 'Take-back (hand behind the hips)', unit: 'H', tol: 0.08, weight: 1.1,
                   low: 'Your take-back is short. Turn your shoulders early as the ball comes, so the racquet goes back with your body and has room to build speed.',
                   high: 'Your take-back is very big. A slightly more compact turn can make your timing easier against fast balls.' },
  kneeFlex:      { level: 2, plain: 'bending your knees', phase: 'load', scale: [0, 90], label: 'Knee bend (deepest)', unit: '°', tol: 8, weight: 1.0,
                   low: 'You are standing up quite straight. Bend your knees as you set up, so your legs can push you up and into the ball.',
                   high: 'You are bending very deeply. A little less can make it easier to move and recover.' },
  dropDepth:     { level: 2, plain: 'dropping the racquet below the ball', phase: 'load', scale: [-0.2, 0.5], label: 'Racquet drop (hand drops before the swing)', unit: 'H', tol: 0.06, weight: 1.0,
                   low: 'Your hand barely drops before swinging forward, so you swing flat or down at the ball. Let the racquet drop below the ball, then swing up through it.',
                   high: 'A very deep drop. Fine for heavy topspin, but check you are not swinging too steeply up.' },
  contactFront:  { level: 1, plain: 'hitting out in front', phase: 'contact', scale: [-0.3, 0.8], sideOnly: true, label: 'Contact point in front of the hips', unit: 'H', tol: 0.1, weight: 1.4,
                   low: 'You are hitting the ball late, beside or behind your body. Prepare earlier and meet the ball further out in front.',
                   high: 'You are reaching a long way forward. Let the ball come a fraction closer so you can hit through it with your body.' },
  contactHeight: { level: 2, plain: 'contact height', phase: 'contact', scale: [0.2, 1.2], label: 'Contact height above the ground', unit: 'H', tol: 0.1, weight: 0.8,
                   low: 'You are hitting the ball low. Move your feet so you meet it around waist height, or bend more to get down to it.',
                   high: 'You are hitting the ball high. Move back or forward so it drops into your waist-height strike zone.' },
  elbowContact:  { level: 3, plain: 'arm shape at contact', phase: 'contact', scale: [90, 180], label: 'Hitting elbow angle at contact', unit: '°', tol: 15, weight: 0.6,
                   low: 'Your arm is quite cramped at contact, a sign the ball got too close. Give yourself more room.',
                   high: 'Very straight arm at contact. Good for reach; make sure it stays relaxed.' },
  swingSpeed:    { level: 1, plain: 'racquet speed', phase: 'contact', scale: [0, 12], label: 'Hand speed through contact', unit: 'H/s', tol: 1.0, weight: 1.2,
                   low: 'Your swing is slow through the ball. Relax your grip and arm, and let your legs and body turn whip the arm through.',
                   high: 'Very fast swing. Make sure the body turn, not just the arm, is driving it.' },
  headStill:     { level: 3, plain: 'keeping your head still', phase: 'contact', scale: [0, 0.3], label: 'Head movement around contact', unit: 'H', tol: 0.03, weight: 0.8,
                   low: 'Very steady head through contact.',
                   high: 'Your head moves a lot around contact. Keep your eyes on the contact point until just after you hit, then let the head follow.' },
  lowToHigh:     { level: 2, plain: 'swinging low to high', phase: 'finish', scale: [0, 1.4], label: 'Low-to-high swing (drop to finish)', unit: 'H', tol: 0.12, weight: 1.1,
                   low: 'Your swing path is flat, so the ball has little topspin and can go long or into the net. Swing from below the ball up to a high finish.',
                   high: 'A very steep low-to-high swing. Great for topspin; check the ball still has enough depth.' },
  finishHeight:  { level: 2, plain: 'finishing high', phase: 'finish', scale: [-0.5, 0.6], label: 'Finish height (hand above the shoulders)', unit: 'H', tol: 0.1, weight: 0.8,
                   low: 'Your follow-through stops early and low. Let the racquet carry on over your opposite shoulder.',
                   high: 'A very high finish. Fine, as long as you are swinging through the ball, not just up.' },
  weightTransfer:{ level: 3, plain: 'moving your weight forward', phase: 'finish', scale: [-0.3, 0.6], sideOnly: true, label: 'Weight transfer (hips forward, take-back to finish)', unit: 'H', tol: 0.1, weight: 0.8,
                   low: 'Your weight stays back or falls away. Push off your back leg so your hips move forward into the shot.',
                   high: 'Big forward weight transfer. Make sure you can recover for the next ball.' },
  // Flow is measured the same way as for the serve.
  flowSmoothness: { ...METRICS.flowSmoothness, label: 'Smoothness (take-back to finish)', low: 'Your swing speeds up and slows down in jerky bursts. Aim for one continuous motion from the take-back through the finish, building speed steadily into contact.', high: 'Very smooth, continuous swing from the take-back to the finish.' },
  flowPause: { ...METRICS.flowPause, high: 'There is a noticeable stop in your swing, often at the end of the take-back. A brief set is fine, but a long stop breaks the rhythm and wastes the energy you have built up.' },
  chainOrder: METRICS.chainOrder,
};

export const FH_ISSUES = {
  net:     { label: 'Into the net', metrics: ['lowToHigh', 'dropDepth', 'contactFront', 'contactHeight'] },
  long:    { label: 'Goes long', metrics: ['lowToHigh', 'finishHeight', 'contactFront', 'headStill'] },
  late:    { label: 'Hitting late / ball jams me', metrics: ['contactFront', 'takeBack', 'elbowContact'] },
  power:   { label: 'Lack of power', metrics: ['swingSpeed', 'takeBack', 'kneeFlex', 'chainOrder', 'weightTransfer'] },
  mishits: { label: 'Mis-hits / inconsistent', metrics: ['headStill', 'contactFront', 'flowSmoothness', 'flowPause'] },
};

export function analyseForehand(rawFrames, options = {}) {
  const timeScale = options.timeScale || 1;
  const frames = smoothPoses(rawFrames.filter((f) => f.pose));
  if (frames.length < 10) {
    throw new Error('Could not find the player clearly in enough frames. Check the whole body is in shot.');
  }
  const P = (f, j) => f.pose[j];
  const n = frames.length;
  const H = playerHeightPx(frames);
  const realDt = (a, b) => (frames[b].t - frames[a].t) / timeScale;
  const hipX = (f) => mid(P(f, J.lHip), P(f, J.rHip)).x;

  // Wrist speed (player heights per second, real time), lightly smoothed.
  const speedOf = (j) => {
    const raw = frames.map((f, i) => (i === 0 ? 0 : dist(P(f, j), P(frames[i - 1], j)) / H / (realDt(i - 1, i) || 1e-3)));
    raw[0] = raw[1] || 0;
    return raw.map((_, i) => (raw[Math.max(0, i - 1)] + raw[i] + raw[Math.min(n - 1, i + 1)]) / 3);
  };

  // 1. Hitting hand: the wrist that moves fastest.
  let hand = options.hand;
  const vL = speedOf(J.lWrist), vR = speedOf(J.rWrist);
  if (!hand || hand === 'auto') hand = Math.max(...vR) >= Math.max(...vL) ? 'right' : 'left';
  const S = hand === 'right'
    ? { hS: J.rShoulder, hE: J.rElbow, hW: J.rWrist, hHip: J.rHip, oS: J.lShoulder }
    : { hS: J.lShoulder, hE: J.lElbow, hW: J.lWrist, hHip: J.lHip, oS: J.rShoulder };
  const vW = hand === 'right' ? vR : vL;

  const manual = options.keyFrames || {};
  const nearestIdx = (t) => frames.reduce((bi, f, i) => (Math.abs(f.t - t) < Math.abs(frames[bi].t - t) ? i : bi), 0);

  // 2. Contact: hitting hand at its fastest; refined to the frame where the ball is closest to it.
  let contactIdx = 0;
  vW.forEach((v, i) => { if (v > vW[contactIdx]) contactIdx = i; });
  if (Number.isFinite(manual.contact)) contactIdx = nearestIdx(manual.contact);
  else {
    let best = Infinity;
    for (let i = Math.max(0, contactIdx - 4); i <= Math.min(n - 1, contactIdx + 2); i++) {
      const b = frames[i].ball;
      if (!b) continue;
      const d = dist(b, P(frames[i], S.hW));
      if (d < best && d < 0.5 * H) { best = d; contactIdx = i; }
    }
  }
  const contact = frames[contactIdx];

  // 3. Facing direction (where the court is). Votes, as for the serve:
  //    the hitting hand at contact is in front of the hips; the incoming ball comes from the
  //    court side; the hips move towards the court through the shot.
  let dir = 1;
  {
    let votes = 1.5 * Math.max(-0.5, Math.min(0.5, (P(contact, S.hW).x - hipX(contact)) / H));
    const incoming = frames.slice(Math.max(0, contactIdx - Math.round(0.4 * n)), contactIdx).filter((f) => f.ball);
    if (incoming.length) votes += 2 * Math.max(-0.5, Math.min(0.5, median(incoming.map((f) => (f.ball.x - hipX(f)) / H))));
    const after = frames[Math.min(n - 1, contactIdx + Math.max(1, Math.round(n * 0.1)))];
    const before = frames[Math.max(0, contactIdx - Math.max(1, Math.round(n * 0.2)))];
    votes += Math.max(-0.5, Math.min(0.5, (hipX(after) - hipX(before)) / H));
    dir = votes < 0 ? -1 : 1;
  }
  const ahead = (f, x) => ((x - hipX(f)) * dir) / H; // + = towards the court

  // 4. Backswing: hitting hand furthest back, within 1.2 s (real time) before contact.
  let backIdx = contactIdx;
  for (let i = contactIdx; i >= 0 && realDt(i, contactIdx) <= 1.2; i--) {
    if (ahead(frames[i], P(frames[i], S.hW).x) < ahead(frames[backIdx], P(frames[backIdx], S.hW).x)) backIdx = i;
  }
  if (Number.isFinite(manual.backswing)) backIdx = Math.min(nearestIdx(manual.backswing), Math.max(0, contactIdx - 1));
  // 5. Drop: hitting hand lowest between the backswing and contact.
  let dropIdx = backIdx;
  for (let i = backIdx; i <= contactIdx; i++) if (P(frames[i], S.hW).y > P(frames[dropIdx], S.hW).y) dropIdx = i;
  if (Number.isFinite(manual.drop)) dropIdx = nearestIdx(manual.drop);
  // 6. Finish: hitting hand highest within 0.6 s after contact.
  let finIdx = contactIdx;
  for (let i = contactIdx; i < n && realDt(contactIdx, i) <= 0.6; i++) if (P(frames[i], S.hW).y < P(frames[finIdx], S.hW).y) finIdx = i;
  if (Number.isFinite(manual.finish)) finIdx = Math.max(contactIdx, nearestIdx(manual.finish));
  const back = frames[backIdx], drop = frames[dropIdx], finish = frames[finIdx];

  // Ground level: feet in the half-second before the end of the take-back.
  const setUp = frames.filter((f) => f.t >= back.t - 0.5 * timeScale && f.t <= back.t);
  const groundY = median((setUp.length ? setUp : [back]).map((f) => Math.max(P(f, J.lAnkle).y, P(f, J.rAnkle).y)));

  // 7. Stance at contact, from how far apart the feet are along the line of the shot.
  //    Side-on: neutral = front foot well ahead; open = feet level; semi-open in between.
  const gap = Math.abs(P(contact, J.lAnkle).x - P(contact, J.rAnkle).x) / H;
  const detectedStance = gap < 0.1 ? 'open' : gap < 0.26 ? 'semi-open' : 'neutral';
  const stance = options.stance && options.stance !== 'auto' ? options.stance : detectedStance;

  const m = {};
  m.takeBack = Math.max(0, -ahead(back, P(back, S.hW).x));
  m.kneeFlex = Math.max(...frames.slice(Math.max(0, nearestIdx(back.t - 0.3 * timeScale)), contactIdx + 1).map((f) => {
    const l = 180 - angleAt(P(f, J.lHip), P(f, J.lKnee), P(f, J.lAnkle));
    const r = 180 - angleAt(P(f, J.rHip), P(f, J.rKnee), P(f, J.rAnkle));
    return (l + r) / 2;
  }));
  m.dropDepth = (P(drop, S.hW).y - P(back, S.hW).y) / H;
  const point = contact.ball && dist(contact.ball, P(contact, S.hW)) < 0.5 * H ? contact.ball : P(contact, S.hW);
  m.contactSource = point === contact.ball ? 'ball' : 'wrist';
  m.contactFront = ahead(contact, point.x);
  m.contactHeight = (groundY - point.y) / H;
  m.elbowContact = angleAt(P(contact, S.hS), P(contact, S.hE), P(contact, S.hW));
  m.swingSpeed = Math.max(...vW.slice(dropIdx, Math.min(n, contactIdx + 3)));
  const around = frames.filter((f) => Math.abs(f.t - contact.t) <= 0.1 * timeScale);
  m.headStill = Math.max(...around.map((f) => dist(P(f, J.nose), P(contact, J.nose)))) / H;
  m.lowToHigh = (P(drop, S.hW).y - P(finish, S.hW).y) / H;
  m.finishHeight = (mid(P(finish, J.lShoulder), P(finish, J.rShoulder)).y - P(finish, S.hW).y) / H;
  m.weightTransfer = ((hipX(finish) - hipX(back)) * dir) / H;

  // Flow: from the start of the take-back to the end of the follow-through.
  const flowS = { hS: S.hS, hE: S.hE, hW: S.hW };
  const startIdx = Math.max(0, nearestIdx(back.t - 0.8 * timeScale));
  const flowFrames = frames.slice(startIdx);
  const fi = (i) => i - startIdx;
  const flow = analyseFlow({
    frames: flowFrames, P, S: flowS, H, groundY, timeScale,
    tossUpIdx: 0, trophyIdx: fi(backIdx), contactIdx: fi(contactIdx), touch: flowFrames[fi(finIdx)], contact,
  });
  Object.assign(m, flow.metrics);
  flow.curve.marks = { start: flow.curve.marks.start, backswing: back.t, drop: drop.t, contact: contact.t, finish: finish.t };
  flow.curve.markNames = [['start', 'Motion starts'], ['backswing', 'Take-back'], ['drop', 'Drop'], ['contact', 'Contact'], ['finish', 'Finish']];

  const view = options.view || 'side';
  if (view !== 'side') for (const [k, def] of Object.entries(FH_METRICS)) if (def.sideOnly) delete m[k];

  return {
    version: 'forehand-0.1',
    stroke: 'forehand',
    alignKeys: ['backswing', 'contact'],
    hand, stance, detectedStance, dir, view, timeScale,
    stanceUnsure: view !== 'side' && (!options.stance || options.stance === 'auto'),
    playerHeightPx: H,
    groundY,
    anchorX: mid(P(back, J.lAnkle), P(back, J.rAnkle)).x,
    playerHeightCm: options.heightCm || null,
    keyFrames: { backswing: back.t, drop: drop.t, contact: contact.t, finish: finish.t },
    flow: flow.curve,
    manualKeyFrames: Object.keys(manual).filter((k) => Number.isFinite(manual[k])),
    framesWithPlayer: n,
    framesWithBall: frames.filter((f) => f.ball).length,
    framesWithRacket: frames.filter((f) => f.racket).length,
    metrics: m,
  };
}
