import { listNotices, publishNotice } from './notices.mjs'
import { readClub } from './sheets.mjs'

const clubs = 'libertus yhsc yec yds lac glee gim sr poy ycc yfc yhbt yat hoe hoy yhd ppagazine vis ymc ylp yoc'.split(' ')
const encoder = new TextEncoder()
const hex = bytes => Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, '0')).join('')
export const sha = async bytes => hex(await crypto.subtle.digest('SHA-256', bytes))
const random = size => hex(crypto.getRandomValues(new Uint8Array(size)))
const now = () => Math.floor(Date.now() / 1000)
const usernamePattern = /^[a-z0-9._-]{2,32}$/

export class RequestError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

async function derive(password, salt, legacy = false) {
  let material = encoder.encode(password)
  const bytes = Uint8Array.from(salt.match(/../g), x => parseInt(x, 16))
  const iterations = legacy ? 600000 : 100000
  for (let round = 0; round < (legacy ? 1 : 6); round++) {
    const key = await crypto.subtle.importKey('raw', material, 'PBKDF2', false, ['deriveBits'])
    material = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes, iterations }, key, 256)
  }
  return hex(material)
}

export async function passwordHash(password) {
  if (typeof password !== 'string' || password.length < 12 || encoder.encode(password).length > 128) {
    throw new RequestError(400, 'Mật khẩu cần ít nhất 12 ký tự và tối đa 128 byte.')
  }
  const salt = random(16)
  return 'v2:' + salt + ':' + await derive(password, salt)
}

async function passwordMatches(password, stored, initial) {
  if (typeof password !== 'string' || encoder.encode(password).length > 128) return false
  let actual, expected
  if (stored === 'initial') {
    if (!initial || initial.length < 12) return false
    actual = await sha(encoder.encode(password))
    expected = await sha(encoder.encode(initial))
  } else {
    const legacy = !stored.startsWith('v2:')
    const fields = stored.split(':')
    expected = fields.at(-1)
    actual = await derive(password, fields.at(-2), legacy)
  }
  let mismatch = actual.length ^ expected.length
  for (let i = 0; i < actual.length; i++) mismatch |= actual.charCodeAt(i) ^ expected.charCodeAt(i)
  return mismatch === 0
}

export async function rate(db, key, period, max) {
  const bucket = Math.floor(now() / period)
  const hit = await db.prepare(`INSERT INTO limits VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET count = CASE WHEN bucket = excluded.bucket THEN count + 1 ELSE 1 END,
    bucket = excluded.bucket RETURNING count`).bind(key, bucket).first()
  if (hit.count > max) throw new RequestError(429, 'Bạn thao tác quá nhanh. Vui lòng thử lại sau.')
}

async function session(db, raw) {
  if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw)) {
    throw new RequestError(401, 'Phiên đăng nhập đã hết.')
  }
  const hash = await sha(encoder.encode(raw))
  const user = await db.prepare(`SELECT a.* FROM sessions s JOIN accounts a USING(username)
    WHERE s.token_hash = ? AND s.expires > ? AND s.version = a.version AND a.enabled = 1`).bind(hash, now()).first()
  if (!user) throw new RequestError(401, 'Phiên đăng nhập đã hết.')
  return user
}

