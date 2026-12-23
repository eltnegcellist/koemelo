// Melody lines transcribed against the scanned first-edition page, not modern arrangements.
// Albert Ernest Wier, The Child's Own Music Book, Mumil, New York (1918), p.49.
// https://en.wikisource.org/wiki/Page:Childs_own_music_book.djvu/57
// https://thumb.wikimedia.org/wikipedia/commons/thumb/7/70/Childs_own_music_book.djvu/page57-1280px-Childs_own_music_book.djvu.jpg
// Each row is one printed 2/4 measure. The app may group two for backing without changing timing.
type Note = [pitch: number, quarterBeats: number];
const flatten = (bars: Note[][]) => bars.flat();
export const mary1918 = {
  id:"mary", name:"メリーさんのひつじ", defaultBpm:112,
  // The verse 2 pickup is not sung on verse 1. Keep its timing as a lead-in rest.
  // Printed score in F transposed to C; no harmonized lower notes, text, or accompaniment included.
  pickupBeats:0.25,
  notes:flatten([
    [[0,.25]],
    [[64,.75],[62,.25],[60,.5],[62,.5]],
    [[64,.5],[64,.5],[64,1]],
    [[62,.5],[62,.5],[62,1]],
    [[64,.5],[67,.5],[67,.75],[0,.25]],
    [[64,.75],[62,.25],[60,.5],[62,.5]],
    [[64,.5],[64,.5],[64,.5],[64,.5]],
    [[62,.5],[62,.5],[64,.5],[62,.5]],
    [[60,1.5],[0,.25]],
  ]),
  chordsPerHalfBar:["C","C","G","C","C","C","G","C"],
};
export const yankee1918 = {
  id:"alps", name:"アルプス一万尺", defaultBpm:126,
  // Unaccompanied upper melody of the historical U.S. tune (not Japanese lyrics).
  notes:flatten([
    [[72,.5],[72,.5],[74,.5],[76,.5]],
    [[72,.5],[76,.5],[74,.5],[71,.5]],
    [[72,.5],[72,.5],[74,.5],[76,.5]],
    [[72,1],[71,.5],[67,.5]],
    [[72,.5],[72,.5],[74,.5],[76,.5]],
    [[77,.5],[76,.5],[74,.5],[72,.5]],
    [[71,.5],[67,.5],[69,.5],[71,.5]],
    [[72,1],[72,1]],
    [[69,.75],[71,.25],[69,.5],[67,.5]],
    [[69,.5],[71,.5],[72,1]],
    [[67,.75],[69,.25],[67,.5],[65,.5]],
    [[64,1],[67,1]],
    [[69,.75],[71,.25],[69,.5],[67,.5]],
    [[69,.5],[71,.5],[72,.5],[69,.5]],
    [[67,.5],[72,.5],[71,.5],[74,.5]],
    [[72,1],[72,1]],
  ]),
  chordsPerHalfBar:["C","G","C","G","C","F","G","C","F","F","C","C","F","F","G","C"],
};
