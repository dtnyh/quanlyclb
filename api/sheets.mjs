import { RequestError } from './worker.mjs'

const encoder = new TextEncoder()
const b64url = bytes => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
let cached

async function sheetsToken(env) {
  if (!env.GOOGLE_SERVICE_ACCOUNT_JSON) throw new RequestError(503, 'Hệ thống chưa kết nối Google Sheets.')
  const { client_email, private_key } = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON)
  if (cached?.email === client_email && cached.expires > Date.now()) return cached.token
  const raw = Uint8Array.from(atob(private_key.replace(/-----[^-]+-----|\s/g, '')), c => c.charCodeAt(0))
  const algo = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }
  const key = await crypto.subtle.importKey('pkcs8', raw, algo, false, ['sign'])
  const issued = Math.floor(Date.now() / 1000)
  const claims = { iss: client_email, aud: 'https://oauth2.googleapis.com/token', scope: 'https://www.googleapis.com/auth/spreadsheets.readonly', iat: issued, exp: issued + 3600 }
  const payload = b64url(encoder.encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))) + '.' + b64url(encoder.encode(JSON.stringify(claims)))
  const signature = await crypto.subtle.sign(algo, key, encoder.encode(payload))
  const result = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: payload + '.' + b64url(new Uint8Array(signature)) })
  })
  if (!result.ok) throw new RequestError(502, 'Chưa xác thực được kết nối Google Sheets.')
  const token = await result.json()
  cached = { email: client_email, token: token.access_token, expires: Date.now() + (token.expires_in - 120) * 1000 }
  return cached.token
}

export async function readClub(env, club) {
  const token = await sheetsToken(env)
  const sheet = env.SHEET_ID
  const url = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(sheet) + '/values:batchGet?ranges=CLB!A1:R&ranges=THANH_VIEN!A1:O'
  const result = await fetch(url, {
    headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(15000)
  })
  if (!result.ok) throw new RequestError(502, 'Chưa đọc được Google Sheets.')
  const [org = [], people = []] = (await result.json()).valueRanges.map(x => x.values)
  if (org[0]?.[2] !== 'Mã CLB' || people[0]?.[2] !== 'Mã CLB' || people[0]?.[14] !== 'Trạng thái' || people[0]?.[8] !== 'Email') {
    throw new RequestError(502, 'Cấu trúc Google Sheets không khớp.')
  }
  const match = row => row[1] === '2026-2027' && row[2] === club
  const profile = org.filter(match).at(-1) || []
  const rows = new Map()
  for (const row of people.filter(match)) {
    const identity = [5,7,8].map(i => String(row[i] || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' '))
    rows.set(identity.every(Boolean) ? JSON.stringify(identity) : Symbol(), row.slice(5, 15))
  }
  return { org: [3,4,5,6,7,9,10,11,12,14,15].map(i => profile[i] || ''), rows: [...rows.values()] }
}

