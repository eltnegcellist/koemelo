import {composeMelodySongInBrowser, NURSERY_MELODIES, SELECTABLE_NURSERY_MELODIES} from "../src/audio/composer";
import type {VoiceClip} from "../src/types";

const result = document.querySelector("#result")!;
function assert(ok: unknown, message: string): asserts ok {
  if (!ok) throw Error(message);
}

(async () => {
  assert(JSON.stringify(NURSERY_MELODIES.map(({id}) => id).sort()) === JSON.stringify(["alps","amazing_grace","aura_lee","auto","bunbunbun","chouchou","donguri","happy_birthday","london","mary","momotaro","musunde","senro","twinkle"]), "only verified song IDs are compiled");
  const s = NURSERY_MELODIES.find(({id}) => id === "happy_birthday")!;
  assert(s.notes[1][1] === .25 && s.notes[0][1] === .75, "dotted pickup");
  const durations = [...new Set(s.notes.filter(([p]) => p > 0).map(([,dur]) => dur))].sort();
  assert(durations.length > 2 && durations.includes(.25) && durations.includes(.75) && durations.includes(3), "mixed note lengths");
  assert(s.beatsPerBar === 3 && s.pickupBeats === 1, "known birthday triple meter and pickup");
  const grace = NURSERY_MELODIES.find(e => e.id === "amazing_grace")!;
  assert(grace.notes.reduce((elapsed,[,beats])=>elapsed+beats,0) === 43, "1847 New Britain one beat pickup and fourteen triple-meter bars");
  assert(grace.notes.slice(16,19).map(([p,beats])=>p+":"+beats).join() === "67:2,62:0.5,64:0.5", "New Britain melisma and next phrase pickup");
  assert(JSON.stringify(grace.notes.at(-1)) === "[60,3]", "no extra repeated final note");
  const mary = NURSERY_MELODIES.find(e => e.id === "mary")!;
  assert(mary.notes.slice(0,5).map(([p,d]) => p+":"+d).join() === "0:0.25,64:0.75,62:0.25,60:0.5,62:0.5", "1918 Mary's Lamb pickup and first measure");
  const yankee = NURSERY_MELODIES.find(e => e.id === "alps")!;
  assert(yankee.notes.length === 56 && yankee.notes.reduce((n,[,d])=>n+d,0)===32, "1918 Yankee Doodle is sixteen full 2/4 bars");
  const chouchou = NURSERY_MELODIES.find(e => e.id === "chouchou")!;
  assert(chouchou.notes.length === 28 && chouchou.notes.reduce((n,[,d])=>n+d,0)===16, "eight-bar short Chouchou");
  assert(JSON.stringify(chouchou.notes.slice(17,21)) === "[[65,0.5],[62,0.5],[62,0.5],[62,0.5]]", "measure six has three distinct same-pitch attacks");
  const london = NURSERY_MELODIES.find(e => e.id === "london")!;
  assert(london.notes.length === 24 && london.notes.slice(0,3).map(([p,d])=>p+":"+d).join() === "67:1.5,69:0.5,67:1", "historical London Bridge opening");
  const musunde = NURSERY_MELODIES.find(e=>e.id==="musunde")!;
  assert(musunde.notes.slice(0,10).map(([p])=>p).join()==="64,64,62,60,60,62,62,64,62,60", "short Japanese Musunde contour");
  assert(musunde.notes.reduce((n,[,d])=>n+d,0)===16, "short Musunde with no added section");
  const momotaro = NURSERY_MELODIES.find(e=>e.id==="momotaro")!;
  assert(momotaro.notes.slice(0,5).map(([p])=>p).join()==="67,69,67,67,64", "1911 Momotaro contour");
  assert(momotaro.notes.reduce((n,[,d])=>n+d,0)===24, "one 1911 Momotaro verse");
  const senro = NURSERY_MELODIES.find(e=>e.id==="senro")!;
  assert(senro.notes.reduce((n,[,d])=>n+d,0)===32 && senro.notes.slice(6,8).map(([p])=>p).join()==="64,60","short Levee Song opening and second pitch at phrase end");
  const aura = NURSERY_MELODIES.find(e=>e.id==="aura_lee")!;
  assert(aura.notes.slice(-5).map(([p])=>p).join()==="60,59,64,62,60","Aura Lea original coda no longer repeats verse pitches");
  const twinkle = NURSERY_MELODIES.find(e => e.id === "twinkle")!;
  assert(twinkle.notes.slice(0, 7).map(([p]) => p - twinkle.notes[0][0]).join() === "0,0,7,7,9,9,7", "Twinkle printed theme opening pitch intervals");
  assert(twinkle.notes.slice(0, 7).map(([,v]) => v).join() === "1,1,1,1,1,1,2", "Twinkle phrase-end hold");

  const played: {start: number; stop?: number}[] = [];
  const start = AudioBufferSourceNode.prototype.start;
  const stop = AudioBufferSourceNode.prototype.stop;
  const schedule = new WeakMap<AudioBufferSourceNode, {start: number; stop?: number}>();
  AudioBufferSourceNode.prototype.start = function(when = 0, offset = 0, duration?: number) {
    const entry = {start: when}; played.push(entry); schedule.set(this, entry);
    return duration === undefined ? start.call(this, when, offset) : start.call(this, when, offset, duration);
  };
  AudioBufferSourceNode.prototype.stop = function(when = 0) {
    const entry = schedule.get(this); if (entry) entry.stop = when;
    return stop.call(this, when);
  };

  // Entirely synthetic vowel-like test pattern; no private or reference audio.
  const sampleRate = 48000;
  const pcm = Float32Array.from({length: sampleRate}, (_,i) => 0.35 * Math.sin(2*Math.PI*310*i/sampleRate) * Math.sin(Math.PI*i/sampleRate));
  const clip: VoiceClip = {
    id: "synthetic", videoId: "synthetic-video", videoName: "synthetic", dateLabel: "2026-01-01",
    startSec: 0, endSec: 1, durationSec: 1, trimOffsetSec: 0, speakerType: "baby",
    category: "babble", status: "approved", score: 1, pcm, sampleRate, wavUrl: "",
  };
  const song = await composeMelodySongInBrowser([clip], [], {
    melodyId: s.id, bandId: "auto", mvLayout: "single", seed: 7,
  });
  const approx = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) < .001;
  const beat = 60 / song.bpm;
  // The opening dotted pickup and short event must be independently scheduled
  // with no lead tail across either note boundary.
  for (const [t,slot] of [[5*beat,.75*beat], [5.75*beat,.25*beat], [6*beat,beat]]) {
    assert(played.some(e => approx(e.start,t) && approx(e.stop,t+slot)), "instrument slot "+String(t));
  }
  const notes = song.timeline.filter(e=>e.kind==="melody_voice");
  assert(notes.length === s.notes.filter(([p])=>p>0).length, "all sounding notes scheduled");
  assert(approx(notes[1].tSec-notes[0].tSec,.75*beat), "sung dotted-to-short timing");
  assert(approx(notes[2].tSec-notes[1].tSec,.25*beat), "sung short-to-downbeat timing");
  assert(notes[0].durSec > notes[1].durSec * 2.5, "sung short and long durations");
  assert(notes.at(-1)!.durSec > 1.3, "three-beat sung cadence long enough");
  const buffer = song.audioBuffer.getChannelData(0);
  const nonSilent = buffer.some(x => Math.abs(x) > .05);
  assert(song.audioBuffer.length > 48000 && nonSilent, "nonempty audible rendered signal");
  const wav = await (await fetch(song.wavUrl)).arrayBuffer();
  assert(String.fromCharCode(...new Uint8Array(wav.slice(0,4)))==="RIFF", "actual playable WAV");
  const donguri = SELECTABLE_NURSERY_MELODIES.find(e => e.id === "donguri");
  assert(donguri, "verified original donguri is selectable");
  const bars: (typeof donguri.notes)[] = [[]];
  let accum = 0;
  for (const note of donguri.notes) {
    if (accum === 2) { bars.push([]); accum = 0; }
    bars.at(-1)!.push(note);
    accum += note[1];
    assert(accum <= 2, "original 2/4 bar boundary");
  }
  assert(bars.length === 8 && accum === 2, "full 8 original vocal measures");
  assert(bars[0].map(n=>n[0]).join(",") === "67,64,64,65,64,62,60", "original opening contour");
  assert(bars[0].map(n=>n[1]).join(",") === "0.5,0.25,0.25,0.25,0.25,0.25,0.25", "opening eighth followed by six sixteenths");
  assert([1,3,5].every(i=>JSON.stringify(bars[i].at(-1))==="[0,0.5]"), "original eighth rest placements");
  assert(JSON.stringify(bars.at(-1)?.at(-1))==="[72,1]", "final quarter-note tonic");

  const donguriSong = await composeMelodySongInBrowser([clip], [], {
    melodyId: donguri.id, bandId: "auto", mvLayout: "single", seed: 7,
  });
  const donguriNotes = donguriSong.timeline.filter(e=>e.kind==="melody_voice");
  assert(donguriNotes.length === 44, "all and only written sounding notes");
  const beatSec = 60/donguriSong.bpm;
  assert(approx(donguriNotes[1].tSec-donguriNotes[0].tSec,beatSec/2), "audible eighth duration");
  assert(approx(donguriNotes[2].tSec-donguriNotes[1].tSec,beatSec/4), "audible sixteenth duration");
  assert(approx(donguriNotes[11].tSec-donguriNotes[10].tSec,beatSec), "eighth-rest gap preserved");
  const donguriWav = await (await fetch(donguriSong.wavUrl)).arrayBuffer();
  const ac = new AudioContext();
  try {
    const decoded = await ac.decodeAudioData(donguriWav);
    assert(approx(decoded.duration,donguriSong.audioBuffer.duration), "playable WAV matches rendered time");
    assert(decoded.getChannelData(0).some(x=>Math.abs(x)>.05), "non-silent playable WAV");
  } finally { await ac.close(); }
  result.textContent = "PASS " + JSON.stringify({notes:notes.length, durations, played:played.length, wavBytes:wav.byteLength, donguriNotes:donguriNotes.length, donguriSec:donguriSong.durationSec});
})().catch(error => {result.textContent = "FAIL " + String(error?.stack || error);});
