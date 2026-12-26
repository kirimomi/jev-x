# jev-x

> **Jev (TypeSafe AI)** / **Gemini Decision 2 (Decisions API)** を活用した、X (旧Twitter) のリアルタイム・コンテンツフィルタリング Chrome 拡張機能

---

## 🚀 インストール方法

> **⚠️ 注意: Jev (TypeSafe AI) または Gemini API のAPIキーが必要です**
> 拡張機能をインストール後、設定画面から使用する評価エンジンと API キーを設定してください。

1. **[Releases ページ](https://github.com/kirimomi/jev-x/releases)** から最新版の ZIP ファイルをダウンロードして解凍します。
2. Google Chrome で `chrome://extensions/` を開き、右上の **「デベロッパー モード」** を ON にします。
3. **「パッケージ化されていない拡張機能を読み込む」** から解凍したフォルダを選択します。

---

## 観察モード

設定ページの「使い方」から「観察する」を選ぶと、投稿を自動で隠さず、判定APIや画像解析も使いません。投稿者アイコンにカーソルを合わせて `−` を押したときだけ、投稿IDをこのブラウザに記録します（最大100件）。同じボタンや設定の記録一覧で取り消せます。投稿本文や画像は保存しません。

新規インストール時は観察モードです。以前から使っている場合は設定を引き継ぎ、必要に応じてモードを切り替えられます。上のAPIキーは従来のフィルタを使う場合のみ必要です。

## 🛠️ 開発・ビルド方法

Node.js (20+) および npm (10+) 環境が必要です。

```bash
# 依存関係のインストール
npm ci

# ビルド（dist/ に拡張機能一式を出力）
npm run build

# ユニットテスト・Lint
npm test
npm run lint

# 判定エンジンの精度検証ベンチマーク（要 .env に TYPESAFE_API_KEY または GEMINI_API_KEY）
npm run test:filter
npm run test:filter -- --engine=decisions
```

Xの画面変更に対応する手順は [投稿DOMの見本](doc/X_DOM_FIXTURES.md) を参照してください。

詳細な仕様やアーキテクチャについては [`doc/SPECIFICATION.md`](doc/SPECIFICATION.md) および [`doc/ARCHITECTURE.md`](doc/ARCHITECTURE.md) を参照してください。
