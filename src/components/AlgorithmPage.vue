<script setup lang="ts">
import { computed, ref } from 'vue'
import type { AlgorithmMeta } from '@/config/algorithms'

const props = defineProps<{ meta: AlgorithmMeta }>()

const activeTab = ref('principle')

const tabs = [
  { id: 'principle', label: '原理' },
  { id: 'demo', label: '演示' },
  { id: 'process', label: '过程' },
  { id: 'data', label: '数据与代码' },
] as const

const statusInfo = computed(() => {
  if (props.meta.status === 'ready') return { text: '已完成', cls: 'bg-brand-100 text-brand-700' }
  if (props.meta.status === 'wip') return { text: '进行中', cls: 'bg-amber-100 text-amber-700' }
  return { text: '待实现', cls: 'bg-stone-100 text-stone-500' }
})

function tagCls(tag: string) {
  if (tag.includes('深度学习')) return 'bg-indigo-50 text-indigo-600'
  if (tag.includes('传统')) return 'bg-teal-50 text-teal-700'
  if (tag.includes('实时') || tag.includes('摄像头')) return 'bg-rose-50 text-rose-600'
  return 'bg-stone-100 text-stone-600'
}
</script>

<template>
  <article>
    <!-- 头部 -->
    <header class="mb-6">
      <h1 class="text-2xl font-bold text-ink md:text-3xl">
        {{ props.meta.name }}
        <span class="ml-2 align-middle font-mono text-sm font-normal text-stone-400">
          {{ props.meta.nameEn }}
        </span>
      </h1>
      <p class="mt-2 max-w-3xl text-sm leading-relaxed text-stone-600">
        {{ props.meta.summary }}
      </p>
      <div class="mt-3 flex flex-wrap items-center gap-1.5">
        <span class="chip" :class="statusInfo.cls">{{ statusInfo.text }}</span>
        <span v-for="tag in props.meta.tags" :key="tag" class="chip" :class="tagCls(tag)">
          {{ tag }}
        </span>
      </div>
    </header>

    <!-- Tab 栏 -->
    <div class="mb-5 flex gap-1 border-b border-stone-200">
      <button
        v-for="tab in tabs"
        :key="tab.id"
        type="button"
        class="relative -mb-px cursor-pointer px-4 py-2.5 text-sm font-medium transition-colors"
        :class="
          activeTab === tab.id
            ? 'border-b-2 border-brand-600 text-brand-700'
            : 'text-stone-500 hover:text-stone-800'
        "
        :aria-selected="activeTab === tab.id"
        @click="activeTab = tab.id"
      >
        {{ tab.label }}
      </button>
    </div>

    <!-- 原理 -->
    <section v-if="activeTab === 'principle'" class="space-y-5">
      <div class="card p-5">
        <h2 class="mb-2 text-base font-semibold text-ink">完成什么功能</h2>
        <p class="text-sm leading-relaxed text-stone-600">{{ props.meta.description }}</p>
      </div>
      <div class="card p-5">
        <h2 class="mb-3 text-base font-semibold text-ink">原理要点</h2>
        <ul class="space-y-2">
          <li
            v-for="(p, i) in props.meta.points"
            :key="i"
            class="flex gap-2.5 text-sm leading-relaxed text-stone-600"
          >
            <span class="mt-0.5 font-mono text-xs text-brand-600">{{ i + 1 }}</span>
            <span>{{ p }}</span>
          </li>
        </ul>
      </div>
      <div class="card p-5">
        <h2 class="mb-3 text-base font-semibold text-ink">展示亮点</h2>
        <div class="flex flex-wrap gap-2">
          <span
            v-for="h in props.meta.highlights"
            :key="h"
            class="chip bg-brand-50 text-brand-700"
          >
            {{ h }}
          </span>
        </div>
      </div>
    </section>

    <!-- 演示 -->
    <section v-else-if="activeTab === 'demo'">
      <slot name="demo">
        <div class="card flex flex-col items-center gap-3 p-10 text-center">
          <p class="text-sm text-stone-500">演示区待实现</p>
          <p class="text-xs text-stone-400">
            将包含：参数面板、图像/视频画布、数据集选择器等交互控件
          </p>
        </div>
      </slot>
    </section>

    <!-- 过程 -->
    <section v-else-if="activeTab === 'process'">
      <slot name="process">
        <div class="card flex flex-col items-center gap-3 p-10 text-center">
          <p class="text-sm text-stone-500">过程展示待实现</p>
          <p class="text-xs text-stone-400">
            将包含：算法分步处理的中间结果与动画回放
          </p>
        </div>
      </slot>
    </section>

    <!-- 数据与代码 -->
    <section v-else-if="activeTab === 'data'" class="space-y-5">
      <div class="card p-5">
        <h2 class="mb-3 text-base font-semibold text-ink">数据集</h2>
        <table class="w-full text-sm">
          <thead>
            <tr class="border-b border-stone-200 text-left text-xs text-stone-400">
              <th class="pb-2 font-medium">数据集</th>
              <th class="pb-2 font-medium">说明</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(d, i) in props.meta.datasets"
              :key="i"
              class="border-b border-stone-100 last:border-0"
            >
              <td class="py-2.5 pr-4 font-medium text-stone-700">{{ d.name }}</td>
              <td class="py-2.5 text-stone-500">{{ d.note }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <slot name="code">
        <div class="card flex flex-col items-center gap-3 p-10 text-center">
          <p class="text-sm text-stone-500">代码展示待实现</p>
          <p class="text-xs text-stone-400">
            将包含：核心实现代码、训练过程（损失曲线）等
          </p>
        </div>
      </slot>
    </section>
  </article>
</template>
