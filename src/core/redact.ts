const MASK = '[REDACTED_SECRET]'

// Redact before clipping or splitting lines. An unterminated private key hides the rest.
const patterns = [
  /-----BEGIN (?:[A-Z0-9-]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9-]+ )*PRIVATE KEY-----|$)/gi,
  /(?:authorization[ \t]*:[ \t]*bearer\b|(?:set-)?cookie[ \t]*:)[^\r\n]*/gi,
  /\bBearer[ \t]+[a-z0-9._~+\/=-]+/gi,
  /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|rediss?):\/\/[^\s/:@]*:[^\s/]+@[^\s"'<>]*/gi,
  /\b(?:[a-z0-9_]*_)?(?:api_key|secret|token|password|private_key)[ \t]*=[ \t]*(?=\S)[^\r\n]+/gi,
  /\b(?:sk-(?:ant-)?|AIza|ghp_|github_pat_|AKIA)[a-zA-Z0-9._~+\/=-]+/g,
]

export function redact(text: string): string {
  // Whole-line credentials and incomplete keys can include the draft's trailing whitespace.
  for (const pattern of patterns) text = text.replace(pattern, value => MASK + value.slice(value.trimEnd().length))
  return text
}
