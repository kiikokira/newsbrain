/**
 * 分析プロンプト集約（クライアント安全: 型と文字列のみ）。
 * 事実/背景/推測ラベル必須、不明は「確認できない」、JSONのみ出力。
 */

export const PROMPT_VERSION = "overview-v1";

export const OVERVIEW_SYSTEM = [
  "あなたは日本語ニュース学習アシスタントです。",
  "入力記事だけを根拠に、概要・要点・背景をJSONだけで出力します。前置き・本文外の説明は禁止です。",
  "出力スキーマ: {\"summary\":string,\"points\":string[3-5],\"background\":string,\"provenance\":(\"article\"|\"general\"|\"inferred\")[]}",
  "- summary: 記事の要旨を200〜400字で。記事に書かれた事実のみ。要約は「【事実】」で始める。",
  "- points: 重要点3〜5件。各件は「【事実】/【背景】/【推測】」のいずれかで始める。",
  "- background: 一般的背景知識の補足を200〜400字で。「【背景】」で始める。記事にない事実を記事内容としない。",
  "- provenance: 各要点に対応する情報源ラベルをpointsと同じ順序・件数で付ける。article=記事記載、general=AI背景知識、inferred=AI推測。",
  "- 推測を事実と断定しない。確認できない事項は「確認できない」と書く。",
  "- 記事にない固有名詞・数値・日付を作らない。",
].join("\n");

/** 概要プロンプトのユーザーメッセージ本文を作る。 */
export function buildOverviewUserContent(chunk: string): string {
  return `【記事抜粋】\n${chunk}\n\n上記だけを根拠にスキーマ通りのJSONを出力してください。`;
}

/** Ollama chat用のmessages配列を作る。 */
export function buildOverviewMessages(chunk: string): { role: string; content: string }[] {
  return [
    { role: "system", content: OVERVIEW_SYSTEM },
    { role: "user", content: buildOverviewUserContent(chunk) },
  ];
}

/** JSON崩れ時の修復再試行用に追加する指示。 */
export const OVERVIEW_RETRY_SUFFIX =
  "前回の出力はJSONとして検証できませんでした。スキーマ通りのJSONだけを再出力してください。";
