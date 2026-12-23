// Melody only, first phrase unit ending at the printed fermata/single-axis cadence.
// 文部省音楽取調掛『小学唱歌集 初編』(1881–1884) 第十三「見わたせば」.
// https://dl.ndl.go.jp/pid/992051/1/13
// https://dl.ndl.go.jp/api/iiif/992051/R0000013/full/2200,/0/default.jpg
// Same pitch sequence in modern Japanese name independently verified against
// https://dl.ndl.go.jp/view/prepareDownload?contentNo=1&itemId=info%3Andljp%2Fpid%2F11037737#page=4
// All primary-source durations divided by 2 uniformly, preserving relative
// rhythm, articulated attacks, and the written final rest. No continuation/repeat added.
export const musundeShort = {
    id: "musunde",
    name: "むすんでひらいて",
    defaultBpm: 100,
    // Keep the final written cadence rest in the score; only the tuned voice may hold into it.
    sungPhraseRestIndices: [20],
    notes: [
      [64, 1], [64, .5], [62, .5],
      [60, 1], [60, 1],
      [62, 1], [62, 1],
      [64, .5], [62, .5], [60, 1],
      [67, 1], [67, .5], [65, .5],
      [64, 1], [64, 1],
      [62, .5], [60, .5], [62, .5], [64, .5],
      [60, 1], [0, 1],
    ] as [number, number][],
    chordsPerHalfBar: ["C","C","G","C","C","C","G","C"],
};
