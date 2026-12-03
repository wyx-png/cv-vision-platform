<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { sections } from '@/config/algorithms'
import NotFoundView from '@/views/NotFoundView.vue'

const route = useRoute()

const section = computed(() =>
  sections.find((s) => s.id === String(route.params.sectionId ?? '')),
)
</script>

<template>
  <div v-if="section">
    <header class="mb-6">
      <h1 class="text-2xl font-bold text-ink md:text-3xl">
        {{ section.name }}
        <span class="ml-2 align-middle font-mono text-sm font-normal text-stone-400">
          {{ section.nameEn }}
        </span>
      </h1>
      <p class="mt-2 max-w-3xl text-sm leading-relaxed text-stone-600">
        {{ section.intro }}
      </p>
    </header>

    <div class="grid gap-4 md:grid-cols-2">
      <router-link
        v-for="alg in section.algorithms"
        :key="alg.id"
        :to="`/${section.id}/${alg.id}`"
        class="card card-hover block p-5"
      >
        <div class="flex items-start justify-between gap-3">
          <h2 class="text-base font-semibold text-ink">{{ alg.name }}</h2>
          <span
            class="chip shrink-0"
            :class="
              alg.status === 'ready'
                ? 'bg-brand-100 text-brand-700'
                : alg.status === 'wip'
                  ? 'bg-amber-100 text-amber-700'
                  : 'bg-stone-100 text-stone-500'
            "
          >
            {{
              alg.status === 'ready'
                ? '已完成'
                : alg.status === 'wip'
                  ? '进行中'
                  : '待实现'
            }}
          </span>
        </div>
        <p class="mt-1 font-mono text-xs text-stone-400">{{ alg.nameEn }}</p>
        <p class="mt-2 text-sm leading-relaxed text-stone-600">{{ alg.summary }}</p>
        <div class="mt-3 flex flex-wrap gap-1.5">
          <span
            v-for="tag in alg.tags"
            :key="tag"
            class="chip bg-stone-100 text-stone-600"
          >
            {{ tag }}
          </span>
        </div>
      </router-link>
    </div>

    <div
      v-if="section.algorithms.length === 0"
      class="card flex flex-col items-center gap-2 p-10 text-center"
    >
      <p class="text-sm text-stone-500">本部分模块规划中</p>
      <p class="text-xs text-stone-400">
        将在后续加入：SAM 交互分割、神经风格迁移、Grad-CAM 可解释性、NeRF/3DGS 讲解等
      </p>
    </div>
  </div>
  <NotFoundView v-else />
</template>
