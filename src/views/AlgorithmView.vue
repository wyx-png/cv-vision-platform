<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { getAlgorithm } from '@/config/algorithms'
import NotFoundView from '@/views/NotFoundView.vue'

const route = useRoute()

const meta = computed(() => getAlgorithm(String(route.params.algorithmId ?? '')))

const component = computed(() => {
  const m = meta.value
  return m ? m.component : undefined
})
</script>

<template>
  <Suspense>
    <component :is="component" v-if="component" :key="meta?.id" />
    <NotFoundView v-else />
  </Suspense>
</template>
