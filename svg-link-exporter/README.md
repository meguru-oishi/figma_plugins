# <img src="./assets/icon-128.png" alt="" width="56" align="middle"> SVG Link Exporter

![SVG Link Exporterのサムネイル](./assets/thumbnail-1920x1080.png)

Figmaのレイヤー名と任意のベースURLからリンクを生成し、クリック領域を含むSVGを書き出すプラグインです。

## 使い方

1. 通常リンクとして使う場合は、プラグインでベースURLを設定する
2. ラベルを囲むフレーム名を `link:パス` に変更する
3. 書き出したいフレームを1つ以上選択する
4. フレームごとにSVGの説明とリンク種別を確認する
5. 「選択フレームを書き出す」を押す

検出された対象はフレームごとに表示され、プラグインUIのラジオボタンから「URL」と「アンカー」を個別に切り替えられます。全体とフレーム単位の一括切り替えにも対応しています。選択した種別はFigmaファイル内に保存されます。

「レイヤー名をSVG IDに含める」は既定でオフです。有効にすると、Figmaのレイヤー名をID属性に含めて書き出します。

SVG全体の `aria-label` はプラグインUIからフレームごとに任意設定できます。SVGのネイティブなロールを維持するため、`role` 属性は追加しません。

複数フレームの書き出し時は、すべてのSVGを `svg-link-export.zip` にまとめて保存します。単一フレームの場合はSVGを直接保存します。

例えばベースURLを `https://www.example.com/onsen/` に設定した場合、`link:sample_onsen` は次のURLになります。

`https://www.example.com/onsen/sample_onsen/`

`link:access` をUIで「アンカー」に設定すると、ページ内アンカーへのリンクとして次の値になります。アンカーリンクだけを使う場合、ベースURLの設定は不要です。

`#access`

アクセシビリティ用の日本語名には、フレーム内で最初に見つかったテキストを使用します。`link:` がないレイヤーはリンク対象になりません。

以前の `anchor:` 形式も読み込めます。UIで種別を変更すると `link:` 形式に自動的に統一されます。

従来の `link:yunokawa_onsen|湯の川温泉` 形式にも対応しています。

Figmaのレイヤー名はリンク判定に使用します。書き出したSVGのIDへの出力は設定で切り替えられ、既定では含めません。

ベースURLはFigmaの `clientStorage` にローカル保存されます。

## 開発

```bash
cd ..
npm install
npm run dev
```

Viteと開発コマンドはリポジトリのルートで管理しています。`npm run dev` はFigma側とUI側を監視ビルドします。配布用ビルドは `npm run build` です。

UIは `src/ui/ui.html`、`src/ui/main.ts`、`src/ui/styles.css` に分割し、ビルド時に `dist/ui.html` へひとつにまとめます。

Figmaデスクトップ版の `Plugins > Development > Import plugin from manifest...` から、このディレクトリの `manifest.json` を読み込みます。
