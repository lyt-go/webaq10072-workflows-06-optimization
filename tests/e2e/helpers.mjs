// 交接材料 E2E 辅助：本地数据播种、网络条件与测量工具。
// 这些脚本只读取/驱动 /workspace/frontend 构建产物，自身不参与前端打包。
import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs'

export const CHROME = '/opt/s11-playwright-browsers/chromium-1194/chrome-linux/chrome'
export const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:4173'
export const ENTRIES_KEY = 'inject-filter-desk:entries'
export const HANDOVER_KEY = 'inject-filter-desk:handover:v1'

// 场景要求：过滤规则、白名单项、净化记录、批量审核各 450 条普通纸本记录；
// 末条（编号 450）均为「已确认」，其余状态混合，保证同号条目跨模块并存。
const SOURCE_MODULES = [
  { key: 'filter', field: '规则标识', prefix: 'FR' },
  { key: 'whitelist', field: '标签名称', prefix: 'WL' },
  { key: 'sanitize', field: '输入片段', prefix: 'SN' },
  { key: 'batch', field: '审批范围', prefix: 'BT' },
]

export function seedEntries(count = 450) {
  const data = {}
  for (const mod of SOURCE_MODULES) {
    const rows = []
    for (let id = 1; id <= count; id += 1) {
      const status = id === count ? '已确认' : (id % 5 === 0 ? '待确认' : id % 7 === 0 ? '草稿' : '已确认')
      rows.push({
        id,
        status,
        pending: status !== '已确认',
        abnormal: false,
        [mod.field]: `${mod.prefix}-PAPER-${String(id).padStart(4, '0')}`,
        稿件标识: `DOC-P-${String(id).padStart(4, '0')}`,
        经手编辑: '经办人甲',
        登记日期: '2026-12-01',
        备注: `南面书架普通纸本记录 ${id}`,
      })
    }
    data[mod.key] = rows
  }
  return data
}

// 生产版 Chrome：禁用缓存、120 ms 延迟、250,000 B/s 下行，视口 1366×900。
export async function launchContext(browser) {
  const context = await browser.newContext({
    viewport: { width: 1366, height: 900 },
    bypassCSP: false,
  })
  const client = await context.newCDPSession(context.pages()[0] ?? await context.newPage())
  await client.send('Network.enable')
  await client.send('Network.setCacheDisabled', { cacheDisabled: true })
  await client.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 120,
    downloadThroughput: 250000,
    uploadThroughput: 0,
  })
  return { context, client }
}

export async function newBrowser() {
  return chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-cache', '--disk-cache-size=1'],
  })
}

export function trackNetwork(page) {
  const requests = []
  const started = new Map()
  page.on('request', (req) => {
    started.set(req.url(), { url: req.url(), resourceType: req.resourceType(), method: req.method() })
  })
  page.on('response', async (res) => {
    const base = started.get(res.url()) ?? { url: res.url(), resourceType: res.request().resourceType(), method: res.request().method() }
    let bytes = 0
    try { bytes = (await res.body()).length } catch { /* 跨进程或已释放的响应体无法读取时忽略 */ }
    requests.push({ ...base, status: res.status(), bytes })
  })
  return () => requests
}

// 先打开同源页面，再一次性写入播种数据并重载（避免 addInitScript 在后续导航里反复清台账）。
export async function seedPage(page, count = 450) {
  await page.goto(`${BASE_URL}/handover/materials`, { waitUntil: 'domcontentloaded' })
  await page.evaluate(([key, payload]) => {
    localStorage.setItem(key, JSON.stringify(payload))
    localStorage.removeItem('inject-filter-desk:handover:v1')
  }, [ENTRIES_KEY, seedEntries(count)])
  await page.reload({ waitUntil: 'networkidle' })
}

export function nowLabel() {
  return new Date().toISOString()
}
