<script setup lang="ts">
import { ref } from 'vue'

const emit = defineEmits<{
  (e: 'uploaded', url: string, file: File): void
}>()

const inputRef = ref<HTMLInputElement | null>(null)
const dragging = ref(false)

function onFile(file: File | undefined) {
  if (!file || !file.type.startsWith('image/')) return
  const url = URL.createObjectURL(file)
  emit('uploaded', url, file)
}

function onDrop(e: DragEvent) {
  dragging.value = false
  onFile(e.dataTransfer?.files?.[0])
}

function trigger() {
  inputRef.value?.click()
}
</script>

<template>
  <div>
    <input
      ref="inputRef"
      type="file"
      accept="image/*"
      class="hidden"
      @change="onFile(($event.target as HTMLInputElement).files?.[0])"
    />
    <div
      class="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed px-4 py-5 text-center transition-colors"
      :class="dragging ? 'border-brand-400 bg-brand-50' : 'border-stone-200 hover:border-brand-300'"
      @click="trigger"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <svg class="h-6 w-6 text-stone-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
        <path stroke-linecap="round" stroke-linejoin="round" d="M12 16V4m0 0L8 8m4-4l4 4M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
      </svg>
      <p class="text-xs text-stone-500">点击选择或拖入本地图片</p>
      <p class="text-[11px] text-stone-400">JPG / PNG</p>
    </div>
  </div>
</template>
