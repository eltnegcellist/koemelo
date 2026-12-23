import {clearAllLocalData, saveVideoAndClips, loadAllLocalData, replaceUnconfirmedClipsForVideo, saveClipUpdate, saveSongRecord, deleteSongRecord} from '../src/storage/localDb';
import type {VoiceClip, SourceVideo, ComposedSong} from '../src/types';
const out = document.querySelector('#out')!;
const cases: string[] = [];
const fail = (x: unknown) => {out.textContent = 'FAIL '+String(x)+' '+JSON.stringify(cases);};
const ok = (condition: boolean, description: string) => { if(!condition) throw new Error(description); cases.push(description); };
const c = (id: string, startSec: number, more: Partial<VoiceClip> = {}): VoiceClip => ({
  id, videoId: 'v', videoName: 'synthetic.mp4', dateLabel: '', startSec, endSec:startSec+1,
  durationSec:1, trimOffsetSec:0, category:'babble', speakerType:'baby', score:0.9, status:'approved',
  pcm:new Float32Array([.3,.2,-.4]), sampleRate:48000, wavUrl:'', ...more});
const v : SourceVideo = {id:'v', name:'synthetic.mp4',durationSec:30,dateLabel:'',objectUrl:'',
 file:new File(['test'], 'synthetic.mp4')};
const keys=async()=> (await loadAllLocalData()).clips.map(x=>x.id).sort().join();
(async()=>{
  if (!['127.0.0.1', 'localhost'].includes(location.hostname) || new URLSearchParams(location.search).get('synthetic') !== '1') {
    throw new Error('Run in a new browser profile on loopback with ?synthetic=1. This test clears app data on its origin.');
  }
  await clearAllLocalData();
  const video = {clipVideoBlob:new Blob(['synthetic'],{type:'video/mp4'}), clipVideoOffsetSec:0};
  await saveVideoAndClips(v,[c('old',0,video),c('thumbs',3,{confirmed:true}),c('reject',7,{status:'rejected'}),c('edit',10)]);
  await saveVideoAndClips({...v,id:'other'},[c('other',12,{videoId:'other'})]);
  await saveClipUpdate(c('edit',10,{speakerType:'family',category:'laugh',manuallyEdited:true}));
  ok((await loadAllLocalData()).clips.find(x=>x.id==='edit')?.speakerType==='family','edit/reload persistence');
  ok((await loadAllLocalData()).clips.find(x=>x.id==='old')?.clipVideoBlob?.size===9,'trimmed video persists');
  const initial = await keys();
  await replaceUnconfirmedClipsForVideo('v',[]);
  ok(await keys()===initial,'zero new results preserve existing material');
  await replaceUnconfirmedClipsForVideo('v',[c('failed-trim',0)]);
  ok(await keys()===initial,'failed mobile trim preserves existing video and voice');
  await replaceUnconfirmedClipsForVideo('v',[c('dup-confirmed',3.1,video), c('dup-rejected',7.1,video), c('dup-edited',10.1,video)]);
  ok(await keys()===initial,'protected-only AI matches leave previously saved material intact');
  try { await replaceUnconfirmedClipsForVideo('v',[c('would-add',0,video),c('other',14,video)]); throw new Error('expected database abort'); }
  catch (e) { if(String(e).includes('expected database abort')) throw e; }
  ok(await keys()===initial,'constraint-failed transaction rolls back deletions and any staged adds');
  const r=await replaceUnconfirmedClipsForVideo('v',[c('replacement',0,video),c('overlap-reject',6.2,video)]);
  ok(r.added.length===1 && r.removedIds.join()==='old' && await keys()==='edit,other,reject,replacement,thumbs','successful replacement preserves protected ranges and unrelated material');
  const song={id:'song', title:'Synthetic', mode:'melody', mvLayout:'single', bpm:100, durationSec:1,
  usedClipIds:['replacement'],timeline:[],wavUrl:URL.createObjectURL(new Blob(['wav'])),mp4Url:null,createdAt:1} as unknown as ComposedSong;
  await saveSongRecord(song);
  ok((await loadAllLocalData()).songs.length===1,'song save/reload');
  await deleteSongRecord('song');
  ok((await loadAllLocalData()).songs.length===0,'song delete/reload');
  await clearAllLocalData();
  const cleared=await loadAllLocalData();
  ok(!cleared.videos.length && !cleared.clips.length && !cleared.songs.length && !cleared.dirHandle,'full wipe confirmed by separate read transaction');
  out.textContent='PASS '+JSON.stringify(cases);
})().catch(fail);
