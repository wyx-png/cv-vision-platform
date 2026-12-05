<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  /** 按行优先排列的核权重（size × size 个） */
  kernel: number[]
  size: number
  /** 数值显示精度 */
  digits?: number
}>()

const maxAbs = computed(() => Math.max(...props.kernel.map((v) => Math.abs(v)), 1e-9))

function fmt(v: number): string {
  return v.toFixed(props.digits ?? 2)
}
</script>

<template>
  <div
    class="grid gap-1"
    :style="{
      gridTemplateColumns: `repeat(${props.size}, minmax(0, 1fr))`,
      maxWidth: `${props.size * 76}px`,
    }"
  >
    <div
      v-for="(v, i) in props.kernel"
      :key="i"
      class="flex h-10 items-center justify-center rounded font-mono text-[11px]"
      :class="v >= 0 ? 'bg-brand-50 text-brand-800' : 'bg-rose-50 text-rose-700'"
      :style="{ opacity: 0.15 + 0.85 * (Math.abs(v) / maxAbs) }"
    >
      {{ fmt(v) }}
    </div>
  </div>
</template>
