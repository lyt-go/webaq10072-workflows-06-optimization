# 交接材料来源定位改造验收报告

## 测试条件（生产版 Chrome）

- 视口：1366 × 900
- 网络：禁用缓存、额外延迟 120 ms、下行 250,000 B/s（CDP `Network.emulateNetworkConditions` + `setCacheDisabled`）
- 数据：过滤规则、白名单项、净化记录、批量审核各 450 条普通纸本记录；四模块末条（编号 450）均为「已确认」
- 构建：`npm run build` 产物经 `vite preview` 提供，浏览器为 Playwright 内置 Chromium（生产模式）
- 自动化：`tests/e2e/` 下四个 Playwright 脚本，运行 `node <name>.test.mjs`

## 改造前后对比

| 指标 | 改造前（实测） | 改造后（实测） | 要求 |
| --- | --- | --- | --- |
| 来源区同时挂载选项 | 1,801（4×450 + 无关联） | 60（分页，命中总数 1,236 条已确认记录） | 不超过 60 |
| 首批外记录可达性 | 全量挂载 | 模块筛选 + 关键字检索 + 翻页均可定位 | 仍查得到 |
| 登记按钮上缘下移 | 45.59 px | 0 px | ≤ 12 px 且可操作 |
| 一次可选来源 | 1 项（单选，后选顶替先选） | 2 项跨模块依据 | 两项随实际交接送达 |
| 回执来源 | 仅后选的 batch:450 | filter:450 与 batch:450 均可核对 | 两项核齐 |
| 重复确认 | 无确认概念 | 相同来源集合（顺序无关）只产生一笔 | 只生效一次 |

## 布局偏移、脚本请求与传输量（改造后实测，layout.test.mjs）

- 首批可用耗时：约 44–46 ms（本地数据源同步分页，无额外接口）
- 脚本请求（首次，缓存禁用）：
  - `/assets/app-*.js` 218,283 B
  - `/assets/MaterialDesk-*.js` 10,724 B
  - `/assets/useLedger-*.js` 7,241 B
  - `/assets/modulepreload-polyfill-*.js` 711 B
  - 路由内二次导航命中缓存禁用下的 304 响应体为 0 B
- 页面全部请求合计传输：249,087 B（含文档、样式、脚本）；改造前同口径为 465,395 B
- 数据仍全部来自 localStorage，不产生记录列表的网络请求；分页/检索在本地完成

## 业务流程验收（flow.test.mjs）

1. 一件送交：filter:450 与 batch:450 随同一材料核发、送早班、领取办结，第一份回执即含两项来源（模块、编号、已确认状态、盘点正文）。
2. 两件分流：同一 `confirmationId` 下登记两件材料，甲件只带 filter:450、乙件只带 batch:450；接班待办各有一件「待领取」，第一份回执仅一项，领取办结第二件并下载第二份回执后才核齐；两份回执确认标识一致。
3. 选源确认幂等：界面重复确认与相反顺序确认均不新增确认记录，台账 `sourceConfirmations` 始终为 1 笔。
4. 重开接班办理重复下载回执：交接（实收）笔数不增加，原状态保持「已办结」。
5. 无来源登记保留：不传确认时版本显示「无关联来源登记」，回执 `sources` 为空数组。
6. 同号隔离：白名单项、净化记录中编号 450 的同号条目不顶替、不进入材料；只有「已确认」记录可作为来源，待确认/草稿记录检索命中为 0。

## 兼容与回归（compat.test.mjs / smoke.test.mjs）

- 旧台账（单数 `source` 字段、无 `moduleName`）读取时自动迁移到 `sources` 数组，历史材料与回执仍可核对。
- 旧版单来源回执文件可在「回执复核」打开并辨认来源、编号、状态与正文。
- 既有「接班待办 / 内部回执 / 交接核对 / 发布目录」流程不变；十个路由冒烟无业务错误，过滤规则表格仍渲染 450 行。
- `vue-tsc --noEmit` 类型检查通过。

## 主要代码改动

- `src/handover/ledger.ts`：来源分页查询 `querySourceRecords`、计数 `countSourceRecords`、幂等确认 `confirmSources`；版本与回执改为 `sources` 数组并带 `confirmationId`；旧数据迁移。
- `src/handover/SourcePicker.vue`（新增）：绝对定位弹层、模块筛选、关键字检索、分页（每页 60）、两项勾选与「随本件送交」分流。
- `src/views/MaterialDesk.vue`、`src/views/HandoverDesk.vue`、`src/views/ReceiptReview.vue`、`src/handover/fileReceipt.ts`、`src/styles/global.css`：接入两项来源展示与回执解析。
