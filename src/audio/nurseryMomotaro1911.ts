// 文部省『尋常小学唱歌 第一学年用』1911, 第九「桃太郎」p.18.
// Hiroshima University Library, spread 12: https://dc.lib.hiroshima-u.ac.jp/da/en/4103
// Original 2/4 melody, D down to C; one written stanza. No text or recording.
// Backing engine groups pairs of 2/4 bars; original timings do not change.
export const momotaro1911 = {
  id: "momotaro", name: "ももたろう", defaultBpm: 112,
  notes: ([
    [[67,1.5],[69,.5]], [[67,.5],[67,.5],[64,1]],
    [[67,.5],[67,.5],[64,.5],[60,.5]], [[62,1.5],[0,.5]],
    [[60,.5],[60,.5],[62,.5],[62,.5]], [[64,.5],[64,.5],[62,1]],
    [[64,.5],[64,.5],[69,.5],[69,.5]], [[67,1.5],[0,.5]],
    [[72,.5],[72,.5],[67,1]], [[64,.5],[64,.5],[69,.5],[69,.5]],
    [[67,.5],[67,.5],[64,.5],[62,.5]], [[60,1.5],[0,.5]],
  ] satisfies [number, number][][]).flat(),
  chordsPerHalfBar: ["C","C","C","G","C","C","Am","G","C","Am","G","C"],
};
