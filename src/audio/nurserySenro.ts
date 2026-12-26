// Short first 8 vocal bars of the 1894 Levee Song chorus, only traditional melody.
// Carmina Princetonia pp.24–25; Princeton University Archives:
// https://universityarchives.princeton.edu/2017/01/ask-mr-mudd-levee-song-and-princetons-minstrel-shows/
// Direct primary scan in that archive article: https://i0.wp.com/universityarchives.princeton.edu/wp-content/uploads/sites/41/2016/12/Carmina_Princetonia_1894_Levee_Song_AC056_Box_2_Folder_5.jpg?ssl=1
// Reference-only Japanese comparison, Scout Owari Higashi PDF p.92:
// https://scout-owarihigashi.org/download/scout_committee/bvs_song_book.pdf#page=92
// No lyrics, other voices, later section, or published accompaniment.
// m6 repeats C in 1894, held in Japanese variant, so one two-beat C.
export const senroShort = {
    id: "senro",
    name: "線路は続くよどこまでも",
    defaultBpm: 130,
    // Keep the final written cadence rest in the score; only the tuned voice may hold into it.
    sungPhraseRestIndices: [27],
    notes: [
      [60,1.5],[55,.5],[60,.75],[55,.25],[60,.75],[62,.25],
      [64,2],[60,2],
      [65,1.5],[65,.5],[60,1],[62,1],
      [64,2],[0,2],
      [60,1.5],[55,.5],[60,.75],[55,.25],[60,.75],[62,.25],
      [64,2],[60,2],
      [62,1.5],[62,.5],[62,1],[64,1],
      [62,2],[0,2],
    ] as [number,number][],
    // Independent BabyBeat chords; closing dominant keeps the phrase open, as in source.
    chordsPerHalfBar:["C","C","C","C","F","F","C","C","C","C","C","C","Dm","G","G","G"],
    // 後半8小節（2番・赤ちゃん歌声用）：正しい和声（F→C→G→C）でトニック C（ド）へ気持ちよく完結！
    secondVerseNotes: [
      [60,1.5],[55,.5],[60,.75],[55,.25],[60,.75],[62,.25],
      [64,2],[60,2],
      [65,1.5],[65,.5],[60,1],[62,1],
      [64,2],[0,2],
      [69,1.5],[69,.5],[69,1],[67,1],
      [64,2],[60,2],
      [62,1.5],[62,.5],[64,1],[62,1],
      [60,2],[0,2],
    ] as [number,number][],
    secondVerseChordsPerHalfBar:["C","C","C","C","F","F","C","C","F","F","C","C","G","G","C","C"],
};
