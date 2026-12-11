// 验收二：两项依据随实际交接送达（一件或两件）、回执核齐、选源确认幂等、重开不重复实收、无来源登记保留。
import { readFile } from 'node:fs/promises'
import { BASE_URL, HANDOVER_KEY, launchContext, newBrowser, seedPage, trackNetwork } from './helpers.mjs'

const assert = (condition, message) => {
  if (!condition) throw new Error(`断言失败：${message}`)
}

const browser = await newBrowser()
const { context } = await launchContext(browser)
const page = await context.newPage()
trackNetwork(page)

await seedPage(page, 450)

async function openPickerAndConfirmTwo() {
  await page.locator('[data-testid="source-picker-toggle"]').click()
  await page.waitForSelector('[data-testid="source-options"]')
  await page.locator('[data-testid="source-module-filter"]').selectOption('filter')
  await page.locator('[data-testid="source-search"]').fill('FR-PAPER-0450')
  await page.waitForFunction(() => document.querySelector('[data-testid="source-options"]').textContent.includes('FR-PAPER-0450'))
  await page.locator('[data-testid="source-option-filter:450"]').check()
  await page.locator('[data-testid="source-module-filter"]').selectOption('batch')
  await page.locator('[data-testid="source-search"]').fill('BT-PAPER-0450')
  await page.waitForFunction(() => document.querySelector('[data-testid="source-options"]').textContent.includes('BT-PAPER-0450'))
  await page.locator('[data-testid="source-option-batch:450"]').check()
  await page.locator('[data-testid="source-confirm"]').click()
  await page.waitForSelector('[data-testid="source-selected"]')
}

async function releaseAndDispatch(title) {
  await page.locator('.handover-list button', { hasText: title }).click()
  await page.getByRole('button', { name: '核发材料' }).click()
  await page.getByRole('button', { name: '送交接班席' }).click()
  await page.waitForTimeout(150)
}

async function readLedger() {
  return JSON.parse(await page.evaluate(key => localStorage.getItem(key), HANDOVER_KEY))
}

async function downloadReceipt(path) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-testid="download-receipt"]').click(),
  ])
  await download.saveAs(path)
  return JSON.parse(await readFile(path, 'utf8'))
}

// ---------- 场景 A：两项依据随同一件送交 ----------
await openPickerAndConfirmTwo()
await page.fill('input[maxlength="80"]', '南面书架盘点-单件')
await page.fill('textarea', '同一段纸本盘点说明：南面书架第四层普通纸本。')
await page.locator('[data-testid="material-submit"]').click()
await page.waitForSelector('[data-testid="revision-sources-1"]')
await releaseAndDispatch('南面书架盘点-单件')

// 幂等：重复提交同一次选源确认只生效一次。
let ledger = await readLedger()
const confirmationId = ledger.sourceConfirmations[0].id
assert(ledger.sourceConfirmations.length === 1, '首次确认只产生一笔')
await openPickerAndConfirmTwo()
ledger = await readLedger()
assert(ledger.sourceConfirmations.length === 1, '重复提交相同来源不新增确认')
assert(ledger.sourceConfirmations[0].id === confirmationId, '重复提交返回同一次选源确认')

// 早班接班待办核对同一次来源确认产生的材料。
await page.goto(`${BASE_URL}/handover/desk`, { waitUntil: 'networkidle' })
const todoText = await page.locator('[data-testid="handover-list"]').innerText()
assert(todoText.includes('南面书架盘点-单件'), '接班待办列出本次材料')
await page.locator('[data-testid="handover-list"] button', { hasText: '南面书架盘点-单件' }).click()
await page.getByRole('button', { name: '领取材料' }).click()
await page.waitForSelector('[data-testid="receipt-sources"]')
const receiptSourcesText = await page.locator('[data-testid="receipt-sources"]').innerText()
assert(receiptSourcesText.includes('过滤规则') && receiptSourcesText.includes('编号 450'), '回执可辨认过滤规则来源与编号')
assert(receiptSourcesText.includes('批量审核') && receiptSourcesText.includes('编号 450'), '回执可辨认批量审核来源与编号')
assert(receiptSourcesText.includes('已确认'), '回执可辨认来源已确认状态')
assert(!receiptSourcesText.includes('白名单项') && !receiptSourcesText.includes('净化记录'), '无关稿件的同号条目不进入此次材料')

