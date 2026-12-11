export type ReceiptSource = { module: string; row: number; moduleName: string; title: string; state: string }
export type ReceiptDocument = {
  materialTitle: string
  body: string
  revision: number
  receivedAt: string
  sources: ReceiptSource[]
  confirmationId?: string
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseSources(receipt: Record<string, unknown>): ReceiptSource[] {
  const sources: ReceiptSource[] = []
  if (Array.isArray(receipt.sources)) {
    for (const item of receipt.sources) {
      if (!record(item)) continue
      const moduleName = typeof item.moduleName === 'string' ? item.moduleName
        : typeof item.module === 'string' ? item.module : ''
      sources.push({
        module: typeof item.module === 'string' ? item.module : '',
        row: typeof item.row === 'number' ? item.row : Number(item.row) || 0,
        moduleName,
        title: typeof item.title === 'string' ? item.title : '',
        state: typeof item.state === 'string' ? item.state : '',
      })
    }
  } else if (record(receipt.source)) {
    // 兼容旧版单来源回执。
    const legacy = receipt.source
    sources.push({
      module: typeof legacy.module === 'string' ? legacy.module : '',
      row: typeof legacy.row === 'number' ? legacy.row : Number(legacy.row) || 0,
      moduleName: typeof legacy.moduleName === 'string' ? legacy.moduleName
        : typeof legacy.module === 'string' ? legacy.module : '',
      title: typeof legacy.title === 'string' ? legacy.title : '',
      state: typeof legacy.state === 'string' ? legacy.state : '',
    })
  }
  return sources
}

export async function readReceipt(file: File): Promise<ReceiptDocument> {
  if (file.size > 1024 * 1024) throw new Error('回执文件不能超过 1 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('回执文件内容无法读取为 JSON') }
  if (!record(value) || value.version !== 1 || !record(value.receipt)) throw new Error('未识别的回执格式')
  const { materialTitle, body, revision, receivedAt } = value.receipt
  if (typeof materialTitle !== 'string' || !materialTitle.trim() || materialTitle.length > 80
      || typeof body !== 'string' || !body.trim() || body.length > 60000
      || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
      || typeof receivedAt !== 'string' || !Number.isFinite(Date.parse(receivedAt))) {
    throw new Error('回执缺少有效标题、正文、版本或领取时间')
  }
  const sources = parseSources(value.receipt)
  const confirmationId = typeof value.receipt.confirmationId === 'string' ? value.receipt.confirmationId : undefined
  return { materialTitle, body, revision, receivedAt, sources, confirmationId }
}
