# Masugrid のテーマ

Markdown の仕様書を Excel 方眼紙に変換する [Masugrid](https://github.com/ibuki-aizawa/masugrid) で使える、テーマのギャラリーです。

- **見て選ぶ:** https://ibuki-aizawa.github.io/masugrid-themes/
- **プレイグラウンドで使う:** https://ibuki-aizawa.github.io/masugrid/ の「テーマ」から、ここにあるテーマを選べます。
- **CLI で使う:** `theme.yaml` をダウンロードし、`--theme` で指定します。Masugrid 0.1.1 以上が要ります。

## 中身

テーマ1つにつき、`themes/` にフォルダーが1つあります。

| ファイル | 内容 |
| --- | --- |
| `theme.yaml` | テーマの設定。書ける項目は、[Masugrid の説明](https://github.com/ibuki-aizawa/masugrid#テーマ)のとおり |
| `meta.yaml` | 名前、説明、向く文書、作者、サンプルに使う2ページの番号 |
| `template.xlsx` | Excel テンプレート。付いているテーマにだけある |
| `preview.png` | サンプル画像。`npm run preview` で作る |

載せるテーマの決まりは次のとおりです。`npm test` と `npm run build` が確かめます。

- `theme.yaml` は 20 KB まで。`extends` に書けるのは `standard` と `mono` だけ
- Excel テンプレートを付けるときは、`excelTemplate: template.xlsx` と書く。マクロ、外部への参照、埋め込んだファイル、データの接続は使えない。載せるのは、使うものだけで作り直したもの
- `mermaid.variables` に書けるのは、色、数、フォントの名前だけ

## 投稿する

[投稿のページ](https://ibuki-aizawa.github.io/masugrid-themes/submit.html)で YAML か、Excel テンプレート付きの zip を選ぶと、プレビューを確かめてから、埋まった投稿フォームを GitHub で開けます。GitHub アカウントが要ります。

YAML を書かずに作るときは、[Masugrid Studio](https://ibuki-aizawa.github.io/masugrid-studio/) を使います。「エクスポート」の画面から、作ったテーマを持って投稿のページへ進めます。

1. フォームの確認の4つにチェックを入れて送ると、自動で検査します。直す所があれば、投稿への返事で知らせます。投稿を直すと、もう一度検査します。
2. 検査を通ると、サンプル画像が付いた掲載の依頼（pull request）が自動でできます。
3. 管理者が目で確かめて承認すると、数分で一覧とプレイグラウンドに出ます。取りやめるときは、投稿を閉じてください。

- テーマは [CC0 1.0](themes/LICENSE) で公開します。自分で作ったものだけを送ってください。
- **送った内容は、載る前から誰でも見られます。** 会社の名前、お客様の名前、個人情報を入れないでください。
- お客様や会社の様式を元にした Excel テンプレートは、公開の許可を得たものだけを送ってください。
- 載っているテーマの問題は、一覧の「問題を報告」から知らせてください。

### 投稿の仕組み

`.github/workflows/submission.yml` が、投稿を2つに分けて扱います。投稿は知らない人が書いたものなので、変換して画像にする所には書き込みの権限を渡さず、書き込む所では投稿を文字として運ぶだけにしています。どちらも、投稿の文字をシェルには渡しません。

添えられた Excel は、そのまま載せません。危ないものが入っていれば断り、入っていなければ、Masugrid が使う文字、罫線、色、画像だけを読み取って新しい Excel を作ります（`src/template.ts`）。画像も、中身が PNG か JPEG かを確かめ、表示に使わない情報を落とします（`src/image.ts`）。ブラウザーの投稿ページ、投稿の自動処理、`npm test` が同じ検査を使います。

リポジトリの Settings > Actions > General で「Allow GitHub Actions to create and approve pull requests」を有効にしておきます。

## 手元で組み立てる

Node.js 22.18 以上と、隣に置いた Masugrid を使います。

```sh
git clone https://github.com/ibuki-aizawa/masugrid.git
git clone https://github.com/ibuki-aizawa/masugrid-themes.git
(cd masugrid && npm install)
cd masugrid-themes
npm test
npm run build     # dist/ にページを作る
npm run preview   # サンプル画像を作り直す。LibreOffice、pdftoppm、IPA フォント（ゴシックと明朝）も要る
```

## ライセンス

テーマ（`themes/` の中）は [CC0 1.0](themes/LICENSE)、それ以外のコードは [Apache License 2.0](LICENSE) です。
