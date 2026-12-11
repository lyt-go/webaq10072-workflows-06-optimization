import { listRows } from '@/data/local-store'
import { MODULE_BY_KEY } from '@/data/modules'

export const materialKinds = ['简报正文', '离线摘录', '发布清单'] as const
export const receivingDesks = ['早班', '晚班', '发布值守'] as const
export type MaterialKind = typeof materialKinds[number]
export type Desk = typeof receivingDesks[number]

// 交接来源只取自四个工作台模块里「已确认」的普通纸本记录。
export const SOURCE_MODULES = ['filter', 'whitelist', 'sanitize', 'batch'] as const
export type SourceModule = (typeof SOURCE_MODULES)[number]
// 来源选择区同时挂载的记录选项上限（含「无关联」占位之外的全部来源选项）。
export const SOURCE_PAGE_SIZE = 60
// 同一次选源确认最多携带两项跨模块依据。
export const MAX_SOURCES = 2

export type Source = {
  module: SourceModule
  row: number
  moduleName: string
  title: string
  state: string
  keyword: string
}
export type SourceQuery = { module: SourceModule | 'all'; keyword: string; page: number }
export type SourcePage = { items: Source[]; total: number; page: number; size: number; hasMore: boolean }
export type SourceConfirmation = { id: string; sources: Source[]; createdAt: string }
type Material = { id: string; title: string; kind: MaterialKind; revisions: Revision[] }
type Revision = { number: number; body: string; createdAt: string; state: '草稿' | '已核发' | '已撤回'; sources: Source[]; confirmationId?: string }
type Handover = { id: string; materialId: string; revision: number; desk: Desk; state: '待领取' | '已领取' | '已办结' | '已退回'; createdAt: string; receipt?: Receipt }
type Receipt = { materialTitle: string; body: string; kind: MaterialKind; revision: number; sources: Source[]; confirmationId?: string; receivedAt: string; resolution?: string }
type Event = { id: string; at: string; action: string; target: string; desk?: Desk }
export type ReceiptCheck = { id: string; title: string; revision: number; result: '相符' | '有出入'; note: string; checkedAt: string }
type Ledger = { version: 1; materials: Material[]; handovers: Handover[]; events: Event[]; checks: ReceiptCheck[]; sourceConfirmations: SourceConfirmation[] }

