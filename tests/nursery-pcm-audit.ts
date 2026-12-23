import {composeMelodySongInBrowser, SELECTABLE_NURSERY_MELODIES} from "../src/audio/composer";
import type {VoiceClip} from "../src/types";

// Compare actual Web Audio tuned-voice PCM with the encoded melody and score
// timing, not just scheduling, cache contents, or returned MV metadata.
// Historical fidelity and license provenance are separately documented.
const out = document.querySelector("#result")!;
const sr = 48_000;
const midiHz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
const cleanA4 = Float32Array.from({length: Math.round(.20 * sr)}, (_, i) => .5 * Math.sin(2 * Math.PI * 440 * i / sr));
const clip: VoiceClip = {
  id:"synthetic",videoId:"synthetic",videoName:"synthetic.mp4",dateLabel:"2026-01-01",
  startSec:0,endSec:.2,durationSec:.2,trimOffsetSec:0,speakerType:"baby",
  category:"babble",status:"approved",score:1,pcm:cleanA4,sampleRate:sr,wavUrl:"",
};
const round = (v:number, n=3) => Number(v.toFixed(n));
const assert = (value: unknown, label: string) => { if (!value) throw Error(label); };
function rms(x: Float32Array, a: number, b: number) {
  let e = 0;
  const first = Math.round(a * sr), last = Math.round(b * sr);
  assert(first >= 0 && last <= x.length && first < last, `invalid RMS interval ${a}..${b}`);
  for (let i = first; i < last; i++) e += x[i] * x[i];
  return Math.sqrt(e / (last - first));
}
function fundamental(x: Float32Array, a: number, b: number) {
  let first = NaN, last = NaN, count = 0;
  for (let i = Math.round(a * sr) + 1, end = Math.round(b * sr); i < end; i++) {
    const x0 = x[i - 1], x1 = x[i];
    if (x0 < 0 && x1 >= 0) {
      last = i - 1 - x0 / (x1 - x0);
      if (!count) first = last;
      count++;
    }
  }
  if (count < 5) return NaN;
  return sr * (count - 1) / (last - first);
}
// For an explicitly selected track, compose's first seeded random draw is
// the transposition; no random choice of tune precedes it.
function firstSeededDraw(seed: number) {
  const a = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const allowedShifts = [-2, 0, 2, 3];
const seedFor = new Map<number, number>();
for (let seed=1; seed<100; seed++) {
  const shift = allowedShifts[Math.floor(firstSeededDraw(seed) * allowedShifts.length)];
  if (!seedFor.has(shift)) seedFor.set(shift, seed);
}
const state: object[] = [];

(async () => {
  // Test-only score: two low notes then an upward leap, first with a swung
  // triplet and then with three equal subdivisions. Never a bundled preset.
  const subdivisionFixture: typeof SELECTABLE_NURSERY_MELODIES[number] = {
    id:"__audit_subdivisions", name:"Audit: triplets and holds", defaultBpm:120,
    // Deliberately mark a clap rest as a hold too; clap precedence must win.
    notes:[[55,2/3],[55,1/3],[60,1/3],[62,1/3],[64,1/3],[65,2],[0,2],[60,1.5]],
    sungPhraseRestIndices:[6],
    clapRestIndices:[6],
    chordsPerHalfBar:["C","C","C","C","C","C","C","C"],
  };
  const melodies = SELECTABLE_NURSERY_MELODIES.filter(m => m.id !== "auto");
  assert(melodies.length > 0, "no selectable scores");
  const query = new URLSearchParams(location.search);
  const forceAllKeys = query.get("allKeys") === "1";
  let rendered: AudioBuffer[] = [];
  const render = OfflineAudioContext.prototype.startRendering;
  OfflineAudioContext.prototype.startRendering = async function() {
    const x = await render.call(this);
    rendered.push(x);
    return x;
  };
  SELECTABLE_NURSERY_MELODIES.push(subdivisionFixture);
  try {
    for (const [songIndex, score] of [...melodies, subdivisionFixture].entries()) {
      const shifts = forceAllKeys && score !== subdivisionFixture ? allowedShifts : [allowedShifts[(songIndex + 1) % allowedShifts.length]];
      for (const keyShift of shifts) {
        rendered = [];
        const signedErrors: number[] = [];
        let peakOnsetMs = 0, peakLengthMs = 0, quietest = Infinity, largestRestRms = 0;
        const bpm = score.defaultBpm, bpb = score.beatsPerBar ?? 4;
        const beat = 60/bpm;
        const barCount = Math.max(4, Math.floor(score.chordsPerHalfBar.length / 2));
        const pickup = score.pickupBeats ?? 0;
        const sounding = score.notes.filter(([p]) => p > 0);
        let octave: number | undefined;
        let beatCursor = (2 + barCount + 4) * bpb - pickup;
        const isHeld = (index:number) => score.sungPhraseRestIndices?.includes(index) &&
          !score.clapRestIndices?.includes(index);
        const effectiveHoldIndices = score.notes.flatMap(([p], i) => p === 0 && isHeld(i) ? [i] : []);
        if (score.id === "bunbunbun") {
          assert(JSON.stringify(effectiveHoldIndices) === "[3,9,29,35]", "Bunbun: four marked original rest positions");
          assert(effectiveHoldIndices.every(index => score.notes[index][1] === 1 &&
            score.notes[index - 1][0] > 0 && score.notes[index - 1][1] === 1), "Bunbun: not a short attack or internal rhythm");
        } else if (score.id === "musunde" || score.id === "senro") {
          assert(effectiveHoldIndices.length === 1 && effectiveHoldIndices[0] === score.notes.length-1,
            score.id + ": mark only the original terminal rest");
          const totalWrittenBeats = score.notes.reduce((a,[,b])=>a+b,0);
          assert(Math.abs(totalWrittenBeats - (barCount*bpb + pickup)) < .000001,
            score.id + ": cadence ends exactly before the outro");
        } else {
          assert(effectiveHoldIndices.length === 0, score.id + ": no arrangement hold");
        }
        const expected = score.notes.map(([p, length], index) => {
          const t = beatCursor * beat;
          beatCursor += length;
          const holdBeats = p > 0 && score.notes[index + 1]?.[0] === 0 && isHeld(index + 1)
            ? score.notes[index + 1][1] : 0;
          return {p, length, t, sec: length * beat, holdBeats, index};
        });
        const qualified = (label: string) => `${score.id} (key ${keyShift}): ${label}`;
        const song = await composeMelodySongInBrowser([clip], [], {
          melodyId:score.id,bandId:"orchestra_piano",mvLayout:"single",seed:seedFor.get(keyShift),
        });
        const timeline = song.timeline.filter(e=>e.kind==="melody_voice");
        assert(rendered.length === 2, qualified("separate Web Audio stems"));
        assert(timeline.length === sounding.length, qualified(`lost notes: ${timeline.length}/${sounding.length}`));
        const first = timeline[0];
        const voice = rendered.find(stem => {
          const pcm=stem.getChannelData(0);
          return rms(pcm, 0, 1) < .000001 && rms(pcm, first.tSec+.03, first.tSec+.07) > .02;
        });
        assert(voice, qualified("quiet intro but audible tuned melody stem not found"));
        const pcm = voice!.getChannelData(0);
        let noteIndex = 0, shortNotes = 0, longNotes = 0, rests = 0, heldRests = 0;
        for (const n of expected) {
          if (n.p <= 0) {
            if (isHeld(n.index)) {
              assert(rms(pcm, n.t+n.sec*.2, n.t+n.sec*.55) > .025, qualified("marked phrase rest has no actual voice sustain"));
              heldRests++;
            } else {
              largestRestRms = Math.max(largestRestRms, rms(pcm, n.t+.006, n.t+n.sec-.006));
              rests++;
            }
            continue;
          }
          const event = timeline[noteIndex++];
          const at = `note ${noteIndex} (MIDI ${n.p})`;
          peakOnsetMs = Math.max(peakOnsetMs, Math.abs(event.tSec - n.t)*1000);
          const vocalSlot = n.sec + n.holdBeats * beat;
          const length = vocalSlot * .92;
          peakLengthMs = Math.max(peakLengthMs, Math.abs(event.durSec - length)*1000);
          const measured=fundamental(pcm, n.t + Math.max(.024,length*.2), n.t+length*.78);
          // The app adapts the entire melody to the voice's octave. Anchor to
          // the first measured note, then require one constant octave throughout.
          octave ??= 12*Math.round(Math.log2(measured/midiHz(n.p+keyShift)));
          assert([-24,-12,0,12,24].includes(octave), qualified("invalid octave offset"));
          const expHz=midiHz(n.p+keyShift+octave);
          const cents=1200*Math.log2(measured/expHz);
          assert(Math.abs(cents) < 20, qualified(`${at}: expected ${round(expHz)} Hz, actually ${round(measured)} Hz (${round(cents)} cents)`));
          signedErrors.push(cents);
          const attackRms = rms(pcm, n.t+.020, n.t+Math.min(.05,length*.50));
          const sustainRms = rms(pcm, n.t+length*.71, n.t+length*.87);
          quietest = Math.min(quietest, attackRms, sustainRms);
          assert(sustainRms > .025 && attackRms > .025, qualified(`${at}: sound lost at onset or hold`));
          // First half of the final 8% slot must already be empty in real PCM.
          assert(rms(pcm, n.t+length+.002, n.t+vocalSlot-.002) < .001,
            qualified(`${at}: note leaked beyond its slot`));
          if (n.length <= .5) shortNotes++;
          if (n.length >= 2) longNotes++;
        }
        assert(peakOnsetMs < 1 && peakLengthMs < 1, qualified("score/MV onset or duration off by ≥1ms"));
        assert(largestRestRms < .001, qualified("rest was not empty"));
        if (effectiveHoldIndices.length && !forceAllKeys) {
          // More than scheduling metadata: compare both actual stems to the
          // same score and seed without marks. Instrumental PCM, phrase onsets,
          // and untouched sung regions must match below -90 dBFS (Web Audio float noise).
          const dryScore = {...score, id:"__audit_" + score.id + "_no_holds", sungPhraseRestIndices:undefined};
          const backing = rendered.find(stem => stem !== voice)!;
          SELECTABLE_NURSERY_MELODIES.push(dryScore);
          let baseline;
          rendered = [];
          try {
            baseline = await composeMelodySongInBrowser([clip], [], {
              melodyId:dryScore.id,bandId:"orchestra_piano",mvLayout:"single",seed:seedFor.get(keyShift),
            });
          } finally { SELECTABLE_NURSERY_MELODIES.pop(); }
          const oldTimeline = baseline.timeline.filter(e=>e.kind==="melody_voice");
          const oldVoice = rendered.find(stem => rms(stem.getChannelData(0),0,1) < .000001)!;
          const oldBacking = rendered.find(stem => stem !== oldVoice)!;
          assert(baseline.audioBuffer.duration === song.audioBuffer.duration &&
            oldTimeline.every((e,i)=>e.tSec===timeline[i].tSec), qualified("phrase timing or track length changed"));
          for (let channel=0; channel<2; channel++) {
            const prior = oldBacking.getChannelData(channel);
            const current = backing.getChannelData(channel);
            let maxDelta = 0;
            assert(current.length === prior.length, qualified("backing PCM length changed"));
            for (let i=0; i<current.length; i++) maxDelta=Math.max(maxDelta, Math.abs(current[i]-prior[i]));
            assert(maxDelta < .00003, qualified("original accompaniment/lead PCM changed: "+maxDelta));
          }
          const former = oldVoice.getChannelData(0);
          const heldSpans = expected.filter(n=>n.holdBeats > 0)
            .map(n=>[Math.floor(n.t*sr)-1,Math.ceil((n.t+n.sec+n.holdBeats*beat)*sr)+1]);
          assert(pcm.every((value,i)=>Math.abs(value-former[i])<.00003 || heldSpans.some(([lo,hi])=>lo<=i&&i<hi)),
            qualified("vocal PCM changed outside the marked phrase-end slots"));
        }
        const abs = signedErrors.map(Math.abs).sort((a,b)=>a-b);
        state.push({
          song:score.id, keySemitones:keyShift, octaveSemitones:octave, notes:noteIndex,
          shortNotes, longNotes, rests, heldRests, medianAbsCents:round(abs[Math.floor(abs.length/2)]),
          maxAbsCents:round(abs.at(-1)!), maxOnsetMs:round(peakOnsetMs),
          maxLengthMs:round(peakLengthMs), quietestNoteRms:round(quietest),
          largestRestRms:round(largestRestRms,6),
        });
        out.textContent = `RUNNING completed ${state.length} ${score.id}`;
      }
    }
    out.textContent = "PASS " + JSON.stringify(state);
  } finally {
    SELECTABLE_NURSERY_MELODIES.pop();
    OfflineAudioContext.prototype.startRendering = render;
  }
})().catch(e => {out.textContent = "FAIL " + String(e?.stack || e) + "\nCompleted " + JSON.stringify(state);});
