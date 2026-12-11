<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  confirmSources,
  countSourceRecords,
  querySourceRecords,
  MAX_SOURCES,
  SOURCE_MODULES,
  SOURCE_PAGE_SIZE,
  type Source,
  type SourceConfirmation,
  type SourceModule,
} from '@/handover/ledger'

type ChangePayload = { confirmation?: SourceConfirmation; attachedKeys: string[] }

const emit = defineEmits<{
  (event: 'change', payload: ChangePayload): void
}>()

const open = ref(false)
const moduleFilter = ref<SourceModule | 'all'>('all')
const keyword = ref('')
const page = ref(1)
const selected = ref<Source[]>([])
const confirmed = ref<SourceConfirmation>()
const attachedKeys = ref<string[]>([])
const busy = ref(false)
const error = ref('')
const notice = ref('')
const root = ref<HTMLElement>()
const searchInput = ref<HTMLInputElement>()

const moduleOptions = computed(() => SOURCE_MODULES.map(key => ({ key, name: sourceModuleName(key) })))
const counts = computed<Record<string, number>>(() => countSourceRecords())
const resultPage = computed(() => querySourceRecords({ module: moduleFilter.value, keyword: keyword.value, page: page.value }))
// 来源选择区同时挂载的记录选项（弹层内 option 节点）恒不超过 SOURCE_PAGE_SIZE。
const mountedOptionCount = computed(() => resultPage.value.items.length)
const canConfirm = computed(() => selected.value.length > 0 && !busy.value)

function sourceModuleName(key: SourceModule): string {
  switch (key) {
    case 'filter': return '过滤规则'
    case 'whitelist': return '白名单项'
    case 'sanitize': return '净化记录'
    case 'batch': return '批量审核'
  }
}

function optionValue(source: Source) {
  return `${source.module}:${source.row}`
}

function isSelected(source: Source) {
  return selected.value.some(item => item.module === source.module && item.row === source.row)
}

function isAttached(source: Source) {
  return attachedKeys.value.includes(optionValue(source))
}

function emitChange() {
  emit('change', { confirmation: confirmed.value, attachedKeys: [...attachedKeys.value] })
}

function toggle(source: Source) {
  error.value = ''
  if (isSelected(source)) {
    selected.value = selected.value.filter(item => !(item.module === source.module && item.row === source.row))
    return
  }
  if (selected.value.length >= MAX_SOURCES) {
    error.value = `一次选源确认最多关联 ${MAX_SOURCES} 项依据，请先移除一项`
    return
  }
  selected.value = [...selected.value, source]
}

function removeCandidate(source: Source) {
  selected.value = selected.value.filter(item => !(item.module === source.module && item.row === source.row))
}

function toggleAttached(source: Source) {
  const key = optionValue(source)
  if (isAttached(source)) {
    attachedKeys.value = attachedKeys.value.filter(item => item !== key)
  } else {
    attachedKeys.value = [...attachedKeys.value, key]
  }
  emitChange()
}

function resetQuery() {
  keyword.value = ''
  page.value = 1
}

function changeModule(value: string) {
  moduleFilter.value = value as SourceModule | 'all'
  resetQuery()
}

function applySearch() {
  page.value = 1
}

function gotoPage(next: number) {
  if (next < 1 || (resultPage.value.hasMore === false && next > resultPage.value.page)) return
  page.value = next
}

async function togglePanel() {
  open.value = !open.value
  if (open.value) {
    await Promise.resolve()
    searchInput.value?.focus()
  }
}

function closePanel(event: MouseEvent) {
  if (root.value && !root.value.contains(event.target as Node)) open.value = false
}

// 同一次选源确认重复提交只生效一次（ledger 内按模块与编号去重），这里只提交实际勾选的两项。
function submit() {
  if (!canConfirm.value) return
  busy.value = true
  error.value = ''
  try {
    const confirmation = confirmSources(selected.value.map(item => ({ module: item.module, row: item.row })))
    confirmed.value = confirmation
    attachedKeys.value = confirmation.sources.map(optionValue)
    notice.value = `已确认 ${confirmation.sources.length} 项来源`
    open.value = false
    emitChange()
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : '来源确认失败'
  } finally {
    busy.value = false
  }
}

function clearAll() {
  selected.value = []
  confirmed.value = undefined
  attachedKeys.value = []
  notice.value = ''
  error.value = ''
  emitChange()
}

watch(open, value => {
  if (value) document.addEventListener('click', closePanel)
  else document.removeEventListener('click', closePanel)
})

