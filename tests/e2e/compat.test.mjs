// 验收三：旧台账与旧回执兼容、确认幂等（顺序无关）、非确认记录排除、回执复核可辨认来源。
import { writeFile } from 'node:fs/promises'
import { BASE_URL, HANDOVER_KEY, launchContext, newBrowser, seedPage } from './helpers.mjs'

const assert = (condition, message) => {
  if (!condition) throw new Error(`断言失败：${message}`)
}

const browser = await newBrowser()
const { context } = await launchContext(browser)
const page = await context.newPage()
await seedPage(page, 450)

// 旧版台账：revision 与 receipt 只有单数 source 字段。
const legacyLedger = {
  version: 1,
  materials: [{
    id: 'mat-legacy', title: '旧版材料', kind: '简报正文',
    revisions: [{
      number: 1, body: '旧版盘点正文', createdAt: '2026-11-01T00:00:00.000Z', state: '已核发',
      source: { module: 'filter', row: 1, title: '过滤规则 · FR-PAPER-0001', state: '已确认' },
    }],
  }],
  handovers: [{
    id: 'hand-legacy', materialId: 'mat-legacy', revision: 1, desk: '早班', state: '已领取',
    createdAt: '2026-11-01T01:00:00.000Z',
    receipt: {
      materialTitle: '旧版材料', body: '旧版盘点正文', kind: '简报正文', revision: 1,
      source: { module: 'filter', row: 1, title: '过滤规则 · FR-PAPER-0001', state: '已确认' },
      receivedAt: '2026-11-01T02:00:00.000Z',
    },
  }],
  events: [], checks: [],
}
await page.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [HANDOVER_KEY, legacyLedger])
await page.goto(`${BASE_URL}/handover/desk`, { waitUntil: 'networkidle' })
await page.locator('[data-testid="handover-list"] button', { hasText: '旧版材料' }).click()
const migratedText = await page.locator('[data-testid="receipt-sources"]').innerText()
assert(migratedText.includes('编号 1') && migratedText.includes('已确认'), '旧台账单来源迁移后仍可核对编号与状态')
assert(migratedText.includes('过滤规则') || migratedText.includes('filter'), '旧台账来源模块仍可辨认')

// 旧版回执文件在回执复核页仍可打开并辨认来源。
const legacyReceiptFile = '/tmp/legacy-receipt.json'
await writeFile(legacyReceiptFile, JSON.stringify({ version: 1, ...legacyLedger.handovers[0] }))
await page.goto(`${BASE_URL}/handover/review`, { waitUntil: 'networkidle' })
await page.locator('input[type="file"]').setInputFiles(legacyReceiptFile)
await page.waitForSelector('[data-testid="review-sources"]')
const reviewText = await page.locator('[data-testid="review-sources"]').innerText()
assert(reviewText.includes('filter') || reviewText.includes('过滤规则'), '回执复核可辨认旧回执来源模块')
assert(reviewText.includes('编号 1') && reviewText.includes('已确认'), '回执复核可辨认编号与已确认状态')
assert(await page.locator('.handover-body').first().innerText().then(t => t.includes('旧版盘点正文')), '回执复核保留盘点正文')

// 幂等：顺序无关。经页面确认 filter+batch，再以相反顺序确认同一集合，仍只产生一笔。
await page.goto(`${BASE_URL}/handover/materials`, { waitUntil: 'networkidle' })
async function ensurePanelOpen() {
  if (!(await page.locator('[data-testid="source-options"]').count())) {
    await page.locator('[data-testid="source-picker-toggle"]').click()
    await page.waitForSelector('[data-testid="source-options"]')
  }
}

async function pickAndConfirm(first, second) {
  await ensurePanelOpen()
  for (const [mod, term] of [first, second]) {
    await page.locator('[data-testid="source-module-filter"]').selectOption(mod)
    await page.locator('[data-testid="source-search"]').fill(term)
    await page.waitForFunction(t => document.querySelector('[data-testid="source-options"]').textContent.includes(t), term)
    await page.locator(`[data-testid="source-option-${mod}:450"]`).check()
  }
  await page.locator('[data-testid="source-confirm"]').click()
  await page.waitForSelector('[data-testid="source-selected"]')
}
await pickAndConfirm(['filter', 'FR-PAPER-0450'], ['batch', 'BT-PAPER-0450'])
const firstId = JSON.parse(await page.evaluate(k => localStorage.getItem(k), HANDOVER_KEY)).sourceConfirmations.at(-1).id
await page.locator('[data-testid="source-picker-toggle"]').click()
await page.waitForSelector('[data-testid="source-options"]')
await page.locator('[data-testid="source-clear"]').click()
await pickAndConfirm(['batch', 'BT-PAPER-0450'], ['filter', 'FR-PAPER-0450'])
const ledgerNow = JSON.parse(await page.evaluate(k => localStorage.getItem(k), HANDOVER_KEY))
assert(ledgerNow.sourceConfirmations.length === 1, '相反顺序重复确认不新增（集合语义幂等）')
assert(ledgerNow.sourceConfirmations[0].id === firstId, '返回同一次选源确认')

// 非确认记录不会出现在来源选项中：播种数据里 filter 模块有待确认/草稿条目。
await page.goto(`${BASE_URL}/handover/materials`, { waitUntil: 'networkidle' })
await page.locator('[data-testid="source-picker-toggle"]').click()
await page.waitForSelector('[data-testid="source-options"]')
await page.locator('[data-testid="source-module-filter"]').selectOption('filter')
await page.locator('[data-testid="source-search"]').fill('FR-PAPER-0005') // id=5 为待确认
await page.waitForTimeout(200)
assert((await page.locator('[data-testid="source-options"] li label').count()) === 0, '待确认记录不进入来源选项')
const meta = await page.locator('[data-testid="source-page-meta"]').innerText()
assert(meta.includes('命中 0 项'), '非确认记录检索命中为零')

// 交接核对页保留既有事件流，并记录选源确认动作。
await page.goto(`${BASE_URL}/handover/audit`, { waitUntil: 'networkidle' })
const auditText = await page.locator('.data-table').innerText()
assert(auditText.includes('确认交接来源'), '交接核对记录选源确认动作')
const auditLedger = JSON.parse(await page.evaluate(k => localStorage.getItem(k), HANDOVER_KEY))
assert(Array.isArray(auditLedger.events) && auditLedger.events.every(e => e.id && e.at && e.action), '既有事件流结构保留')

console.log(JSON.stringify({
  test: 'compatibility-and-idempotency',
  legacyLedgerMigrated: true,
  legacyReceiptReadable: true,
  orderInsensitiveIdempotent: true,
  unconfirmedExcluded: true,
  auditEventsKept: true,
}, null, 2))

await context.close()
await browser.close()
