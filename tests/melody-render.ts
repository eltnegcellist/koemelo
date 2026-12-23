import {composeMelodySongInBrowser, NURSERY_MELODIES, renderFormantPreservingNote} from "../src/audio/composer";
import type {VoiceClip} from "../src/types";

const out = document.querySelector("#result")!;
const sr = 48_000;
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
function assert(value: unknown, label: string): asserts value {
  if (!value) throw Error(label);
}
function tone(sec: number, midi = 69) {
  return Float32Array.from({length: Math.round(sec * sr)}, (_, i) => 0.5 * Math.sin(2 * Math.PI * hz(midi) * i / sr));
}
function rms(x: Float32Array, from: number, to: number) {
  const a = x.subarray(Math.round(from * sr), Math.round(to * sr));
  return Math.sqrt(a.reduce((v, b) => v + b * b, 0) / a.length);
}
function pitch(x: Float32Array, from: number, to: number) {
  const a = x.subarray(Math.round(from * sr), Math.round(to * sr));
  const crossings = [];
  for (let i = 1; i < a.length; i++) {
    if (a[i - 1] < 0 && a[i] >= 0) crossings.push(i - 1 - a[i - 1] / (a[i] - a[i - 1]));
  }
  return sr * (crossings.length - 1) / (crossings.at(-1)! - crossings[0]);
}

