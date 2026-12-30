// Tests the forehand analysis on a computer-generated forehand where we know the answers.
// Run with:  node tests/forehand.test.mjs
import { readFileSync } from 'node:fs';
import { analyseForehand, FH_METRICS, FH_ISSUES } from '../js/forehand.js';
import { compareToPros, buildFeedback, exportMotion, pickPro, alignTime } from '../js/analysis.js';
import { makeForehand, H } from '../js/synthetic.js';

let failures = 0;
const check = (name, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  -> ' + detail : ''}`);
  if (!cond) failures++;
};
const near = (v, target, tol) => Number.isFinite(v) && Math.abs(v - target) <= tol;

const r = analyseForehand(makeForehand(), {});
const m = r.metrics, k = r.keyFrames;
check('stroke is forehand', r.stroke === 'forehand');
check('right-handed', r.hand === 'right', r.hand);
check('facing +x (court to the right)', r.dir === 1, r.dir);
check('semi-open stance', r.detectedStance === 'semi-open', r.detectedStance);
check('take-back near 0.65 s', near(k.backswing, 0.65, 0.04), k.backswing);
check('drop near 0.82 s', near(k.drop, 0.82, 0.04), k.drop);
check('contact near 1.00 s', near(k.contact, 1.0, 0.03), k.contact);
check('finish near 1.25 s', near(k.finish, 1.25, 0.04), k.finish);
check('key moments in order', k.backswing < k.drop && k.drop < k.contact && k.contact < k.finish);
check('take-back ~0.4 H behind the hips', near(m.takeBack, 0.42, 0.06), m.takeBack?.toFixed(2));
check('contact ~0.36 H in front (from the ball)', near(m.contactFront, 0.36, 0.05) && m.contactSource === 'ball', `${m.contactFront?.toFixed(2)} ${m.contactSource}`);
check('contact at waist height ~0.52 H', near(m.contactHeight, 0.52, 0.06), m.contactHeight?.toFixed(2));
check('hand drops ~0.5 H before the swing', near(m.dropDepth, 0.5, 0.06), m.dropDepth?.toFixed(2));
check('low-to-high ~0.6 H', near(m.lowToHigh, 0.6, 0.08), m.lowToHigh?.toFixed(2));
check('finish above the shoulders', m.finishHeight > 0.1, m.finishHeight?.toFixed(2));
check('nearly straight arm at contact', m.elbowContact > 150, m.elbowContact?.toFixed(0));
check('weight moves forward', m.weightTransfer > 0.05, m.weightTransfer?.toFixed(2));
check('head steady around contact', m.headStill < 0.06, m.headStill?.toFixed(3));
check('swing speed measured', m.swingSpeed > 2, m.swingSpeed?.toFixed(2));
check('flow measured', Number.isFinite(m.flowSmoothness) && r.flow.markNames.length === 5);

// Slow motion: same swing stretched 4x gives the same real-time speed
const slow = analyseForehand(makeForehand().map((f) => ({ ...f, t: f.t * 4 })), { timeScale: 4 });
check('slow-mo: same swing speed in real time', near(slow.metrics.swingSpeed, m.swingSpeed, 0.15), `${slow.metrics.swingSpeed?.toFixed(2)} vs ${m.swingSpeed?.toFixed(2)}`);

// Left-handed mirror image
const swap = { 11: 12, 12: 11, 13: 14, 14: 13, 15: 16, 16: 15, 23: 24, 24: 23, 25: 26, 26: 25, 27: 28, 28: 27 };
const mirror = makeForehand().map((f) => ({ ...f, pose: f.pose.map((p, j) => { const q = f.pose[swap[j] ?? j]; return { x: 1000 - q.x, y: q.y, v: 1 }; }), ball: f.ball && { ...f.ball, x: 1000 - f.ball.x } }));
const rl = analyseForehand(mirror, {});
check('left-handed mirror: left hand, facing -x', rl.hand === 'left' && rl.dir === -1, `${rl.hand} ${rl.dir}`);
check('mirror gives the same contact point', near(rl.metrics.contactFront, m.contactFront, 0.01));

// Manual key moments
const fixed = analyseForehand(makeForehand(), { keyFrames: { contact: 0.97, backswing: 0.6 } });
check('manual key moments are used', near(fixed.keyFrames.contact, 0.97, 0.01) && near(fixed.keyFrames.backswing, 0.6, 0.01));

// Front-on drops side-only measurements
const front = analyseForehand(makeForehand(), { view: 'front' });
check('front-on drops side-only measurements', !('contactFront' in front.metrics) && !('weightTransfer' in front.metrics));

// Comparison only uses forehand pros
const refs = JSON.parse(readFileSync(new URL('../data/pros.json', import.meta.url)));
const c = compareToPros(r, refs, FH_METRICS);
check('compared only with forehand references', c.comparedWith.length > 0 && c.comparedWith.every((id) => refs.pros.find((p) => p.id === id).stroke === 'forehand'), c.comparedWith.join(','));
check('score 0-100', c.overall >= 0 && c.overall <= 100, c.overall);
const late = compareToPros({ ...r, metrics: { ...m, contactFront: -0.1 } }, refs, FH_METRICS);
const fb = buildFeedback(late, ['late'], FH_ISSUES);
check('late contact + "late" ticked puts contact point first', fb[0] && fb[0].key === 'contactFront', fb.map((f) => f.key).join(','));

// Motion export and alignment use take-back and contact
const motion = exportMotion(makeForehand(), r);
check('motion keeps stroke and anchors', motion.stroke === 'forehand' && motion.alignKeys.join() === 'backswing,contact');
check('alignment maps take-back to take-back', Math.abs(alignTime(k.backswing, motion, motion) - k.backswing) < 1e-9);
check('serve pros are never picked for a forehand', !pickPro(refs, { stroke: 'forehand', stance: 'semi-open', hand: 'right' }) || pickPro(refs, { stroke: 'forehand', stance: 'semi-open', hand: 'right' }).pro.stroke === 'forehand');

console.log(failures ? `\n${failures} test(s) failed` : '\nAll tests passed');
process.exit(failures ? 1 : 0);
