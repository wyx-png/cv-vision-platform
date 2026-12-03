<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { sections } from '@/config/algorithms'

const props = defineProps<{ open: boolean }>()
const route = useRoute()

const activeSectionId = computed(() => String(route.params.sectionId ?? ''))
const activeAlgorithmId = computed(() => String(route.params.algorithmId ?? ''))
</script>

<template>
  <aside
    class="fixed inset-y-0 left-0 z-40 flex w-72 transform flex-col border-r border-stone-200/70 bg-white transition-transform duration-200 lg:translate-x-0"
    :class="props.open ? 'translate-x-0' : '-translate-x-full'"
  >
    <!-- Logo -->
    <router-link to="/" class="flex items-center gap-2.5 border-b border-stone-200/70 px-5 py-4">
      <span
        class="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-600 text-lg font-bold text-white"
      >
        CV
      </span>
      <span class="leading-tight">
        <span class="block text-sm font-semibold text-ink">计算机视觉算法可视化平台</span>
        <span class="block text-[11px] text-stone-400">Vision Algorithms Atlas</span>
      </span>
    </router-link>

    <!-- 导航 -->
    <nav class="flex-1 overflow-y-auto px-3 py-4">
      <router-link
        to="/"
        class="mb-3 flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors"
        :class="
          route.path === '/'
            ? 'bg-brand-50 text-brand-700'
            : 'text-stone-600 hover:bg-stone-50'
        "
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M3 12l9-9 9 9M5 10v10a1 1 0 001 1h3v-6h6v6h3a1 1 0 001-1V10" />
        </svg>
        平台总览
      </router-link>

      <div v-for="section in sections" :key="section.id" class="mb-5">
        <p class="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-stone-400">
          {{ section.name }} · {{ section.nameEn }}
        </p>

        <router-link
          :to="`/${section.id}`"
          class="mb-0.5 block rounded-lg px-3 py-1.5 text-[13px] text-stone-500 transition-colors hover:bg-stone-50 hover:text-brand-700"
          :class="
            activeSectionId === section.id && !activeAlgorithmId
              ? 'bg-brand-50 font-medium text-brand-700'
              : ''
          "
        >
          章节总览
        </router-link>

        <router-link
          v-for="alg in section.algorithms"
          :key="alg.id"
          :to="`/${section.id}/${alg.id}`"
          class="group flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] transition-colors"
          :class="
            activeAlgorithmId === alg.id
              ? 'bg-brand-50 font-medium text-brand-700'
              : 'text-stone-600 hover:bg-stone-50 hover:text-brand-700'
          "
        >
          <span class="flex-1 truncate">{{ alg.name }}</span>
          <span
            class="h-1.5 w-1.5 shrink-0 rounded-full"
            :class="
              alg.status === 'ready'
                ? 'bg-brand-500'
                : alg.status === 'wip'
                  ? 'bg-amber-400'
                  : 'bg-stone-300'
            "
          />
        </router-link>

        <p
          v-if="section.algorithms.length === 0"
          class="px-3 py-1.5 text-xs text-stone-400"
        >
          （规划中，后续加入）
        </p>
      </div>
    </nav>

    <!-- 底部状态 -->
    <div class="border-t border-stone-200/70 px-5 py-3 text-[11px] text-stone-400">
      <p>模块总数：{{ sections.reduce((n, s) => n + s.algorithms.length, 0) }}</p>
      <p class="mt-0.5">
        图例：
        <span class="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-brand-500" /> 已完成
        <span class="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-amber-400" /> 进行中
        <span class="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-stone-300" /> 待实现
      </p>
    </div>
  </aside>
</template>
