# WebP Base64 Exporter

選択した1つのレイヤーをWebPに変換し、Base64 Data URLとしてコピーします。画像はプラグイン内で処理され、外部へ送信されません。

## セットアップ

リポジトリのルートで `npm install` の後、`npm run build:webp` を実行します。Figmaデスクトップ版の `Plugins > Development > Import plugin from manifest...` から、このディレクトリの `manifest.json` を読み込みます。公開する場合はFigmaでプラグインIDを発行してください。

## 使い方

1. Figmaで書き出したいレイヤーを1つ選択します。
2. 元画像のPNGプレビューが表示されたら、画質（10%〜100%、10%刻み、初期値80%）と解像度（1xまたは2x、初期値2x）を設定します。
3. 「WebPを生成」を押し、PNGとWebPのプレビューやファイルサイズを比較します。「拡大して比較」では画像を100%で表示し、PNGとWebPを切り替えられます。
4. 「Data URLをコピー」を押します。「Data URLの詳細」から値を確認できます。コピーできない場合はData URLを手動で選択してコピーしてください。

透過部分は保持されます。画質を変更するとWebPの結果が消去され、解像度や選択を変更するとPNGも再取得されます。選択中のレイヤーやその子要素の変更時にもプレビューを更新します。WebP出力に対応しない環境や、Figmaで画像として書き出せないレイヤーではエラーを表示します。

`npm run build:webp:plugin` と `npm run build:webp:ui` でそれぞれ個別にビルドできます。Mainのビルドは `dist` を初期化するため、両方を手動で実行するときはMain、UIの順に実行してください。

`npm run test:webp` で、Figma APIを模したMainの回帰テストを実行できます。
