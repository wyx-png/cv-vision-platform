<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { putImageDataToCanvas } from '@/lib/image'

const props = defineProps<{
  data: ImageData | null
  label?: string
}>()

const canvas = ref<HTMLCanvasElement | null>(null)

watch(
  () => props.data,
  async (d) => {
    await nextTick()
    if (d && canvas.value) putImageDataToCanvas(canvas.value, d)
  },
  { immediate: true },
)
</script>

<template>
  <figure>
    <div class="relative overflow-hidden rounded-lg bg-stone-100 ring-1 ring-stone-200">
      <canvas
        v-if="props.data"
        ref="canvas"
        class="block max-h-[420px] w-full object-contain"
      />
      <div v-else class="flex h-40 items-center justify-center text-xs text-stone-400">
        暂无数据
      </div>
    </div>
    <figcaption
      v-if="props.label"
      class="mt-1.5 text-center text-xs font-medium text-stone-500"
    >
      {{ props.label }}
    </figcaption>
  </figure>
</template>
