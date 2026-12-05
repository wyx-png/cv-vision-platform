<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  /** 256 个 bin 的计数 */
  bins: number[]
  /** 标题 */
  title?: string
  /** 主色 */
  color?: string
}>()

const W = 512
const H = 200
const PAD = 24

const maxCount = computed(() => Math.max(1, ...props.bins))

const path = computed(() => {
  const step = (W - PAD * 2) / 256
  let d = ''
  for (let i = 0; i < 256; i++) {
    const x = PAD + i * step
    const y = H - PAD - (props.bins[i] / maxCount.value) * (H - PAD * 2)
    d += (i === 0 ? 'M' : 'L') + x.toFixed(1) + ' ' + y.toFixed(1)
  }
  d += ` L${W - PAD} ${H - PAD} L${PAD} ${H - PAD} Z`
  return d
})

const color = computed(() => props.color ?? '#256858')
</script>

<template>
  <div>
    <p v-if="props.title" class="mb-1 text-xs font-medium text-stone-500">{{ props.title }}</p>
    <svg
      :viewBox="`0 0 ${W} ${H}`"
      class="w-full rounded border border-stone-100 bg-white"
      role="img"
      :aria-label="props.title ?? '直方图'"
    >
      <!-- 网格 -->
      <line
        v-for="y in [0.25, 0.5, 0.75]"
        :key="y"
        :x1="PAD"
        :x2="W - PAD"
        :y1="H - PAD - y * (H - PAD * 2)"
        :y2="H - PAD - y * (H - PAD * 2)"
        stroke="#e7e5e4"
        stroke-dasharray="3 3"
        stroke-width="1"
      />
      <!-- 曲线 -->
      <path :d="path" :fill="color" fill-opacity="0.28" />
      <path
        :d="path"
        fill="none"
        :stroke="color"
        stroke-width="1.5"
        stroke-linejoin="round"
      />
      <!-- 坐标轴 -->
      <line :x1="PAD" :y1="H - PAD" :x2="W - PAD" :y2="H - PAD" stroke="#a8a29e" stroke-width="1" />
      <line :x1="PAD" :y1="H - PAD" :x2="PAD" :y2="8" stroke="#a8a29e" stroke-width="1" />
      <text :x="PAD" :y="H - 8" font-size="9" fill="#a8a29e">0</text>
      <text :x="W - PAD - 24" :y="H - 8" font-size="9" fill="#a8a29e">255</text>
      <text :x="6" :y="14" font-size="9" fill="#a8a29e">{{ maxCount }}</text>
    </svg>
  </div>
</template>
