<script setup lang="ts">
import { computed, ref } from 'vue'
import { changeRelease, dispatchMaterial, materialKinds, receivingDesks, registerMaterial, reviseMaterial, type Desk, type MaterialKind, type SourceConfirmation } from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import SourcePicker from '@/handover/SourcePicker.vue'

const { ledger, notice, error, run } = useLedger()
const title = ref('')
const body = ref('')
const kind = ref<MaterialKind>('简报正文')
const pickerKey = ref(0)
const confirmation = ref<SourceConfirmation>()
const attachedKeys = ref<string[]>([])
const desk = ref<Desk>('早班')
const keyword = ref('')
const selected = ref('')
const materials = computed(() => ledger.value.materials.filter(r => r.title.includes(keyword.value.trim())))
const current = computed(() => ledger.value.materials.find(r => r.id === selected.value))

function onSourceChange(payload: { confirmation?: SourceConfirmation; attachedKeys: string[] }) {
  confirmation.value = payload.confirmation
  attachedKeys.value = payload.attachedKeys
}

function save() {
  if (current.value) {
    if (run(() => { reviseMaterial(selected.value, body.value, confirmation.value, attachedKeys.value); return true }, '修订已登记')) {
      body.value = ''
    }
  } else {
    const key = run(() => registerMaterial(title.value, kind.value, body.value, confirmation.value, attachedKeys.value), '材料已登记')
    if (key) {
      selected.value = key
      title.value = ''
      body.value = ''
      // 分流两件时保留同一次选源确认，可继续登记明确关联的第二件；点「新建材料」会重置。
    }
  }
}

function edit(key: string) {
  selected.value = key
  body.value = ''
  confirmation.value = undefined
  attachedKeys.value = []
  pickerKey.value += 1
}

// 新建材料时保留当前选源确认：同一次确认可分流登记两件明确关联的材料。
function newMaterial() {
  selected.value = ''
  title.value = ''
  body.value = ''
}
</script>

<template>
  <section class="page handover-page">
    <header class="page-head">
      <div><h2>交接材料</h2><p class="page-desc">登记版本、关联审查记录并核发给接班席。</p></div>
      <RouterLink class="btn" to="/handover/desk">接班办理</RouterLink>
    </header>
    <label>筛选材料标题 <input v-model="keyword" type="search" data-testid="material-search" /></label>
    <ul class="handover-list">
      <li v-for="item in materials" :key="item.id">
        <button class="btn" type="button" @click="edit(item.id)">{{ item.title }}</button>
        <span>{{ item.kind }} · {{ item.revisions.length }} 版</span>
      </li>
      <li v-if="!materials.length">暂无匹配的交接材料</li>
    </ul>
    <button type="button" class="btn" @click="newMaterial">新建材料</button>
    <form class="handover-form" @submit.prevent="save">
      <h3>{{ current ? `修订 ${current.title}` : '登记材料' }}</h3>
      <template v-if="!current">
        <label>材料标题 <input v-model="title" required maxlength="80" /></label>
        <label>材料类别 <select v-model="kind"><option v-for="name in materialKinds" :key="name">{{ name }}</option></select></label>
      </template>
      <label>材料正文 <textarea v-model="body" required rows="5" maxlength="60000" /></label>
      <SourcePicker :key="`picker-${pickerKey}`" @change="onSourceChange" />
      <button type="submit" class="btn primary" data-testid="material-submit">{{ current ? '登记修订' : '登记材料' }}</button>
    </form>
    <section v-if="current" aria-label="材料版本">
      <h3>版本与送交</h3>
      <label>接班席 <select v-model="desk"><option v-for="name in receivingDesks" :key="name">{{ name }}</option></select></label>
      <article v-for="revision in current.revisions" :key="revision.number" class="handover-card">
        <h4>第 {{ revision.number }} 版 · {{ revision.state }}</h4>
        <p class="handover-body">{{ revision.body }}</p>
        <ul v-if="revision.sources.length" class="source-chips" :data-testid="`revision-sources-${revision.number}`">
          <li v-for="source in revision.sources" :key="`${source.module}:${source.row}`">
            来源 {{ source.moduleName || source.module }} · 编号 {{ source.row }} · {{ source.state }}
          </li>
        </ul>
        <p v-else>无关联来源登记</p>
        <p v-if="revision.confirmationId" class="head-meta">选源确认 {{ revision.confirmationId }}</p>
        <button v-if="revision.state === '草稿'" class="btn" @click="run(() => changeRelease(current!.id, revision.number, '已核发'), '版本已核发')">核发材料</button>
        <template v-if="revision.state === '已核发'">
          <button class="btn" @click="run(() => dispatchMaterial(current!.id, revision.number, desk), '已送交接班席')">送交接班席</button>
          <button class="btn" @click="run(() => changeRelease(current!.id, revision.number, '已撤回'), '已撤回核发')">撤回核发</button>
        </template>
      </article>
    </section>
    <p v-if="notice" role="status">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>
