// 冒烟：改造后各路由可渲染且无页面错误/未处理 Promise 异常。
import { BASE_URL, launchContext, newBrowser, seedPage } from './helpers.mjs'

const browser = await newBrowser()
const { context } = await launchContext(browser)
const page = await context.newPage()
const errors = []
page.on('pageerror', error => errors.push(`pageerror: ${error.message}`))
page.on('console', message => {
  if (message.type() === 'error' && !message.text().includes('favicon')) {
    errors.push(`console: ${message.text()}`)
  }
})

await seedPage(page, 450)
const routes = [
  '/',
  '/filter',
  '/whitelist',
  '/sanitize',
  '/batch',
  '/handover/materials',
  '/handover/desk',
  '/handover/published',
  '/handover/audit',
  '/handover/review',
]
const statuses = []
for (const route of routes) {
  await page.goto(`${BASE_URL}${route}`, { waitUntil: 'networkidle' })
  const h2 = await page.locator('h2').first().innerText().catch(() => '(无标题)')
  statuses.push({ route, title: h2 })
}

// 工作台模块仍能展示 450 条数据并执行既有动作。
await page.goto(`${BASE_URL}/filter`, { waitUntil: 'networkidle' })
const rowCount = await page.locator('.data-table tbody tr').count()
if (rowCount < 450) errors.push(`过滤规则表格行数异常：${rowCount}`)

console.log(JSON.stringify({ test: 'smoke', routes: statuses, filterRows: rowCount, errors }, null, 2))
if (errors.length) process.exit(1)
await context.close()
await browser.close()
