/**
 * 抜粋の文境界ヘルパー（クライアント安全: node専用APIなし）。
 * 逐次カーソル方式で「最大chars文字」を文末区切りで切り分け、
 * 区切りが見つからない（または近すぎる）場合は正確にchars文字で硬切りする。
 * データに省略記号は付けない（省略の表現はUI側の注記で行う）。
 * 既定値は lib/cache.ts の EXCERPT_CHARS / EXCERPT_COUNT と同じ値だが、
 * ここではローカルに持つ（cache.ts との相互importによる循環を避けるため）。
 */

/** 文末とみなす区切り。 */
const SENTENCE_ENDS = ["。", "！", "？", "!", "?"];

/** 区切り文字の直後に続く閉じ括弧・閉じ引用符（「引用。」の」など）。区切りに含めて次の抜粋頭に残さない。 */
const CLOSERS = new Set(["）", "」", "』", "】", "〉", "》", "〕"]);

/** 区切り位置がこの件の先頭からこの距離未満なら、文境界として使わず硬切りする。 */
const MIN_SENTENCE_HEAD = 200;

/** 1件あたりの既定文字数。 */
const DEFAULT_EXCERPT_CHARS = 500;

/** 返す既定の最大件数。 */
const DEFAULT_EXCERPT_COUNT = 3;

/** 空白を半角1に畳んで前後を落とす（他ヘルパーと同じ正規化）。 */
function normalize(text: string): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/**
 * 本文を文境界で最大count件に切り出す（1件あたり最大chars文字）。
 * 各件は「区切り文字を含む文末」で終わるか、区切りが無い場合は正確な
 * chars文字の硬切り。連結結果は必ず正規化原文の先頭からの連続部分。
 */
export function buildSentenceExcerpts(
  text: string,
  chars: number = DEFAULT_EXCERPT_CHARS,
  count: number = DEFAULT_EXCERPT_COUNT,
): string[] {
  const normalized = normalize(text);
  if (normalized === "") return [];
  const limit = Math.max(0, Math.floor(chars));
  const maxCount = Math.max(0, Math.floor(count));
  if (limit === 0 || maxCount === 0) return [];
  const excerpts: string[] = [];
  let cursor = 0;
  for (let i = 0; i < maxCount; i++) {
    const part = normalized.slice(cursor, cursor + limit);
    if (part === "") break;
    // 直近の文末区切りを探す（区切り文字は切位置に含める）。
    let cut = -1;
    for (const sep of SENTENCE_ENDS) {
      cut = Math.max(cut, part.lastIndexOf(sep));
    }
    if (cut >= MIN_SENTENCE_HEAD) {
      let end = cut + 1;
      while (end < part.length && CLOSERS.has(part[end])) end++;
      excerpts.push(part.slice(0, end));
      cursor += end;
    } else {
      // 区切りが無い／近すぎる: 正確なまま硬切りする（末尾なら残り切り）。
      excerpts.push(part);
      cursor += part.length;
    }
  }
  return excerpts;
}

/**
 * 抜粋が上限を超えて省略されたかどうか。
 * 正規化原文の長さより抜粋の連結が短いとき（＝末尾が途中で切られたとき）true。
 */
export function isExcerptTruncated(originalText: string, excerpts: string[]): boolean {
  const normalized = normalize(originalText);
  const joined = (excerpts ?? []).join("");
  return normalized.length > joined.length;
}
