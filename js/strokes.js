// strokes.js
// Everything that differs between strokes, in one place: how to analyse it, its measurements,
// phases, tick-box problems, stances, key moments and wording. The rest of the app asks this
// file rather than assuming a serve.

import { analyseServe, METRICS, PHASES, ISSUES } from './analysis.js';
import { analyseForehand, FH_METRICS, FH_PHASES, FH_ISSUES } from './forehand.js';

export const STROKES = {
  serve: {
    label: 'Serve',
    noun: 'serve',
    analyse: analyseServe,
    metrics: METRICS,
    phases: PHASES,
    issues: ISSUES,
    stances: { pinpoint: 'Pinpoint (back foot slides up)', platform: 'Platform (feet stay apart)' },
    keyLabels: [['tossPeak', 'Toss peak'], ['trophy', 'Trophy'], ['contact', 'Contact']],
    // Key moments the reference builder can fix by hand
    fixable: [['trophy', 'Trophy'], ['tossPeak', 'Toss peak'], ['contact', 'Contact']],
    timing: [['loadBase', 'Load base'], ['pushStart', 'Push starts'], ['trophy', 'Trophy'], ['tossPeak', 'Toss peak'], ['contact', 'Contact'], ['drivePeak', 'Highest point']],
    alignWords: 'trophy and contact',
    flowHelp: 'How smoothly the whole serve runs, from the last ball bounce to landing.',
    tips: 'Put your phone on a tripod or fence, side-on, 4–6 metres away. Keep your whole body and the top of the toss in frame. Use slow motion (120 or 240 fps) if you can, and a plain background behind the toss so the ball is easy to spot.',
    dropSub: 'One serve, side-on, whole body and toss in shot',
  },
  forehand: {
    label: 'Forehand',
    noun: 'forehand',
    analyse: analyseForehand,
    metrics: FH_METRICS,
    phases: FH_PHASES,
    issues: FH_ISSUES,
    stances: { open: 'Open (feet level, facing the net)', 'semi-open': 'Semi-open', neutral: 'Neutral (front foot stepped in)' },
    keyLabels: [['backswing', 'Take-back'], ['drop', 'Drop'], ['contact', 'Contact'], ['finish', 'Finish']],
    fixable: [['backswing', 'Take-back'], ['drop', 'Drop'], ['contact', 'Contact'], ['finish', 'Finish']],
    timing: [['backswing', 'Take-back'], ['drop', 'Drop'], ['contact', 'Contact'], ['finish', 'Finish']],
    alignWords: 'take-back and contact',
    flowHelp: 'How smoothly the whole forehand runs, from the start of the take-back to the end of the follow-through.',
    tips: 'Put your phone on a tripod or fence at the side of the court, level with you, 4–6 metres away, so the ball travels across the picture. Keep your whole body and the racquet in frame for the whole swing. One forehand per clip, from the take-back to the finish. Slow motion (120 or 240 fps) helps a lot.',
    dropSub: 'One forehand, side-on, whole body and swing in shot',
  },
};

export const strokeOf = (r) => STROKES[(r && r.stroke) || 'serve'];
