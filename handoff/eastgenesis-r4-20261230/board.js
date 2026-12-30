'use strict'
const get = selector => document.querySelector(selector)
const all = selector => Array.from(document.querySelectorAll(selector))
const cards = all('.issue')
const filters = all('[data-filter]')
const isTask = document.body.dataset.mode === 'tasks'
const search = get('#q')
const fields = ['group', 'status', 'priority'].map(id => get('#' + id))
const textCache = cards.map(card => card.textContent.toLowerCase().replace(/\s+/g,' '))
const visible = () => cards.filter(card => !card.hidden)
let active = '全部'
let printState = []

function matches(item) {
  if (active === '全部') return true
  if (isTask) return item.batch === active
  if (active === '本期') return item.scope === '本期'
  if (active === '本期待补') return item.scope === '本期' && item.state !== '专项通过'
  if (active === '仅开发实测') return item.scope === '本期' && item.linked === '0' && item.dev === '1'
  if (active === '仅 R3 基线') return item.scope === '本期' && item.linked === '0' && item.dev === '0'
  if (active === '同版已关联') return item.scope === '本期' && item.linked === '1'
  return active === item.state
}
function syncExpand() {
  const items = visible()
  const expanded = items.length > 0 && items.every(card => card.open)
  get('#expand').textContent = expanded ? '收起结果' : '展开结果'
  for (const id of ['#expand', '#export', '#print']) get(id).disabled = !items.length
}
function filter() {
  const words = search.value.trim().toLowerCase().split(/\s+/)
  const [group, state, priority] = fields.map(field => field.value)
  filters.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.filter === active)))
  cards.forEach((card, index) => {
    const item = card.dataset
    card.hidden = !(matches(item) && (!group || group === item.group) && (!state || state === item.state) &&
      (!priority || priority === item.priority) && words.every(word => textCache[index].includes(word)))
  })
  const count = visible().length
  get('#count').textContent = '显示 ' + count + ' / ' + cards.length + ' 项'
  get('#empty').hidden = count !== 0
  syncExpand()
}
function removeHash() {
  if (location.hash) history.replaceState(null, '', location.href.split('#')[0])
}
function reset() {
  active = '全部'
  search.value = ''
  fields.forEach(field => {field.value = ''})
  cards.forEach(card => {card.open = false})
  filter()
}
function position() {
  const card = document.getElementById(location.hash.slice(1))
  if (!card?.classList.contains('issue')) return
  if (card.hidden) reset()
  card.open = true
  card.querySelector('summary').focus({preventScroll:true})
  card.scrollIntoView({block:'start'})
}
filters.forEach(button => {
  button.onclick = () => {
    removeHash()
    active = button.dataset.filter
    filter()
  }
})
all('[data-jump]').forEach(button => {
  button.onclick = () => {
    removeHash()
    reset()
    get('#status').value = button.dataset.jump
    filter()
    get('#list').scrollIntoView()
    search.focus({preventScroll:true})
  }
})
search.oninput = () => {removeHash(); filter()}
fields.forEach(field => { field.onchange = () => {removeHash(); filter()} })
get('#reset').onclick = () => {removeHash(); reset(); search.focus()}
get('#expand').onclick = () => {
  const open = visible().some(card => !card.open)
  visible().forEach(card => {card.open = open})
  syncExpand()
}
cards.forEach(card => card.addEventListener('toggle', syncExpand))
document.addEventListener('click', event => {
  const a = event.target.closest('a[href^="#"]')
  if (a && a.hash === location.hash && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
    event.preventDefault()
    position()
  }
})
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return
  const item = event.target.closest('.issue[open]')
  if (item) {
    item.open = false
    item.querySelector('summary').focus()
    removeHash()
  }
})
window.addEventListener('hashchange', position)
window.addEventListener('beforeprint', () => {
  printState = visible().filter(card => !card.open)
  printState.forEach(card => {card.open = true})
})
window.addEventListener('afterprint', () => {
  printState.forEach(card => {card.open = false})
  printState = []
})
get('#print').onclick = () => window.print()
get('#export').onclick = () => {
  const labels = ['编号','优先级','当前状态','目标','建议负责方向','原状态','本轮证据','开发实测','下一步','退出依据','原验收条件','上轮记录']
  const values = visible().map(card => {
    const d = card.dataset
    const text = selector => card.querySelector(selector).textContent
    return [d.key, d.priority, d.state, text('.name'), text('.owner'), d.old,
      ...labels.slice(6).map(key => text('[data-field="' + key + '"]'))]
  })
  const quote = cell => '"' + cell.replace(/^(\s*[=+@-])/, "'$1").replace(/"/g, '""') + '"'
  const contents = [labels,...values].map(line => line.map(quote).join(',')).join('\r\n')
  const blob = new Blob(['\ufeff',contents,'\r\n'], {type:'text/csv;charset=utf-8'})
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'EastGenesis-R4-' + (isTask ? 'tasks-' : 'matrix-') + values.length + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
filter()
position()
// A browser can focus the fragment's non-focusable <details> after load,
// undoing the initial summary focus. Leave any intervening user focus alone.
const initialHash = location.hash
if (initialHash) window.addEventListener('load', () => requestAnimationFrame(() => {
  const card = document.getElementById(initialHash.slice(1))
  if (location.hash === initialHash && document.activeElement === document.body &&
      card?.classList.contains('issue') && card.open && !card.hidden) {
    card.querySelector('summary').focus({preventScroll:true})
  }
}), {once:true})
