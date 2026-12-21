// unicode61 keeps an entire Han sentence in one token. Keep each query word a phrase,
// so an OR fallback never matches just one character of a multi-character word.
export function separateHanTokens(text: string): string {
  if (!/\p{Script=Han}/u.test(text)) {
    return text
  }
  return text.replace(
    /(?<=\p{Script=Han})(?=[\p{L}\p{N}_.+/-])|(?<=[\p{L}\p{N}_.+/-])(?=\p{Script=Han})/gu,
    '\u200b'
  )
}

export function restoreHanSnippet(text: string): string {
  return text.replaceAll('\u200b', '')
}
