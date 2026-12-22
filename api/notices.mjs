import { RequestError, readBody } from './worker.mjs'

const pageSize = 20

export async function listNotices(request, db, account) {
  const value = new URL(request.url).searchParams.get('page')
  const page = Math.max(0, Math.min(10000, Number.parseInt(value, 10) || 0))
  const isAdmin = account.club === '*'
  const scope = isAdmin ? '' : 'WHERE EXISTS (SELECT 1 FROM notice_recipients r WHERE r.notice_id = n.id AND r.club = ?)'
  const columns = isAdmin ? ", (SELECT group_concat(r.club, ',') FROM notice_recipients r WHERE r.notice_id = n.id) AS recipients" : ''
  const { results } = await db.prepare(`SELECT n.* ${columns} FROM notices n ${scope}
    ORDER BY n.published_at DESC, n.id DESC LIMIT ? OFFSET ?`)
    .bind(...(isAdmin ? [] : [account.club]), pageSize + 1, page * pageSize).all()
  return { rows: results.slice(0, pageSize), more: results.length > pageSize }
}

export async function publishNotice(request, db, account, clubIds) {
  if (account.club !== '*') throw new RequestError(403, 'Chỉ BCH được gửi thông báo.')
  let form
  const bytes = await readBody(request, 20000)
  try {
    form = JSON.parse(new TextDecoder().decode(bytes))
  } catch {
    throw new RequestError(400, 'Nội dung thông báo không hợp lệ.')
  }
  const id = form?.id
  const title = typeof form?.title === 'string' ? form.title.trim() : ''
  const message = typeof form?.message === 'string' ? form.message.trim() : ''
  const inputUrl = typeof form?.url === 'string' ? form.url.trim() : ''
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id) ||
      !title || title.length > 150 || !message || message.length > 3000) {
    throw new RequestError(400, 'Nhập tiêu đề tối đa 150 ký tự và nội dung tối đa 3.000 ký tự.')
  }
  if (!Array.isArray(form.clubs) || !form.clubs.length || form.clubs.length > clubIds.length ||
      form.clubs.some(club => !clubIds.includes(club))) {
    throw new RequestError(400, 'Chọn ít nhất một CLB hợp lệ.')
  }
  let url = ''
  if (inputUrl) {
    try {
      const destination = new URL(inputUrl)
      if (destination.protocol !== 'https:' || destination.username || destination.password || destination.href.length > 2048) throw Error()
      url = destination.href
    } catch {
      throw new RequestError(400, 'Link nộp tài liệu cần là một địa chỉ HTTPS hợp lệ.')
    }
  }
  const recipients = [...new Set(form.clubs)].sort()
  const publishedAt = Date.now()
  const existing = await db.prepare('SELECT id FROM notices WHERE id = ?').bind(id).first()
  if (!existing) {
    try {
      await db.batch([
        db.prepare('INSERT INTO notices VALUES (?, ?, ?, ?, ?)').bind(id, title, message, url, publishedAt),
        ...recipients.map(club => db.prepare('INSERT INTO notice_recipients VALUES (?, ?)').bind(id, club))
      ])
    } catch (error) {
      if (!await db.prepare('SELECT id FROM notices WHERE id = ?').bind(id).first()) throw error
    }
  }
  const saved = await db.prepare('SELECT * FROM notices WHERE id = ?').bind(id).first()
  const { results } = await db.prepare('SELECT club FROM notice_recipients WHERE notice_id = ? ORDER BY club').bind(id).all()
  if (saved.title !== title || saved.message !== message || saved.submission_url !== url || results.map(row => row.club).join() !== recipients.join()) {
    throw new RequestError(409, 'Mã gửi đã được dùng cho nội dung khác. Hãy sửa thông báo rồi gửi lại.')
  }
  return { id, count: recipients.length }
}
