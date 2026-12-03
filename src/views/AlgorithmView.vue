<script setup lang="ts">
import { computed } from 'vue'
import { defineAsyncComponent, type Component } from 'vue'
import { useRoute } from 'vue-router'
import { getAlgorithm } from '@/config/algorithms'
import NotFoundView from '@/views/NotFoundView.vue'

const route = useRoute()

const meta = computed(() => getAlgorithm(String(route.params.algorithmId ?? '')))

/** 缓存已包装的异步组件，避免路由切换时重复创建 */
const cache = new Map<string, Component>()

const component = computed(() => {
  const m = meta.value
  if (!m) return undefined
  let c = cache.get(m.id)
  if (!c) {
    c = defineAsyncComponent(m.component)
    cache.set(m.id, c)
  }
  return c
})
</script>

<template>
  <Suspense>
    <component :is="component" v-if="component" :key="meta?.id" />
    <NotFoundView v-else />
  </Suspense>
</template>