(async () => {
  const pcm = tone(.20);
  const short = renderFormantPreservingNote(pcm, sr, 69, 73, 3791);
  const long = renderFormantPreservingNote(pcm, sr, 69, 73, 63_731);
  const withSilence = new Float32Array(.68 * sr);
  withSilence.set(pcm);
  const sustainedWithoutHole = renderFormantPreservingNote(withSilence, sr, 69, 73, sr);
  assert(sustainedWithoutHole && rms(sustainedWithoutHole, .32, .40) > .07, "trailing source silence excluded from sustain");
  const wide = renderFormantPreservingNote(pcm, sr, 69, 81, 19_200);
  const lower = renderFormantPreservingNote(pcm, sr, 69, 56, 19_200);
  assert(short?.length === 3791, "short note retains exact samples, no 120ms floor");
  assert(long?.length === 63_731 && rms(long, 1.14, 1.24) > .07, "voiced source sustains past original 200ms");
  assert(wide !== null && Math.abs(pitch(wide, .1, .32) / hz(81) - 1) < .03, `octave interval not clamped: ${wide && pitch(wide,.1,.32)}`);
  assert(lower !== null && Math.abs(pitch(lower, .1, .32) / hz(56) - 1) < .04, `downshift preserves pitch with no holes: ${lower && pitch(lower,.1,.32)}`);
  assert(renderFormantPreservingNote(pcm.slice(0, 100), sr, 69, 73, 10_000) === null, "unusable fragment yields instrument guide, not truncated pseudo-note");

  const stems: AudioBuffer[] = [];
  const startRendering = OfflineAudioContext.prototype.startRendering;
  OfflineAudioContext.prototype.startRendering = async function() {
    const rendered = await startRendering.call(this);
    stems.push(rendered);
    return rendered;
  };
  try {
    const clip: VoiceClip = {
      id:"synthetic",videoId:"synthetic",videoName:"synthetic.mp4",dateLabel:"2026-01-01",
      startSec:0,endSec:.2,durationSec:.2,trimOffsetSec:0,speakerType:"baby",
      category:"babble",status:"approved",score:1,pcm,sampleRate:sr,wavUrl:"",
    };
    const donguri = await composeMelodySongInBrowser([clip], [], {melodyId:"donguri",bandId:"orchestra_piano",mvLayout:"single",seed:7});
    const events = donguri.timeline.filter(e => e.kind === "melody_voice");
    assert(events.length === 44, "all scored notes, no rest events");
    const voice = stems.find(stem => rms(stem.getChannelData(0), 0, 1) < .000001 &&
      rms(stem.getChannelData(0), events[0].tSec + .035, events[0].tSec + .085) > .02);
    assert(voice, "browser renders a separate audible tuned voice stem");
    const v = voice.getChannelData(0);
    const shortNote = events[1], next = events[2];
    assert(shortNote.durSec < next.tSec - shortNote.tSec && shortNote.durSec < .13, "short event stays within sixteenth slot");
    assert(rms(v, shortNote.tSec + .02, shortNote.tSec + .06) > .025, "sixteenth attack actually in PCM");
    assert(rms(v, shortNote.tSec + shortNote.durSec + .002, next.tSec - .002) < .002, "short-to-next separation in PCM");
    const REST = events[10].tSec + events[10].durSec;
    assert(rms(v, REST + .04, events[11].tSec - .04) < .00001, "written rest silent in melody stem");
    const firstF0 = pitch(v, events[0].tSec + .06, events[0].tSec + .2);
    const secondF0 = pitch(v, events[1].tSec + .025, events[1].tSec + .09);
    assert(Math.abs(firstF0 / secondF0 - 2 ** (3 / 12)) < .035,
      'first descending third preserved: ' + firstF0 + ' / ' + secondF0);
    assert(rms(v, events.at(-1)!.tSec + .37, events.at(-1)!.tSec + .43) > .02, "final long tone survives a shorter source sample");

    stems.length = 0;
    const chouchou = await composeMelodySongInBrowser([clip], [], {melodyId:"chouchou",bandId:"orchestra_piano",mvLayout:"single",seed:7});
    const printed = NURSERY_MELODIES.find(x=>x.id==="chouchou")!.notes;
    const phrase = chouchou.timeline.filter(e=>e.kind==="melody_voice");
    assert(phrase.length === 28 && phrase.length === printed.length, "short Chouchou both phrases");
    const sung = stems.find(stem => rms(stem.getChannelData(0), 0, 1) < .000001 &&
      rms(stem.getChannelData(0), phrase[0].tSec + .035, phrase[0].tSec + .085) > .02)?.getChannelData(0);
    assert(sung, "audible short Chouchou stem");
    const hzOf = (i: number) => pitch(sung, phrase[i].tSec + .035, phrase[i].tSec + .08);
    const rootHz = hzOf(0);
    let maxCents = 0;
    for (const [i,[midi]] of printed.entries()) {
      const actual = hzOf(i);
      const want = rootHz * 2 ** ((midi - printed[0][0])/12);
      const cents = Math.abs(1200*Math.log2(actual/want));
      assert(Number.isFinite(cents) && cents < 35, "Chouchou pitch mismatch at note "+(i+1)+": "+cents);
      maxCents = Math.max(cents,maxCents);
    }
    const sameDGap = phrase[20].tSec - phrase[19].tSec;
    assert(Math.abs(sameDGap - 30 / chouchou.bpm) < .002, "repeated D attacks remain separate");
    stems.length = 0;
    const noVoice = {...clip, pcm: new Float32Array(Math.round(.20 * sr))};
    const fallback = await composeMelodySongInBrowser([noVoice], [], {melodyId:"twinkle",bandId:"orchestra_piano",mvLayout:"single",seed:7});
    assert(!fallback.timeline.some(e => e.kind === "melody_voice"), "no false tuned voice for unpitched PCM");
    const backing = stems.find(stem => rms(stem.getChannelData(0), 0, 1) > .01);
    assert(backing && rms(backing.getChannelData(0), 0, 1) > .01, "instrument accompaniment rendered");
    const aperiodic = (sec: number, level: number) => {
      let state = 2026;
      return Float32Array.from({length: Math.round(sec * sr)}, (_, i) => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return level * (state / 2147483648 - 1) * (.75 + .25 * Math.sin(i / sr * 41));
      });
    };
    const babyNoise = {...clip,id:"unpitched-babble",pcm:aperiodic(1.65,.16),endSec:1.65,durationSec:1.65};
    const laugh = {...clip,id:"pitched-laugh",category:"laugh" as const};
    const config = {melodyId:"donguri",bandId:"orchestra_piano",mvLayout:"single" as const,seed:7,fastMode:true};
    const mixedSources = await composeMelodySongInBrowser([babyNoise,laugh], [], config);
    const laughLead = mixedSources.timeline.filter(e => e.kind === "melody_voice");
    assert(laughLead.length === 44 && laughLead.every(e => e.clipId === laugh.id),
      "unpitched babble must not block a usable laugh");
    assert(JSON.stringify(laughLead.map(e => [e.tSec,e.durSec])) === JSON.stringify(events.map(e => [e.tSec,e.durSec])),
      "fallthrough preserves every scored note's onset and length");
    const babyTooShort = {...babyNoise,id:"short",startSec:2,endSec:2.20,durationSec:.20,pcm:aperiodic(.2,.12)};
    const adult = {...laugh,id:"not-baby",speakerType:"family" as const};
    const raw = await composeMelodySongInBrowser([babyTooShort,adult,babyNoise], [], config);
    assert(!raw.timeline.some(e => e.kind === "melody_voice" || e.clipId === adult.id),
      "unpitched baby-only fallback cannot use adult voices or fake notes");
    const rawLate = raw.timeline.filter(e => e.tSec >= events[0].tSec);
    assert(rawLate.length >= 3 && rawLate.every(e => e.clipId === babyNoise.id && e.durSec >= 1.6),
      "two natural longer phrases and a natural finale when the baby cannot sing the melody");
    assert(rawLate.every((e,i) => i === 0 || rawLate[i-1].tSec + rawLate[i-1].durSec < e.tSec),
      "unedited fallback phrases do not overlap");
    const rawWav = new DataView(await (await fetch(raw.wavUrl)).arrayBuffer());
    for (const event of rawLate) {
      const first = Math.round(event.tSec * sr);
      let bestCorrelation = 0;
      for (let delta = -24; delta <= 24; delta++) {
        let dot = 0, a2 = 0, b2 = 0;
        for (let i = sr * .05; i < sr * 1.4; i += 3) {
          const a = babyNoise.pcm[i];
          const b = rawWav.getInt16(44 + (first + delta + i) * 4, true) / 32768;
          dot += a * b; a2 += a * a; b2 += b * b;
        }
        bestCorrelation = Math.max(bestCorrelation,dot / Math.sqrt(a2 * b2));
      }
      assert(bestCorrelation > .35, "original-pitch baby phrase is present in exported WAV, not just in metadata: "+bestCorrelation);
    }
    const wav = await (await fetch(donguri.wavUrl)).arrayBuffer();
    const exportedBytes = wav.byteLength;
    const ac = new AudioContext();
    try {
      const decoded = await ac.decodeAudioData(wav);
      assert(Math.abs(decoded.duration - donguri.audioBuffer.duration) < .002, "export matches composition duration");
      assert(rms(decoded.getChannelData(0), events[0].tSec, events[1].tSec) > .02, "export contains audible PCM");
    } finally { await ac.close(); }

    // Developer listen-back: real renderer mix, entirely synthetic input.
    // Keep only the instrumental first verse and the sung ending.
    const mono = donguri.audioBuffer.getChannelData(0);
    const instrumentalStart = Math.round(sr * 8 * 60 / donguri.bpm);
    const instrumentalEnd = instrumentalStart + Math.round(sr * 16 * 60 / donguri.bpm);
    const sungEnd = Math.round(sr * (events.at(-1)!.tSec + events.at(-1)!.durSec + .12));
    const sungStart = sungEnd - Math.round(sr * 3.2);
    const preview = new Float32Array(instrumentalEnd - instrumentalStart + Math.round(sr * .36) + sungEnd - sungStart);
    preview.set(mono.subarray(instrumentalStart, instrumentalEnd));
    preview.set(mono.subarray(sungStart, sungEnd), instrumentalEnd - instrumentalStart + Math.round(sr * .36));
    const wavPreview = new Uint8Array(44 + preview.length * 2);
    const view = new DataView(wavPreview.buffer);
    const label = (at: number, text: string) => wavPreview.set(new TextEncoder().encode(text), at);
    label(0,"RIFF"); view.setUint32(4,wavPreview.length-8,true); label(8,"WAVE");
    label(12,"fmt "); view.setUint32(16,16,true); view.setUint16(20,1,true); view.setUint16(22,1,true);
    view.setUint32(24,sr,true); view.setUint32(28,sr*2,true); view.setUint16(32,2,true); view.setUint16(34,16,true);
    label(36,"data"); view.setUint32(40,preview.length*2,true);
    for (let i=0; i<preview.length;i++) view.setInt16(44+i*2, Math.round(Math.min(1,Math.max(-1,preview[i]))*32767),true);
    document.body.dataset.previewUrl = URL.createObjectURL(new Blob([wavPreview], {type:"audio/wav"}));
    out.textContent = "PASS " + JSON.stringify({tunedNotes: events.length, shortSec:shortNote.durSec, sustainedSeconds:long.length/sr, octaveHz:pitch(wide,.1,.32), lowHz:pitch(lower,.1,.32), shortChouchouNotes:phrase.length, maxChouchouCents:maxCents, fallback:"instrument guide + original baby phrases", transferredLaughNotes:laughLead.length, rawLatePhrases:rawLate.length, exportedBytes});
  } finally { OfflineAudioContext.prototype.startRendering = startRendering; }
})().catch(e => { out.textContent = "FAIL " + String(e?.stack || e); });
