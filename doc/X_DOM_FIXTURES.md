# Xの投稿DOMの見本

Xの内部HTMLは変更される。クラス名や画面全体の保存ではなく、jev-xが投稿を識別するのに必要な構造だけをテスト用HTMLとして残す。

## 確認済みの構造

以下の新構造は 2026-12-26 に Windows版ChromeのXで観察したものを基に、本文・ID・投稿者を架空のものに差し替えた最小例。X全体で同じ構造とは限らない。

| 画面 | 投稿を見分ける目印 | 見本 |
| --- | --- | --- |
| 旧タイムライン | `article[data-testid="tweet"]` | [旧UI](../test/fixtures/tweet-normal.html) |
| 中間世代のタイムライン | `article` と投稿リンク・`time` | [中間UI](../test/fixtures/tweet-new-ui-normal.html) |
| 現行タイムライン（引用付き） | `div[role="article"]` 直下の投稿リンク。内側の `article[role="none"]` や引用を独立した投稿として数えない | [タイムライン](../test/fixtures/tweet-current-timeline.html) |
| 現行の個別ポスト | `article` 自身が現在のページと一致する投稿リンクを持つ。時刻タグは不要 | [個別ポスト](../test/fixtures/tweet-current-status.html) |

本文の `lang` / `dir`、投稿者アイコン、引用、画像やリンクカードなどは、今回の症状を再現する最小限だけを残す。クラス名・連番のDOM ID・生成された識別子は、区別に不可欠だと確認できた場合に限って一般化して残す。

## 次に壊れたとき

1. どの画面・投稿タイプで壊れるかを確認。見本の近いものと比べ、投稿ラッパー、自分の投稿リンク、本文、引用、画像のうち変わった箇所だけを切り出す。
2. 実際のスナップショットはコミットしない。テストでは架空の名前・本文・投稿ID・画像パスに置換し、トークン・Cookie・埋め込み初期データ・追跡パラメータ・私的な投稿や設定を含めない。HTMLはローカルのテスト入力とし、外部画像やスクリプトを取得しない。
3. 既存の見本はできる限り残し、旧構造を壊さない再発テストを追加。引用を別投稿として数えない、画像のリンクを投稿IDにしない、といった「判定しない」側も確認する。
4. `npm test` で再現・修正を確認し、Chromeの該当画面でも見る。確認日と画面をメモに追記する。

### Timeline repost (2026-12-27)

`tweet-current-repost.html` records the extra nested `article[role="none"]` around the original body. Treat that wrapper as presentational for body ownership; a nested quote link remains a separate boundary. A quote-only repost must not become author text. The fixture contains only synthetic content.

### Auto-translated timeline post (2026-12-27)

The Software list under `/home` can render a translated post in
`div.text-body[dir="auto"] > span[id]` without a `lang` attribute.
`tweet-current-translated.html` captures that shape and excludes other
directional labels and link cards. List changes may make already-present
posts visible without changing their markup, so the trial also listens for
viewport entry instead of relying on DOM changes and scroll alone.

Both filter modes share the author/quote classifier in `dom/extract.ts`.
The conventional filter can fall back to older layouts; the trial requires
a single structured author body and does not evaluate quote-only posts.
