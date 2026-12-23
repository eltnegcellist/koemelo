// 『小学唱歌集 初編』(文部省音楽取調掛, 1881–1884), 第十七「蝶々」.
// National Diet Library item 992051, frame 17: https://dl.ndl.go.jp/pid/992051/1/17
// IIIF primary score: https://dl.ndl.go.jp/api/iiif/992051/R0000017/full/1800,/0/default.jpg
// Melody only from the historical publication. Original meter is 4/8. Keep only the same opening two phrases as the old short
// preset; omit the following middle/coda deliberately. Each inner array is one written bar.
type Note = [pitch:number, quarterBeats:number];
export const chouchou1881 = {
  id:"chouchou", name:"ちょうちょう", defaultBpm:108,
  notes:([
    [[67,.5],[64,.5],[64,1]], [[65,.5],[62,.5],[62,1]],
    [[60,.5],[62,.5],[64,.5],[65,.5]], [[67,.5],[67,.5],[67,1]],
    [[67,.5],[64,.5],[64,.5],[64,.5]], [[65,.5],[62,.5],[62,.5],[62,.5]],
    [[60,.5],[64,.5],[67,.5],[67,.5]], [[64,.5],[64,.5],[64,1]],
  ] satisfies Note[][]).flat(),
  chordsPerHalfBar:["C","G","C","C","C","G","C","C"],
  // 後半8小節（2番・赤ちゃん歌声用）：「さくらのはなの〜」からド（C）で綺麗に完結！
  secondVerseNotes:([
    [[62,.5],[62,.5],[62,.5],[62,.5]], [[62,.5],[64,.5],[65,1]],
    [[64,.5],[64,.5],[64,.5],[64,.5]], [[64,.5],[65,.5],[67,1]],
    [[67,.5],[64,.5],[64,1]], [[65,.5],[62,.5],[62,1]],
    [[60,.5],[64,.5],[67,.5],[67,.5]], [[60,2]],
  ] satisfies Note[][]).flat(),
  secondVerseChordsPerHalfBar:["G","G","C","C","C","G","C","C"],
};
