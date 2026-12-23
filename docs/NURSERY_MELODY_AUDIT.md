# BabyBeat：童謡プリセット18曲の全曲監査（2026年12月19日）

対象は、旧カタログに載った既成曲18曲（`ba94f35`）。本番の監査基準は `a19d787`。自動作曲・伴奏スタイルは既成曲ではないため対象外。短縮・移調・均一なテンポ変更を音程違いとは数えず、同音の打ち直し・付点・長音・休符はリズムとして別に確認した。

## 譜面の照合結果

| 曲 | 旧版との照合 | 修正ブランチでの扱い・照合資料 |
|---|---|---|
| きらきら星 | 主題の音高は一致。 | 旋律を維持。[Morgan Library・モーツァルト自筆譜](https://www.themorgan.org/exhibitions/online/mozart/418)。変奏・現代伴奏は不使用。 |
| かえるの合唱 | 確認した日本版との音高は一致。終盤の掛け声の間で旧版は休符の代わりに音を伸ばしていた。 | 早い鳴き声部分まで同じ歴史譜で権利確認できていないため保留。[1942年版掲載資料](https://tamagawa.repo.nii.ac.jp/record/242/files/5_2015_1-17.pdf#page=4)・[現代の比較譜](https://ryujikunimatsu.com/freescore/simplearrangements-froschgesang.pdf)。 |
| チューリップ | 冒頭の音高は一致。終盤は試し読み譜と音高・同音の繰り返しが異なる。試し読みで見えない範囲は未確認。 | 井上武士作曲、日本で保護期間中として収録しない。[JASRAC年史](https://www.jasrac.or.jp/aboutus/history/pdf/jasrac80th.pdf#page=97)・[ピティナ](https://enc.piano.or.jp/musics/64388)・[出版社の試し読み](https://www.at-elise.com/elise/DODPKM00619/)。 |
| ちょうちょう | 旧短縮版の冒頭2フレーズに音程違いなし。第6小節の同音2打が1打につながっていた。 | 短縮したまま2打に修正。[文部省・小学唱歌集 初編 第17曲](https://dl.ndl.go.jp/pid/992051/1/17)。 |
| メリーさんのひつじ | 照合譜と音高の並びは一致。付点・休符・長さに差。 | 1918年版の歯切れと休符へ修正。[Wier 1918, p.49](https://en.wikisource.org/wiki/Page:Childs_own_music_book.djvu/57)。 |
| どんぐりころころ | 冒頭から異なる音があり、16分音符や休符も失われていた。 | 梁田貞の1921–22年原譜に沿って8小節・44音・休符3つに修正。[原譜 p.17](https://commons.wikimedia.org/wiki/File:Donguri_korokoro_score.jpg)。 |
| ロンドン橋 | 24音の音高・相対的な長さが一致。 | 音高を変えず、配列全体の時間倍率を統一。[1909年譜再掲・1920年刊、PDF p.54](https://upload.wikimedia.org/wikipedia/commons/b/b4/Song_collection_for_use_in_summer_schools_%28IA_songcollectionfo1920nort%29.pdf#page=54)。 |
| ハッピーバースデー | 一般に歌われる調型と音高は一致。3拍子、弱起、付点、終止の長音を維持。 | [1893年刊 Good Morning to All](https://commons.wikimedia.org/wiki/File:GoodMorningToAll_1893_song.jpg)と同系統の旋律。1935年版の編曲や歌詞は不使用。[WIPOの米国での権利解説](https://www.wipo.int/en/web/wipo-magazine/articles/in-the-courts-court-confirms-legal-status-of-happy-birthday-to-you-55581)。 |
| むすんでひらいて | 冒頭から音程が違った。 | 採用範囲を短い一区切りとし、音高・休符を修正。[小学唱歌集の「見わたせば」](https://dl.ndl.go.jp/pid/992051/1/13)・[日本版照合資料 p.4](https://dl.ndl.go.jp/view/prepareDownload?contentNo=1&itemId=info%3Andljp%2Fpid%2F11037737#page=4)。 |
| ぶんぶんぶん | 冒頭・中間・終わりの音高が1843年版と一致。旧版は区切りの休符4つを直前の音で埋めていた。 | 原譜データと前半の楽器は4つの休符を保持。後半の赤ちゃん声だけが、句末の4箇所で次の音をずらさず直前の音を伸ばす。[1843年刊 Fünfzig Kinderlieder 第43曲 Biene、PDF p.52](https://gdz.sub.uni-goettingen.de/download/pdf/PPN362458375/PPN362458375.pdf#page=52)。 |
| 大きな栗の木の下で | 冒頭から、繰り返す回数だけでなく、上がる先の高さとフレーズの着地音が日本版の試し読み譜と異なる。 | 現在は非収録。日本で歌われる該当版の正確な由来と再利用根拠が未確認。[出版社の試し読み](https://www.at-elise.com/elise/DODPKM00590/)。 |
| アルプス一万尺 | *Yankee Doodle* 1918年版と比較すると、冒頭の折り返しから音高・音価に差がある。 | 歴史譜に揃え、「原曲 Yankee Doodle」と明示。日本版の歌詞や伴奏は使わない。[Wier 1918, p.49](https://en.wikisource.org/wiki/Page:Childs_own_music_book.djvu/57)・[米国議会図書館の歴史譜](https://www.loc.gov/item/2023835419/)。 |
| 森のくまさん | 参照した日本版は冒頭で一度下がるのに、旧版は上がる。単なる短縮ではない。 | 現在は非収録。米国民謡との表示だけで日本版の音型・編曲まで自由とは扱わない。[ヤマハ掲載譜 PDF p.9](https://www.yamaha-ongaku.com/music-school/pratomo/assets/pdf/puratomo_12.pdf#page=9)。 |
| しあわせなら手をたたこう | 旧版の最初は同音2打から下がっていた。日本の比較譜では同音2打から上がり、冒頭の2音は同じ長さではない（この譜面では付点8分＋16分）。本番基準のコードで冒頭は修正済みだが、後半は日本版とまだ異なる。 | 日本版の再利用根拠が未確認なので、修正した音符も配布しない。問い合わせはしない。[日本版の比較譜 p.21](https://www.suikyo.or.jp/mizunootoPdf/436.pdf#page=21)・[出版譜の版差注記](https://www.churchofjesuschrist.org/study/manual/childrens-songbook/if-youre-happy?lang=jpn)・[音楽出版社](https://www.allstaff.co.jp/as/index-3.html)。 |
| 線路は続くよどこまでも | 冒頭の最初の句で、旧版は伸ばしっぱなしだが、1894年の米国譜と日本版の比較譜はともに別の低い音へ移る。後半にも長音で消えた音と終わりの高さに差があった。 | 1894年米国譜を根拠に、照合できた冒頭8小節だけを修正。日本語詞・現代伴奏は不使用。[日本版の比較譜](https://scout-owarihigashi.org/download/scout_committee/bvs_song_book.pdf#page=92)・[Princeton大学アーカイブ・1894年 Levee Song](https://i0.wp.com/universityarchives.princeton.edu/wp-content/uploads/sites/41/2016/12/Carmina_Princetonia_1894_Levee_Song_AC056_Box_2_Folder_5.jpg?ssl=1)。 |
| ももたろう | 原譜の冒頭は2音目が上がるが旧版は同音。フレーズ途中・終止も差がある。 | 1911年原譜で一節だけ修正し、公開候補に復帰。[広島大学・尋常小学唱歌 第一学年用、第九、p.18](https://dc.lib.hiroshima-u.ac.jp/da/en/4103)。 |
| オーラ・リー | 終止直前の2音が序盤と同じ旋律を繰り返していた。 | 1861年版の終結に修正。曲の長さは維持。[Johns Hopkins・Aura Lea 1861、Song p.3](https://levysheetmusic.mse.jhu.edu/collection/024/002)。 |
| アメイジング・グレイス | 1847年版と比べて後半の細かい音と終止に差。 | 歴史譜の旋律声部と終止を採用。[1847年版 p.8](https://www.flutopedia.com/img_NewBritain.htm)・[米国議会図書館](https://www.loc.gov/collections/amazing-grace/articles-and-essays/dissemination-of-amazing-grace.html/)。 |

## 句末の休符と歌い方

「ぶんぶんぶん」の原譜にある1拍の句末休符4つは、音符データでは休符のままです。前半の楽器と後半のガイド音は譜面どおり。後半の調律した赤ちゃん声のみ、各休符の直前の音を合わせて約1.84拍保持します。次の音の手前には約0.16拍残して毎回発音し直します。ピッチ、以後の音の時刻、拍・小節・伴奏、曲の長さは変わりません。「むすんでひらいて」と「線路は続くよどこまでも」も最後に限り同様に伸ばし、アウトロの前で切ります。線路の途中の休符は維持します。手拍子指定の休符と、明示指定のない休符（「どんぐりころころ」の3つを含む）は伸ばしません。安定した声の音高を取れない場合も従来どおり、音高の合わない声は合成せず楽器で鳴らします。

試験では、明示指定した6つの休符内で同じ高さの声が伸び、次の音の直前には切れ目ができること、指定なしの版と比較して楽器・伴奏および句末以外の声のPCMが変わらないことを確認します。音高・長短・同音の打ち直しの監査はそのままです。

## 公開判断

候補13曲。日本版の権利・原譜が未確定のものや保護期間中のものは、推薦一覧から隠すだけでなく、候補ビルドの同梱音符データに含めない。保存済み作品を消す変更ではない。確認した対象は旋律のみで、歌詞・現代の編曲・譜面画像・録音は同梱しない。著作権の扱いは地域によって異なる。[文化庁](https://www.bunka.go.jp/seisaku/chosakuken/hokaisei/kantaiheiyo_chosakuken/)・[米国著作権局](https://www.copyright.gov/circs/circ15a.pdf)。

譜面照合とは別に、ローカルの Chrome で合成音を実際に生成し、音高・音の始点・持続時間・休符を測定した。乳児音源は使用していない。スマホ実機とすべての音源での聴こえ方は、この試験の対象外。

検証結果：候補13曲、計428音（8分音符以下223音、2拍以上43音）と原譜上の休符16箇所（通常の無音10箇所、上記の歌唱延長6箇所）。全曲で音高誤差は半音の0.18倍未満。音声イベントの始点と、設定した発音長（音符枠の92%、上記6箇所は音符＋指定休符の92%）の誤差は最大0.5 ms。別のテスト用旋律でも、同音2打から上がる音型、1拍の2/3＋1/3、1/3ずつの3音、2拍の長音・休符を実際に発音して確認済み。これはアプリが指定の音を鳴らす試験で、曲の譜面照合とは別の結果。

再実行: `npm run build`、`node tests/nursery-pcm-audit-browser.mjs`。
