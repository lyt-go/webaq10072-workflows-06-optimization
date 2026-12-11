// 验收一：来源定位、挂载上限（≤60）、登记按钮布局偏移（≤12px）、同号条目不顶替。
// 生产版 Chrome：禁用缓存、120ms 延迟、250,000 B/s 下行、视口 1366×900。
import { BASE_URL, ENTRIES_KEY, HANDOVER_KEY, launchContext, newBrowser, seedEntries, seedPage, trackNetwork } from './helpers.mjs'

const assert = (condition, message) => {
  if (!condition) throw new Error(`断言失败：${message}`)
}

const browser = await newBrowser()
const { context } = await launchContext(browser)
const page = await context.newPage()
const getRequests = trackNetwork(page)

await seedPage(page, 450)

// 校验播种：四个模块各 450 条，末条均为「已确认」普通纸本记录。
const entries = JSON.parse(await page.evaluate(key => localStorage.getItem(key), ENTRIES_KEY))
for (const mod of ['filter', 'whitelist', 'sanitize', 'batch']) {
  assert(entries[mod].length === 450, `${mod} 应有 450 条，实际 ${entries[mod].length}`)
  assert(entries[mod][449].status === '已确认', `${mod} 末条应为已确认`)
}

const registerButton = page.locator('[data-testid="material-submit"]')
const before = await registerButton.boundingBox()

const t0 = Date.now()
await page.locator('[data-testid="source-picker-toggle"]').click()
await page.waitForSelector('[data-testid="source-options"] li', { state: 'attached' })
// 展开到首批可用。
await page.waitForFunction(() => {
  const meta = document.querySelector('[data-testid="source-page-meta"]')
  return meta && !meta.textContent.includes('当前挂载 0 项')
})
const t1 = Date.now()
const after = await registerButton.boundingBox()

const shift = after.y - before.y
const mounted = await page.locator('[data-testid="source-options"] li label').count()
const metaText = await page.locator('[data-testid="source-page-meta"]').innerText()
assert(mounted <= 60, `来源选择区同时挂载的记录选项不超过 60 条，实际 ${mounted}`)
assert(shift <= 12, `展开到首批可用时登记按钮上缘下移不超过 12px，实际 ${shift.toFixed(2)}px`)
assert(await registerButton.isEnabled(), '登记按钮仍可操作')

// 未出现在首批的记录仍查得到：过滤规则末条（编号 450）通过模块 + 检索定位。
await page.locator('[data-testid="source-module-filter"]').selectOption('filter')
await page.locator('[data-testid="source-search"]').fill('FR-PAPER-0450')
await page.waitForFunction(() => document.querySelector('[data-testid="source-options"]').textContent.includes('FR-PAPER-0450'))
const filterHit = page.locator('[data-testid="source-option-filter:450"]')
assert(await filterHit.count() === 1, '过滤规则末条可被检索到')
await filterHit.check()

// 再按模块和记录信息定位批量审核末条。
await page.locator('[data-testid="source-module-filter"]').selectOption('batch')
await page.locator('[data-testid="source-search"]').fill('BT-PAPER-0450')
await page.waitForFunction(() => document.querySelector('[data-testid="source-options"]').textContent.includes('BT-PAPER-0450'))
const batchHit = page.locator('[data-testid="source-option-batch:450"]')
assert(await batchHit.count() === 1, '批量审核末条可被检索到')
await batchHit.check()

// 回看先前选项：两项同时可核对模块和编号。
const chips = page.locator('[data-testid="source-candidates"] .source-chip')
assert(await chips.count() === 2, '回看时应同时看到两项待确认来源')
const chipText = await chips.allInnerTexts()
assert(chipText.some(text => text.includes('过滤规则') && text.includes('编号 450')), '过滤规则来源可核对模块与编号')
assert(chipText.some(text => text.includes('批量审核') && text.includes('编号 450')), '批量审核来源可核对模块与编号')

// 同号的白名单项和净化记录不能顶替：检索全部模块编号 450，确认未被勾选。
await page.locator('[data-testid="source-module-filter"]').selectOption('all')
await page.locator('[data-testid="source-search"]').fill('450')
await page.waitForFunction(() => document.querySelector('[data-testid="source-options"]').textContent.includes('WL-PAPER-0450'))
assert(!(await page.locator('[data-testid="source-option-whitelist:450"]').isChecked()), '白名单项同号条目不顶替')
assert(!(await page.locator('[data-testid="source-option-sanitize:450"]').isChecked()), '净化记录同号条目不顶替')
assert(await page.locator('[data-testid="source-option-filter:450"]').isChecked(), '过滤规则选择保持不变')
assert(await page.locator('[data-testid="source-option-batch:450"]').isChecked(), '批量审核选择保持不变')

// 翻页能力：清空检索后首批仍 ≤60，下一页可加载后续记录。
await page.locator('[data-testid="source-search"]').fill('')
await page.locator('[data-testid="source-module-filter"]').selectOption('all')
const firstPageMounted = await page.locator('[data-testid="source-options"] li label').count()
assert(firstPageMounted <= 60, `首批挂载 ${firstPageMounted} 条仍不超过 60`)
assert(await page.locator('[data-testid="source-next"]').isEnabled(), '存在下一页，首批之外的记录可达')
await page.locator('[data-testid="source-next"]').click()
const secondPageMounted = await page.locator('[data-testid="source-options"] li label').count()
assert(secondPageMounted <= 60, `第二页挂载 ${secondPageMounted} 条仍不超过 60`)

// 确认两项来源并登记。
await page.locator('[data-testid="source-confirm"]').click()
await page.waitForSelector('[data-testid="source-selected"]')
await page.fill('input[maxlength="80"]', '南面书架盘点')
await page.fill('textarea', '同一段纸本盘点说明：南面书架第四层普通纸本。')
await registerButton.click()
await page.waitForSelector('[data-testid="revision-sources-1"]')
const revisionSources = await page.locator('[data-testid="revision-sources-1"] li').allInnerTexts()
assert(revisionSources.length === 2, '登记版本应携带两项来源')

const ledger = JSON.parse(await page.evaluate(key => localStorage.getItem(key), HANDOVER_KEY))
assert(ledger.sourceConfirmations.length === 1, '首次确认只产生一笔选源确认')
assert(ledger.sourceConfirmations[0].sources.length === 2, '选源确认包含两项依据')

const requests = getRequests()
const totalBytes = requests.reduce((sum, item) => sum + item.bytes, 0)
const scripts = requests.filter(item => item.resourceType === 'script')

console.log(JSON.stringify({
  test: 'layout-and-locating',
  viewport: '1366x900',
  network: { latencyMs: 120, downloadBytesPerSecond: 250000, cacheDisabled: true },
  firstBatchReadyMs: t1 - t0,
  mountedOptionsFirstBatch: mounted,
  mountedOptionsPaged: secondPageMounted,
  limit: 60,
  registerButtonTopBefore: Number(before.y.toFixed(2)),
  registerButtonTopAfter: Number(after.y.toFixed(2)),
  shiftPx: Number(shift.toFixed(2)),
  shiftLimitPx: 12,
  pageMeta: metaText,
  scripts: scripts.map(item => ({ url: item.url.split(BASE_URL)[1], bytes: item.bytes })),
  requestCount: requests.length,
  totalTransferBytes: totalBytes,
  selectedSources: chipText,
  confirmationCount: ledger.sourceConfirmations.length,
}, null, 2))

await context.close()
await browser.close()
