import type { IndicatorType, Verdict } from '@/api/types'

const two = (n: number) => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** Timestamps are shown in UTC everywhere, as analysts compare them against logs. */
export const day = (s: string | number | Date) => { const d = new Date(s); return `${two(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` }
export const shortDay = (s: string | number | Date) => { const d = new Date(s); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}` }
export const stamp = (s: string | number | Date) => { const d = new Date(s); return `${day(d)}, ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} UTC` }
export function ago(s: string) {
  const m = Math.max(0, (Date.now() - +new Date(s)) / 60000)
  return m < 1 ? 'just now' : m < 60 ? `${Math.floor(m)} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`
}
export const pct = (n: number | null | undefined) => (n == null ? 'n/a' : `${Math.round(n * 100)}%`)
export const words = (s: string) => s.replace(/_/g, ' ')
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const middle = (s: string, n = 34) => (s.length <= n ? s : `${s.slice(0, Math.ceil(n * 0.6))}…${s.slice(-Math.floor(n * 0.3))}`)
export const TYPE: Record<IndicatorType | 'incident', string> = { domain: 'Domain', ipv4: 'IPv4', ipv6: 'IPv6', url: 'URL', hash: 'File hash', email: 'Email', certificate: 'Certificate', incident: 'Incident' }
export const VERDICT: Record<Verdict, { label: string; color: string }> = {
  malicious: { label: 'Malicious', color: '#ff5a1f' }, suspicious: { label: 'Suspicious', color: '#ffb15c' }, benign: { label: 'Benign', color: '#62d99b' }, unknown: { label: 'No verdict', color: '#7c7c82' },
}
export const CRITICAL = '#ff3939'
export const riskColor = (s: number | null) => (s == null ? '#7c7c82' : s >= 80 ? CRITICAL : s >= 60 ? '#ff5a1f' : s >= 40 ? '#ff8a32' : s >= 20 ? '#ffb15c' : '#62d99b')

/** Same rules the backend applies, used only for instant feedback while typing. The server decides. */
export function guessType(raw: string): IndicatorType | null {
  const s = raw.trim().replace(/\[\.\]|\(\.\)|\[dot\]/gi, '.').replace(/^hxxp/i, 'http').replace(/\[@\]|\[at\]/gi, '@')
  if (!s || /\s/.test(s)) return null
  if (/^cert:[0-9a-f]{64}$/i.test(s)) return 'certificate'
  if (/^([0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})$/i.test(s)) return 'hash'
  if (/^(https?|ftp):\/\/[^/]+/i.test(s)) return 'url'
  if (/^[^@]+@[a-z0-9.-]+\.[a-z0-9-]+$/i.test(s)) return 'email'
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(s)) return s.split('.').every((n) => +n < 256) ? 'ipv4' : null
  if (/^[0-9a-f:]+$/i.test(s) && s.split(':').length > 2) return 'ipv6'
  if (/^([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z][a-z0-9-]+\.?$/i.test(s)) return 'domain'
  return null
}
