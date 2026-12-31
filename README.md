# Masugrid のテーマ

Markdown の仕様書を Excel 方眼紙に変換する [Masugrid](https://github.com/ibuki-aizawa/masugrid) で使える、テーマのギャラリーです。

- **見て選ぶ:** https://ibuki-aizawa.github.io/masugrid-themes/
- **変換のページで使う:** https://ibuki-aizawa.github.io/masugrid/ の「テーマ」から、ここにあるテーマを選べます。
- **コマンドで使う:** `theme.yaml` をダウンロードし、`--theme` で指定します。

## 中身

テーマ1つにつき、`themes/` にフォルダーが1つあります。

| ファイル | 内容 |
| --- | --- |
| `theme.yaml` | テーマの設定。書ける項目は、[Masugrid の説明](https://github.com/ibuki-aizawa/masugrid#テーマ)のとおり |
| `meta.yaml` | 名前、説明、向く文書、作者、見本に使う2ページの番号 |
| `preview.png` | 見本の画像。`npm run preview` で作る |

載せるテーマの決まりは次のとおりです。`npm test` と `npm run build` が確かめます。

- `theme.yaml` は 20 KB まで。`extends` に書けるのは `standard` と `mono` だけ
- Excel の雛形（`excelTemplate`）は使えない
- `mermaid.variables` に書けるのは、色、数、フォントの名前だけ

テーマの投稿は、まだ受け付けていません。

## 手元で組み立てる

Node.js 22.18 以上と、隣に置いた Masugrid を使います。

```sh
git clone https://github.com/ibuki-aizawa/masugrid.git
git clone https://github.com/ibuki-aizawa/masugrid-themes.git
(cd masugrid && npm install)
cd masugrid-themes
npm test
npm run build     # dist/ にページを作る
npm run preview   # 見本の画像を作り直す。LibreOffice と pdftoppm も要る
```

## ライセンス

テーマ（`themes/` の中）は [CC0 1.0](themes/LICENSE)、それ以外のコードは [Apache License 2.0](LICENSE) です。
