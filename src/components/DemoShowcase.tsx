export function DemoShowcase({ isMobile }: { isMobile: boolean }) {
  return <ol className="tips">
    <li><strong>声がよく聞こえる動画を選ぶ</strong>
      <p>笑い声やおしゃべりが入った短い動画がおすすめです。声が見つからないときは、別の日の動画も追加してください。</p></li>
    <li><strong>最初の曲ができるまで</strong>
      <p>動画の長さや本数によっては10分以上かかります。{isMobile && "充電しながら画面を開いておくと安心です。"}離れるときは一時停止し、同じタブで再開してください。</p></li>
    <li><strong>アルバムで再生・保存</strong>
      <p>動画は端末内で処理します。ブラウザのデータを消すと作品も消えるので、大切なMVは端末に保存してください。</p></li>
  </ol>;
}