const storageKey = 'inject-filter-desk:handover:v1'
const now = () => new Date().toISOString()
const id = () => globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`
const sourceKey = (source: Source) => `${source.module}:${source.row}`

export function readLedger(): Ledger {
  const data = localStorage.getItem(storageKey)
  if (!data) return { version: 1, materials: [], handovers: [], events: [], checks: [], sourceConfirmations: [] }
  const loaded = JSON.parse(data) as Partial<Ledger>
  if (loaded.version !== 1 || !Array.isArray(loaded.materials) || !Array.isArray(loaded.handovers) || !Array.isArray(loaded.events)) {
    throw new Error('交接台账格式无法读取')
  }
  return {
    version: 1,
    materials: loaded.materials.map(material => ({
      ...material,
      revisions: material.revisions.map(revision => migrateRevision(revision)),
    })),
    handovers: loaded.handovers.map(handover => handover.receipt
      ? { ...handover, receipt: migrateReceipt(handover.receipt) }
      : handover),
    events: loaded.events,
    checks: Array.isArray(loaded.checks) ? loaded.checks : [],
    sourceConfirmations: Array.isArray(loaded.sourceConfirmations) ? loaded.sourceConfirmations : [],
  }
}

// 旧台账只有单个 source 字段：读取时归并到 sources 数组，历史材料与回执仍可核对。
function migrateRevision(revision: Revision & { source?: Source }): Revision {
  const sources = Array.isArray(revision.sources)
    ? revision.sources
    : revision.source ? [revision.source] : []
  const { source: _legacy, ...rest } = revision
  return { ...rest, sources }
}

function migrateReceipt(receipt: Receipt & { source?: Source }): Receipt {
  const sources = Array.isArray(receipt.sources)
    ? receipt.sources
    : receipt.source ? [receipt.source] : []
  const { source: _legacy, ...rest } = receipt
  return { ...rest, sources }
}

function update<T>(operation: (ledger: Ledger) => T): T {
  const ledger = readLedger()
  const result = operation(ledger)
  localStorage.setItem(storageKey, JSON.stringify(ledger))
  return result
}

function append(ledger: Ledger, action: string, target: string, desk?: Desk) {
  ledger.events.push({ id: id(), at: now(), action, target, desk })
}

function materialAt(ledger: Ledger, key: string) {
  const item = ledger.materials.find(r => r.id === key)
  if (!item) throw new Error('没有找到此材料')
  return item
}

function revisionAt(item: Material, number: number) {
  const revision = item.revisions.find(r => r.number === number)
  if (!revision) throw new Error('没有找到此材料版本')
  return revision
}

function handoverAt(ledger: Ledger, key: string) {
  const item = ledger.handovers.find(r => r.id === key)
  if (!item) throw new Error('没有找到此交接')
  return item
}

function buildSource(module: SourceModule, rowId: number): Source {
  const info = MODULE_BY_KEY.get(module)
  if (!info) throw new Error(`来源模块 ${module} 未登记`)
  const row = listRows(module).find(item => Number(item.id) === Number(rowId))
  if (!row) throw new Error(`没有找到编号为 ${rowId} 的${info.name}记录`)
  if (row.status !== '已确认') throw new Error(`只有已确认的${info.name}记录可以作为交接来源`)
  return {
    module,
    row: Number(row.id),
    moduleName: info.name,
    title: `${info.name} · ${String(row[info.fields[0]] ?? '')}`,
    state: row.status,
    keyword: info.fields.map(field => String(row[field] ?? '')).join(' '),
  }
}

// 来源选项分页查询：任一次调用返回的选项都不超过 SOURCE_PAGE_SIZE，
// 首批之外的记录仍可通过翻页或关键字检索定位。
export function querySourceRecords(query: SourceQuery): SourcePage {
  const page = Math.max(1, Math.trunc(query.page) || 1)
  const keyword = query.keyword.trim().toLowerCase()
  const modules: SourceModule[] = query.module === 'all' ? [...SOURCE_MODULES] : [query.module]
  const matched: Source[] = []
  for (const module of modules) {
    const info = MODULE_BY_KEY.get(module)
    if (!info) continue
    for (const row of listRows(module)) {
      if (row.status !== '已确认') continue
      const source: Source = {
        module,
        row: Number(row.id),
        moduleName: info.name,
        title: `${info.name} · ${String(row[info.fields[0]] ?? '')}`,
        state: row.status,
        keyword: info.fields.map(field => String(row[field] ?? '')).join(' '),
      }
      if (!keyword || source.title.toLowerCase().includes(keyword)
          || `${module} ${source.row}`.toLowerCase().includes(keyword)
          || source.keyword.toLowerCase().includes(keyword)) {
        matched.push(source)
      }
    }
  }
  const start = (page - 1) * SOURCE_PAGE_SIZE
  const items = matched.slice(start, start + SOURCE_PAGE_SIZE)
  return { items, total: matched.length, page, size: items.length, hasMore: start + items.length < matched.length }
}

export function countSourceRecords(): Record<SourceModule, number> {
  const result = {} as Record<SourceModule, number>
  for (const module of SOURCE_MODULES) {
    result[module] = listRows(module).filter(row => row.status === '已确认').length
  }
  return result
}

function resolveSources(selections: { module: string; row: number }[]): Source[] {
  if (selections.length > MAX_SOURCES) throw new Error(`一次选源确认最多关联 ${MAX_SOURCES} 项依据`)
  const seen = new Set<string>()
  const sources: Source[] = []
  for (const selection of selections) {
    if (!SOURCE_MODULES.includes(selection.module as SourceModule)) throw new Error('来源模块无效')
    const source = buildSource(selection.module as SourceModule, selection.row)
    const key = sourceKey(source)
    if (seen.has(key)) continue
    seen.add(key)
    sources.push(source)
  }
  return sources
}

// 同一次选源确认重复提交只生效一次：相同来源集合（按模块与编号）直接返回既有确认。
export function confirmSources(selections: { module: string; row: number }[]): SourceConfirmation {
  const sources = resolveSources(selections)
  if (!sources.length) throw new Error('请至少选择一项已确认的工作台记录作为来源')
  const wanted = new Set(sources.map(sourceKey))
  return update(ledger => {
    const existing = ledger.sourceConfirmations.find(confirmation =>
      confirmation.sources.length === wanted.size
      && confirmation.sources.every(source => wanted.has(sourceKey(source))))
    if (existing) return existing
    const confirmation: SourceConfirmation = { id: id(), sources, createdAt: now() }
    ledger.sourceConfirmations.push(confirmation)
    append(ledger, '确认交接来源', confirmation.id)
    return confirmation
  })
}

export function getSourceConfirmation(confirmationId: string): SourceConfirmation | undefined {
  return readLedger().sourceConfirmations.find(item => item.id === confirmationId)
}

function makeRevision(number: number, body: string, confirmation?: SourceConfirmation, attachedKeys?: string[]): Revision {
  const text = body.trim()
  if (!text || text.length > 60000) throw new Error('正文须为 1 至 60000 字符')
  return {
    number,
    body: text,
    createdAt: now(),
    state: '草稿',
    sources: pickRevisionSources(confirmation, attachedKeys),
    confirmationId: confirmation?.id,
  }
}

// 一次选源确认可产生一件或两件材料：attachedKeys 指定本件实际携带的依据，
// 两件材料仍保留同一个 confirmationId 作为关联；不传则携带确认中的全部来源，
// 显式传空数组则说明一项都没保留，按错误处理（无关联登记应不传 confirmation）。
function pickRevisionSources(confirmation?: SourceConfirmation, attachedKeys?: string[]): Source[] {
  if (!confirmation) return []
  if (attachedKeys === undefined) return confirmation.sources.map(source => ({ ...source }))
  if (attachedKeys.length === 0) throw new Error('本件至少要携带一项已确认来源，或改为无关联登记')
  const wanted = new Set(attachedKeys)
  const sources = confirmation.sources.filter(source => wanted.has(sourceKey(source))).map(source => ({ ...source }))
  if (!sources.length) throw new Error('本件至少要携带一项已确认来源')
  return sources
}

export function registerMaterial(title: string, kind: MaterialKind, body: string, confirmation?: SourceConfirmation, attachedKeys?: string[]) {
  const label = title.trim()
  if (!label || label.length > 80) throw new Error('标题须为 1 至 80 字符')
  if (!materialKinds.includes(kind)) throw new Error('材料类别无效')
  return update(ledger => {
    const item = { id: id(), title: label, kind, revisions: [makeRevision(1, body, confirmation, attachedKeys)] }
    ledger.materials.push(item)
    append(ledger, '登记材料', item.id)
    return item.id
  })
}

export function reviseMaterial(key: string, body: string, confirmation?: SourceConfirmation, attachedKeys?: string[]) {
  return update(ledger => {
    const item = materialAt(ledger, key)
    const number = item.revisions[item.revisions.length - 1].number + 1
    item.revisions.push(makeRevision(number, body, confirmation, attachedKeys))
    append(ledger, '登记修订', item.id)
  })
}

export function changeRelease(key: string, number: number, next: '已核发' | '已撤回') {
  return update(ledger => {
    const revision = revisionAt(materialAt(ledger, key), number)
    if (next === '已核发' && revision.state !== '草稿') throw new Error('只能核发草稿版本')
    if (next === '已撤回' && revision.state !== '已核发') throw new Error('只能撤回已核发版本')
    revision.state = next
    append(ledger, next === '已核发' ? '核发材料' : '撤回核发', key)
  })
}

export function dispatchMaterial(key: string, number: number, desk: Desk) {
  if (!receivingDesks.includes(desk)) throw new Error('接班席无效')
  return update(ledger => {
    const item = materialAt(ledger, key)
    const revision = revisionAt(item, number)
    if (revision.state !== '已核发') throw new Error('该版本当前未核发')
    const transfer: Handover = { id: id(), materialId: key, revision: number, desk, state: '待领取', createdAt: now() }
    ledger.handovers.push(transfer)
    append(ledger, '送交接班席', transfer.id, desk)
    return transfer.id
  })
}

export function receiveHandover(key: string) {
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '待领取') throw new Error('此交接已经受理')
    const material = materialAt(ledger, handover.materialId)
    const revision = revisionAt(material, handover.revision)
    if (revision.state !== '已核发') throw new Error('材料已失去领取资格')
    handover.receipt = {
      materialTitle: material.title,
      body: revision.body,
      revision: revision.number,
      kind: material.kind,
      sources: revision.sources.map(({ ...source }) => source),
      confirmationId: revision.confirmationId,
      receivedAt: now(),
    }
    handover.state = '已领取'
    append(ledger, '领取材料', key, handover.desk)
  })
}

export function resolveHandover(key: string, next: '已办结' | '已退回', explanation: string) {
  const reason = explanation.trim()
  if (!reason || reason.length > 300) throw new Error('办理说明须为 1 至 300 字符')
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '已领取' || !handover.receipt) throw new Error('只有已领取的交接可以办结或退回')
    handover.state = next
    handover.receipt.resolution = reason
    append(ledger, next === '已办结' ? '办结交接' : '退回交接', key, handover.desk)
  })
}

export function publicCatalog(ledger: Ledger) {
  return ledger.materials.flatMap(material => material.revisions.filter(r => r.state === '已核发').map(revision => ({
    title: material.title, kind: material.kind, version: revision.number, body: revision.body,
  })))
}

export function internalReceipt(ledger: Ledger, key: string) {
  const handover = handoverAt(ledger, key)
  if (!handover.receipt) throw new Error('尚无领取凭据')
  return { version: 1, ...handover }
}

export function recordReceiptCheck(title: string, revision: number, result: ReceiptCheck['result'], note: string) {
  const explanation = note.trim()
  if (!explanation || explanation.length > 300) throw new Error('核对说明须为 1 至 300 字符')
  return update(ledger => {
    const item = { id: id(), title, revision, result, note: explanation, checkedAt: now() }
    ledger.checks.push(item)
    append(ledger, `回执核对${result}`, item.id)
    return item.id
  })
}
