# その他ドロワー開閉アニメーション — Short Design (2026-12-09)

## Intent / Why
- 下部ナビ「その他」タップで左ドロワーが一瞬で出現するのをやめ、開閉が追える自然な動きにする。
- ユーザー指定: パネルは左からスライド（200〜300ms ease-out）＋背景はふわっとフェード。

## Goals
- 開くとき: パネルが左からスライドイン、背景オーバーレイがフェードイン。
- 閉じるとき（×／背景タップ／リンク選択／その他再タップ）: 逆方向にスライドアウト＋フェードアウト。
- 既存の開閉トリガー・遷移先・アクセシビリティ属性（aria-expanded等）を維持。

## Non-goals / Anti-goals
- Non-goal: ボトムシート化、メニュー項目の並び替え、PC版サイドバーの変更。
- Anti-goal: アニメーション中に背後のページがスクロールできる、フォーカスが裏に抜ける、即時表示に戻る。

## Constraints
- 変更は `components/Sidebar.tsx` のみに限定。
- Tailwindの標準ユーティリティのみ（新規依存なし）。
- `prefers-reduced-motion` のユーザーにはアニメーションを無効化（`motion-reduce` 系で対応）。
- スマホ表示（`md:hidden` のドロワー部分）のみ対象。PC版 `aside` は触らない。

## Approaches
1. **常時マウント＋CSSトランジション（採用）**: ドロワーを常にDOMに置き、`translate-x-0/opacity-100` と `-translate-x-full/opacity-0`＋`pointer-events-none`＋`invisible` を `open` で切替、`transition-transform duration-300 ease-out` / `transition-opacity` を付与。閉じる時もアニメが見える。選定理由: 小さな差分で開閉両対応、条件レンダリングの即時表示問題を根本解決。
2. 不採用: `transition` だけ足す（`{open && ...}` のままではマウント瞬間に最終状態になるためアニメしない）。
3. 不採用: 新規アニメーションライブラリ導入（1箇所のため過剰）。

## Builderへの申送り
- `open` false時もDOM残置するため、背景オーバーレイは `pointer-events-none`＋`invisible` で操作・読み上げを遮断し、パネルは `aria-hidden={!open}`／フォーカス可能要素のタブ到達に注意。
- アンマウントはしない。エスケープ（Esc）で閉じるがあれば維持、なければ追加しない。
- 既存テスト (`npm test`) と `npm run typecheck` を通す。目視はスマホ幅で開閉両方向を確認。