const receiptA = await downloadReceipt('/tmp/receipt-a.json')
assert(receiptA.receipt.sources.length === 2, '单件第一份回执就能核对两项来源')
assert(receiptA.receipt.body.includes('南面书架第四层'), '回执保留盘点正文')
assert(receiptA.receipt.confirmationId === confirmationId, '回执带选源确认标识')
const receiptKeys = receiptA.receipt.sources.map(s => `${s.module}:${s.row}`).sort()
assert(receiptKeys.join(',') === 'batch:450,filter:450', `回执来源为实际选中的两项，实际 ${receiptKeys}`)

// 办结，再重开接班办理并重复下载：不会多出一笔实收。
await page.fill('.handover-form input', '盘点材料核对无误，办结。')
await page.getByRole('button', { name: '办结交接' }).click()
await page.waitForTimeout(150)
const handoversBefore = (await readLedger()).handovers.length
await page.goto(`${BASE_URL}/handover/desk`, { waitUntil: 'networkidle' })
await page.locator('[data-testid="handover-list"] button', { hasText: '南面书架盘点-单件' }).click()
await downloadReceipt('/tmp/receipt-a-redownload.json')
const ledgerAfterRedownload = await readLedger()
assert(ledgerAfterRedownload.handovers.length === handoversBefore, '重复下载回执不新增实收')
assert(ledgerAfterRedownload.handovers[0].state === '已办结', '原交接保持办结状态')

// ---------- 场景 B：两项依据分成两件，共享同一次选源确认 ----------
await page.goto(`${BASE_URL}/handover/materials`, { waitUntil: 'networkidle' })
await page.getByRole('button', { name: '新建材料' }).click()
await openPickerAndConfirmTwo()
// 第一件只带过滤规则来源。
await page.locator('[data-testid="source-attach-batch:450"]').uncheck()
await page.fill('input[maxlength="80"]', '南面书架盘点-分流甲')
await page.fill('textarea', '同一段纸本盘点说明：分流甲件。')
await page.locator('[data-testid="material-submit"]').click()
await page.waitForSelector('[data-testid="revision-sources-1"]')
// 第二件保留同一确认，只带批量审核来源：先恢复批量审核随件，再取消过滤规则。
await page.getByRole('button', { name: '新建材料' }).click()
await page.locator('[data-testid="source-attach-batch:450"]').check()
await page.locator('[data-testid="source-attach-filter:450"]').uncheck()
await page.fill('input[maxlength="80"]', '南面书架盘点-分流乙')
await page.fill('textarea', '同一段纸本盘点说明：分流乙件。')
await page.locator('[data-testid="material-submit"]').click()
await page.waitForSelector('[data-testid="revision-sources-1"]')

ledger = await readLedger()
assert(ledger.sourceConfirmations.length === 1, '分流两件仍只产生一次选源确认')
const materialA = ledger.materials.find(m => m.title === '南面书架盘点-分流甲')
const materialB = ledger.materials.find(m => m.title === '南面书架盘点-分流乙')
assert(materialA.revisions[0].confirmationId === confirmationId, '甲件关联同一次确认')
assert(materialB.revisions[0].confirmationId === confirmationId, '乙件关联同一次确认')
assert(materialA.revisions[0].sources.map(s => s.module).join() === 'filter', '甲件只带过滤规则')
assert(materialB.revisions[0].sources.map(s => s.module).join() === 'batch', '乙件只带批量审核')

await releaseAndDispatch('南面书架盘点-分流甲')
await releaseAndDispatch('南面书架盘点-分流乙')

