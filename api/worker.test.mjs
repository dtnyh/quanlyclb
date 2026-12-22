import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import worker, { passwordHash } from './worker.mjs'

test('BCH publishes only to checked CLBs and clients cannot publish or read other recipients', async t => {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  for (const name of ['0001','0002']) {
    sql.exec(readFileSync(new URL('./migrations/' + name + '.sql', import.meta.url), 'utf8'))
  }
  function wrap(statement, args = []) {
    return {
      bind: (...values) => wrap(statement, values),
      first: async () => statement.get(...args),
      all: async () => ({ results: statement.all(...args) }),
      run: async () => ({ meta: { changes: statement.run(...args).changes } })
    }
  }
  const env = { SITE_ORIGIN: 'https://dtnyh.github.io', DB: {
    prepare: query => wrap(sql.prepare(query)), batch: x => Promise.all(x.map(s => s.run()))
  }}
  const password = 'a test password 1234'
  const hash = await passwordHash(password)
  for (const [account, club] of [['club1','yec'],['club2','yhsc'],['club3','yds'],['bch','*']]) {
    sql.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, 1)').run(account, club, hash, '1')
  }
  function call(path, { method='GET', token, body }={}) {
    const headers = { Origin:env.SITE_ORIGIN }
    if (token) headers.Authorization = 'Bearer ' + token
    return worker.fetch(new Request('https://worker.example' + path, {
      method, headers, body: body && JSON.stringify(body)
    }), env)
  }
  async function login(user) {
    const res = await call('/api', { method:'POST', body:{ action:'login', user, password } })
    assert.equal(res.status, 200)
    return (await res.json()).data.token
  }
  const club1 = await login('club1')
  const club2 = await login('club2')
  const club3 = await login('club3')
  const bch = await login('bch')
  const body = { id:crypto.randomUUID(), title:'Nộp báo cáo', message:'Hạn nộp thứ Sáu.', url:'https://example.com/submit', clubs:['yec','yds'] }
  const send = (token, data=body) => call('/notices', { method:'POST', token, body:data })
  assert.equal((await send()).status, 401)
  assert.equal((await send(club1)).status, 403)
  assert.equal((await send(bch, {...body, clubs:[]})).status, 400)
  assert.equal((await send(bch, {...body, url:'javascript:alert(1)'})).status, 400)
  assert.equal((await send(bch, {...body, clubs:['made-up']})).status, 400)
  assert.equal((await send(bch)).status, 200)
  assert.equal((await send(bch)).status, 200)
  assert.equal((await send(bch, {...body, clubs:['yhsc']})).status, 409)
  assert.equal((await send(bch, {...body, id:crypto.randomUUID(), url:'', clubs:['yds']})).status, 200)
  const rows = async (token, query='') => (await (await call('/notices' + query, {token})).json()).data.rows
  assert.equal((await rows(club2,'?club=yec')).length, 0)
  assert.equal((await rows(club1)).length, 1)
  assert.equal((await rows(club1))[0].submission_url, body.url)
  assert.equal((await rows(club1))[0].recipients, undefined)
  assert.equal((await rows(club3)).length, 2)
  assert.deepEqual((await rows(bch)).map(r=>r.recipients).sort(), ['yds','yds,yec'])
})

