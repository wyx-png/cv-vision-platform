<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { sections, getAlgorithm } from '@/config/algorithms'

const route = useRoute()

const crumbs = computed(() => {
  const items: { text: string; to?: string }[] = [{ text: '总览', to: '/' }]
  const sectionId = String(route.params.sectionId ?? '')
  const algorithmId = String(route.params.algorithmId ?? '')
  const section = sections.find((s) => s.id === sectionId)
  if (section) {
    items.push({ text: section.name, to: `/${section.id}` })
  }
  const alg = algorithmId ? getAlgorithm(algorithmId) : undefined
  if (alg) {
    items.push({ text: alg.name })
  }
  return items
})
</script>

<template>
  <nav class="flex items-center gap-1.5 overflow-x-auto text-sm whitespace-nowrap">
    <template v-for="(c, i) in crumbs" :key="i">
      <span v-if="i > 0" class="text-stone-300">/</span>
      <router-link
        v-if="c.to"
        :to="c.to"
        class="text-stone-400 transition-colors hover:text-brand-700"
      >
        {{ c.text }}
      </router-link>
      <span v-else class="font-medium text-ink">{{ c.text }}</span>
    </template>
  </nav>
</template>