// 接班待办有两件明确关联的材料。
await page.goto(`${BASE_URL}/handover/desk`, { waitUntil: 'networkidle' })
const todo = await page.locator('[data-testid="handover-list"] li').allInnerTexts()
assert(todo.length === 3, `接班待办共三件材料（单件 + 分流两件），实际 ${todo.length}`)

// 第一份实收回执只带一项。
await page.locator('[data-testid="handover-list"] button', { hasText: '分流甲' }).click()
await page.getByRole('button', { name: '领取材料' }).click()
const receiptB1 = await downloadReceipt('/tmp/receipt-b1.json')
assert(receiptB1.receipt.sources.length === 1, '分流第一份回执只带一项来源')
assert(receiptB1.receipt.sources[0].module === 'filter', '第一份是过滤规则来源')
await page.fill('.handover-form input', '甲件办结。')
await page.getByRole('button', { name: '办结交接' }).click()
await page.waitForTimeout(150)

// 待办里还有一件明确关联的材料可领。
const todoAfterFirst = await page.locator('[data-testid="handover-list"] li', { hasText: '分流乙' }).innerText()
assert(todoAfterFirst.includes('待领取'), '第二件仍在接班待办中可领')
await page.locator('[data-testid="handover-list"] button', { hasText: '分流乙' }).click()
await page.getByRole('button', { name: '领取材料' }).click()
const receiptB2 = await downloadReceipt('/tmp/receipt-b2.json')
assert(receiptB2.receipt.sources.length === 1 && receiptB2.receipt.sources[0].module === 'batch', '领取第二件后才能核齐批量审核来源')
assert(receiptB1.receipt.confirmationId === receiptB2.receipt.confirmationId, '两份回执归属同一次选源确认')
await page.fill('.handover-form input', '乙件办结。')
await page.getByRole('button', { name: '办结交接' }).click()
await page.waitForTimeout(150)

const finalLedger = await readLedger()
assert(finalLedger.handovers.length === 3, '全程三件交接，无重复实收')
assert(finalLedger.handovers.every(h => h.state === '已办结'), '三件均已办结')

// ---------- 场景 C：保留既有的无来源登记 ----------
await page.goto(`${BASE_URL}/handover/materials`, { waitUntil: 'networkidle' })
await page.getByRole('button', { name: '新建材料' }).click()
await page.fill('input[maxlength="80"]', '无来源独立材料')
await page.fill('textarea', '不关联工作台记录的独立登记。')
await page.locator('[data-testid="material-submit"]').click()
await page.waitForSelector('article.handover-card')
const noSourceText = await page.locator('section[aria-label="材料版本"]').innerText()
assert(noSourceText.includes('无关联来源登记'), '无来源登记仍然保留')
await releaseAndDispatch('无来源独立材料')
await page.goto(`${BASE_URL}/handover/desk`, { waitUntil: 'networkidle' })
await page.locator('[data-testid="handover-list"] button', { hasText: '无来源独立材料' }).click()
await page.getByRole('button', { name: '领取材料' }).click()
const receiptC = await downloadReceipt('/tmp/receipt-c.json')
assert(Array.isArray(receiptC.receipt.sources) && receiptC.receipt.sources.length === 0, '无来源回执的来源数组为空')

const result = {
  test: 'handover-flow',
  singleMaterialReceiptSources: receiptA.receipt.sources.map(s => `${s.module}:${s.row}:${s.state}`),
  splitReceiptOne: receiptB1.receipt.sources.map(s => `${s.module}:${s.row}:${s.state}`),
  splitReceiptTwo: receiptB2.receipt.sources.map(s => `${s.module}:${s.row}:${s.state}`),
  sharedConfirmationId: confirmationId,
  confirmationCount: finalLedger.sourceConfirmations.length,
  handoverCount: finalLedger.handovers.length,
  noSourceReceiptSources: receiptC.receipt.sources,
  todoMatchedSelection: true,
}
console.log(JSON.stringify(result, null, 2))

await context.close()
await browser.close()