async function rpc(request, env) {
  let p
  try {
    const body = await readBody(request, 4096)
    p = JSON.parse(new TextDecoder().decode(body))
    if (!p || typeof p !== 'object') throw Error()
  } catch (error) {
    if (error instanceof RequestError) throw error
    throw new RequestError(400, 'Dữ liệu không hợp lệ.')
  }
  const db = env.DB
  if (!db?.prepare) throw new RequestError(503, 'Worker chưa kết nối với cơ sở dữ liệu D1 (DB).')
  if (p.action === 'login') {
    if (typeof p.user !== 'string' || !usernamePattern.test(p.user)) {
      throw new RequestError(400, 'Thông tin đăng nhập chưa đúng.')
    }
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
    await rate(db, 'ip:' + await sha(encoder.encode(ip)), 300, 30)
    await rate(db, 'user:' + p.user, 300, 8)
    if (p.user === 'bch' && env.INITIAL_BCH_PASSWORD) {
      const existing = await db.prepare("SELECT username FROM accounts WHERE club = '*'").first()
      if (!existing) {
        if (env.INITIAL_BCH_PASSWORD.length < 12 || encoder.encode(env.INITIAL_BCH_PASSWORD).length > 128) {
          throw new RequestError(503, 'Mật khẩu khởi tạo BCH cần ít nhất 12 ký tự và tối đa 128 byte.')
        }
        const hash = 'initial'
        await db.prepare("INSERT OR IGNORE INTO accounts(username,club,password,version) VALUES ('bch','*',?,?)")
          .bind(hash, random(16)).run()
      }
    }
    const a = await db.prepare('SELECT * FROM accounts WHERE username = ?').bind(p.user).first()
    const dummy = 'v2:' + '0'.repeat(32) + ':' + '0'.repeat(64)
    const valid = await passwordMatches(p.password, a?.password || dummy, a?.club === '*' ? env.INITIAL_BCH_PASSWORD : undefined)
    if (!valid || !a?.enabled) throw new RequestError(401, 'Thông tin đăng nhập chưa đúng.')
    const token = random(32)
    await db.batch([
      db.prepare('DELETE FROM sessions WHERE expires <= ?').bind(now()),
      db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').bind(await sha(encoder.encode(token)), a.username, a.version, now() + 7200)
    ])
    return { token, club: a.club }
  }
  const a = await session(db, p.token)
  const club = a.club === '*' ? p.club : a.club
  if (p.action === 'logout') {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha(encoder.encode(p.token))).run()
    return true
  }
  if (p.action === 'change') {
    await rate(db, 'change:' + a.username, 300, 6)
    if (!await passwordMatches(p.old, a.password, a.club === '*' ? env.INITIAL_BCH_PASSWORD : undefined)) throw new RequestError(400, 'Mật khẩu hiện tại chưa đúng.')
    const changed = await db.prepare('UPDATE accounts SET password = ?, version = ? WHERE username = ? AND version = ?')
      .bind(await passwordHash(p.password), random(16), a.username, a.version).run()
    if (!changed.meta.changes) throw new RequestError(409, 'Tài khoản vừa thay đổi. Hãy đăng nhập lại.')
    return true
  }
  if (!clubs.includes(club)) throw new RequestError(400, 'Mã CLB không hợp lệ.')
  if (a.club === '*' && p.action === 'toggle') {
    await db.prepare('UPDATE accounts SET enabled = 1 - enabled, version = ? WHERE club = ?').bind(random(16), club).run()
    return true
  }
  if (a.club === '*' && p.action === 'save') {
    if (typeof p.user !== 'string' || !usernamePattern.test(p.user) || p.user === 'bch') {
      throw new RequestError(400, 'Tên tài khoản không hợp lệ.')
    }
    const password = await passwordHash(p.password)
    const result = await db.prepare(`INSERT INTO accounts(username, club, password, version) VALUES (?, ?, ?, ?)
      ON CONFLICT DO UPDATE SET password = excluded.password, version = excluded.version
      WHERE accounts.username = excluded.username AND accounts.club = excluded.club`)
      .bind(p.user, club, password, random(16)).run()
    if (!result.meta.changes) throw new RequestError(409, 'Tài khoản hoặc CLB đã được gán.')
    return true
  }
  if (p.action !== 'read') throw new RequestError(403, 'Tài khoản không có quyền thực hiện.')
  let data
  try {
    data = await readClub(env, club)
  } catch {
    data = { org: [], rows: [], unavailable: true }
  }
  if (a.club === '*') {
    const { results } = await db.prepare('SELECT username, club, enabled FROM accounts').all()
    data.users = results.map(x => [x.username, x.club, x.enabled])
  }
  return data
}

export async function readBody(request, max) {
  const chunks = []
  let size = 0
  if (!request.body) return new Uint8Array()
  for await (const part of request.body) {
    size += part.byteLength
    if (size > max) throw new RequestError(413, 'Dữ liệu vượt quá dung lượng cho phép.')
    chunks.push(part)
  }
  const result = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    result.set(chunk, offset)
    offset += chunk.byteLength
  }
  return result
}

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname
    const origin = request.headers.get('Origin')
    if (path === '/health' && request.method === 'GET') {
      return Response.json({ ok: true })
    }
    if (origin !== env.SITE_ORIGIN) return new Response(null, { status: 403 })
    const headers = {
      'Access-Control-Allow-Origin': env.SITE_ORIGIN,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Cache-Control': 'no-store',
      Vary: 'Origin'
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    try {
      let data
      if (path === '/api' && request.method === 'POST') data = await rpc(request, env)
      else if (path === '/notices' && ['GET', 'POST'].includes(request.method)) {
        const token = request.headers.get('Authorization')?.split(' ')[1]
        const account = await session(env.DB, token)
        data = request.method === 'GET'
          ? await listNotices(request, env.DB, account)
          : await publishNotice(request, env.DB, account, clubs)
      } else throw new RequestError(404, 'Không tìm thấy chức năng.')
      return Response.json({ data }, { headers })
    } catch (error) {
      if (!(error instanceof RequestError)) {
        console.error('Request failed', path, error.name, error.stack?.split('\n')[1])
      }
      const status = error instanceof RequestError ? error.status : 500
      const message = status === 500 ? 'Hệ thống tạm thời không xử lý được yêu cầu.' : error.message
      return Response.json({ error: message }, { status, headers })
    }
  }
}