onBeforeUnmount(() => document.removeEventListener('click', closePanel))
</script>

<template>
  <div ref="root" class="source-picker" data-testid="source-picker">
    <button
      type="button"
      class="btn source-picker-summary"
      data-testid="source-picker-toggle"
      :aria-expanded="open"
      @click="togglePanel"
    >
      关联工作台原记录（已确认纸本记录，最多 2 项）· 已选 {{ selected.length }}/{{ MAX_SOURCES }}
    </button>
    <!-- 确认后：两项依据同时可核对模块与编号，并可决定哪些随本件送交；同号的白名单项、净化记录不会顶替 -->
    <ul v-if="confirmed" class="source-chips" data-testid="source-selected">
      <li v-for="source in confirmed.sources" :key="optionValue(source)" class="source-chip" :class="{ 'source-chip-off': !isAttached(source) }">
        <label class="source-attach">
          <input
            type="checkbox"
            :checked="isAttached(source)"
            :data-testid="`source-attach-${optionValue(source)}`"
            @change="toggleAttached(source)"
          />
          <span>{{ isAttached(source) ? '随本件送交' : '不随本件' }}</span>
        </label>
        <span>{{ source.moduleName }} · 编号 {{ source.row }} · {{ source.state }}</span>
      </li>
    </ul>
    <ul v-else-if="selected.length" class="source-chips" data-testid="source-candidates">
      <li v-for="source in selected" :key="optionValue(source)" class="source-chip">
        <span>待确认 {{ source.moduleName }} · 编号 {{ source.row }} · {{ source.state }}</span>
        <button type="button" class="link" :data-testid="`source-remove-${optionValue(source)}`" @click="removeCandidate(source)">移除</button>
      </li>
    </ul>
    <p v-if="confirmed && !attachedKeys.length" class="error-text" role="alert">至少保留一项来源随本件送交，或使用无关联登记。</p>
    <!-- 弹层绝对定位：展开不推挤登记按钮，避免布局偏移 -->
    <div v-if="open" class="source-panel" data-testid="source-panel" role="dialog" aria-label="选择交接来源">
      <div class="source-toolbar">
        <label>模块
          <select :value="moduleFilter" data-testid="source-module-filter" @change="changeModule(($event.target as HTMLSelectElement).value)">
            <option value="all">全部模块</option>
            <option v-for="item in moduleOptions" :key="item.key" :value="item.key">
              {{ item.name }}（{{ counts[item.key] ?? 0 }} 条已确认）
            </option>
          </select>
        </label>
        <label>检索记录信息 / 编号
          <input
            ref="searchInput"
            v-model="keyword"
            type="search"
            data-testid="source-search"
            placeholder="例如 FR-PAPER-0450 或 450"
            @input="applySearch"
          />
        </label>
      </div>
      <p class="source-meta" data-testid="source-page-meta">
        当前挂载 {{ mountedOptionCount }} 项（上限 {{ SOURCE_PAGE_SIZE }}）· 命中 {{ resultPage.total }} 项 · 第 {{ resultPage.page }} 页
      </p>
      <ul class="source-options" data-testid="source-options">
        <li v-for="source in resultPage.items" :key="optionValue(source)">
          <label class="source-option">
            <input
              type="checkbox"
              :checked="isSelected(source)"
              :data-testid="`source-option-${optionValue(source)}`"
              @change="toggle(source)"
            />
            <span>{{ source.moduleName }} · 编号 {{ source.row }} · {{ source.title.replace(`${source.moduleName} · `, '') }} · {{ source.state }}</span>
          </label>
        </li>
        <li v-if="!resultPage.items.length" class="source-empty">没有匹配的已确认记录，请调整模块或检索词</li>
      </ul>
      <div class="source-pager">
        <button type="button" class="btn" data-testid="source-prev" :disabled="resultPage.page <= 1" @click="gotoPage(resultPage.page - 1)">上一页</button>
        <span>第 {{ resultPage.page }} 页</span>
        <button type="button" class="btn" data-testid="source-next" :disabled="!resultPage.hasMore" @click="gotoPage(resultPage.page + 1)">下一页</button>
      </div>
      <div class="source-actions">
        <button type="button" class="btn primary" data-testid="source-confirm" :disabled="!canConfirm" @click="submit">
          确认所选来源（{{ selected.length }}）
        </button>
        <button type="button" class="btn" data-testid="source-clear" @click="clearAll">无关联登记</button>
      </div>
      <p v-if="notice" class="source-notice" role="status">{{ notice }}</p>
      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    </div>
  </div>
</template>
