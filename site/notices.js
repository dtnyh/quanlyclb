function showNotices(panel) {
  const signedInToken = token
  const isAdmin = admin
  panel.innerHTML = isAdmin ? `
    <h2>Thông báo</h2>
    <form id="notice-form">
      <label>Tiêu đề<input name="title" required maxlength="150"></label>
      <label>Nội dung<textarea name="message" required maxlength="3000" rows="5"></textarea></label>
      <label>Link nộp tài liệu (không bắt buộc)<input name="url" type="url" maxlength="2048" placeholder="https://"></label>
      <fieldset>
        <legend>CLB nhận thông báo</legend>
        <div class="line"><button type="button" id="notice-all">Chọn tất cả</button><button type="button" id="notice-clear">Bỏ chọn tất cả</button><span id="notice-count" aria-live="polite"></span></div>
        <div class="notice-clubs">${Object.entries(clubGroups).map(([group, members]) => `
          <div><strong>${esc(group)}</strong>${Object.entries(members).map(([id, name]) => `
            <label><input name="recipient" type="checkbox" value="${id}"> ${esc(name)}</label>`).join('')}</div>`).join('')}</div>
      </fieldset>
      <button type="submit">Gửi thông báo</button>
      <p role="status" id="notice-status"></p>
    </form>
    <h3>Thông báo đã gửi</h3>` : '<h2>Thông báo từ BCH Đoàn trường</h2>'
  panel.insertAdjacentHTML('beforeend', '<div id="notice-results" aria-live="polite"></div>')
  const output = panel.querySelector('#notice-results')
  let listVersion = 0

  async function call(query = '', options = {}) {
    const response = await fetch(apiOrigin + '/notices' + query, {
      ...options, redirect: 'error', credentials: 'omit',
      headers: { ...options.headers, Authorization: 'Bearer ' + signedInToken }
    })
    const payload = await response.json()
    if (!response.ok) throw Error(payload.error || 'Không xử lý được thông báo.')
    return payload.data
  }

  async function list(page = 0) {
    const current = ++listVersion
    output.textContent = 'Đang tải thông báo…'
    try {
      const { rows, more } = demo ? {
        rows: [{ title:'Nộp báo cáo hoạt động tháng', message:'Các CLB tổng hợp hoạt động và nộp báo cáo theo hướng dẫn của BCH.', submission_url:'', published_at:Date.now(), recipients:'yhsc' }], more:false
      } : await call('?page=' + page)
      if (current !== listVersion) return
      output.innerHTML = rows.map(row => {
        const date = new Intl.DateTimeFormat('vi-VN', { dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Ho_Chi_Minh' }).format(row.published_at)
        const recipients = isAdmin && row.recipients ? '<p><b>Đã gửi đến</b> ' + esc(row.recipients.split(',').map(id => clubNames[id] || id).join(', ')) + '</p>' : ''
        const link = row.submission_url?.startsWith('https://')
          ? '<a href="' + esc(row.submission_url) + '" target="_blank" rel="noopener noreferrer">Mở link nộp tài liệu ↗</a>' : ''
        return '<div class="notice-item"><h3>' + esc(row.title) + '</h3><time>' + esc(date) + '</time><p class="notice-text">' + esc(row.message) + '</p>' + recipients + link + '</div>'
      }).join('') || '<p>Chưa có thông báo.</p>'
      if (page || more) output.insertAdjacentHTML('beforeend', '<p>' + (page ? '<button id="notice-prev">Trang trước</button> ' : '') +
        (more ? '<button id="notice-next">Trang sau</button>' : '') + '</p>')
      output.querySelector('#notice-prev')?.addEventListener('click', () => list(page - 1))
      output.querySelector('#notice-next')?.addEventListener('click', () => list(page + 1))
    } catch (error) {
      if (current === listVersion) output.textContent = error.message
    }
  }

  const form = panel.querySelector('#notice-form')
  if (form) {
    const status = panel.querySelector('#notice-status')
    const checkboxes = [...form.querySelectorAll('input[type=checkbox]')]
    const count = () => {
      panel.querySelector('#notice-count').textContent = checkboxes.filter(box => box.checked).length + '/' + checkboxes.length + ' CLB được chọn'
    }
    let id
    form.oninput = () => { id = undefined; count() }
    for (const [selector, checked] of [['#notice-all', true], ['#notice-clear', false]]) {
      panel.querySelector(selector).onclick = () => {
        checkboxes.forEach(box => { box.checked = checked })
        id = undefined
        count()
      }
    }
    count()
    form.onsubmit = async event => {
      event.preventDefault()
      const values = new FormData(form)
      const clubs = values.getAll('recipient')
      if (!clubs.length) { status.textContent = 'Chọn ít nhất một CLB nhận thông báo.'; return }
      if (demo) { status.textContent = 'Bản xem thử chưa gửi thông báo.'; return }
      id ||= crypto.randomUUID()
      const controls = [...form.elements].filter(x => 'disabled' in x)
      controls.forEach(x => { x.disabled = true })
      status.textContent = 'Đang gửi…'
      try {
        const result = await call('', {
          method:'POST', headers:{ 'Content-Type':'application/json' },
          body:JSON.stringify({ id, title:values.get('title'), message:values.get('message'), url:values.get('url'), clubs })
        })
        status.textContent = 'Đã gửi thông báo đến ' + result.count + ' CLB.'
        form.reset()
        id = undefined
        count()
        await list()
      } catch (error) {
        status.textContent = error.message
      } finally {
        controls.forEach(x => { x.disabled = false })
      }
    }
  }
  list()
}
