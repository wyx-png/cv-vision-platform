<script setup lang="ts">
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import { getAlgorithm } from '@/config/algorithms'

const props = defineProps<{ id: string }>()
const meta = getAlgorithm(props.id)
</script>

<template>
  <AlgorithmPage v-if="meta" :meta="meta">
    <template #demo>
      <div class="card p-6">
        <h2 class="mb-2 text-base font-semibold text-ink">演示区（待实现）</h2>
        <p class="text-sm text-stone-500">
          计划交互内容：
        </p>
        <ul class="mt-2 grid gap-2 md:grid-cols-2">
          <li
            v-for="(h, i) in meta.highlights"
            :key="i"
            class="flex gap-2 rounded-lg bg-stone-50 px-3 py-2 text-xs text-stone-600"
          >
            <span class="font-mono text-brand-600">{{ i + 1 }}</span>
            <span>{{ h }}</span>
          </li>
        </ul>
      </div>
    </template>
    <template #process>
      <div class="card flex flex-col items-center gap-3 p-10 text-center">
        <p class="text-sm text-stone-500">过程展示（待实现）</p>
        <p class="text-xs text-stone-400">
          将实现：{{ meta.highlights.join('、') }} 的分步演示
        </p>
      </div>
    </template>
  </AlgorithmPage>
  <div v-else class="card p-10 text-center text-sm text-stone-500">
    未找到该算法模块
  </div>
</template>
