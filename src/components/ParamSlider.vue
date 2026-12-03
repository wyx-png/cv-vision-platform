<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  modelValue: number
  label?: string
  min?: number
  max?: number
  step?: number
  unit?: string
}>()

const emit = defineEmits<{ (e: 'update:modelValue', v: number): void }>()

const value = computed({
  get: () => props.modelValue,
  set: (v: number) => emit('update:modelValue', v),
})
</script>

<template>
  <label class="block">
    <span class="mb-1 flex items-baseline justify-between text-xs text-stone-500">
      <span>{{ props.label }}</span>
      <span class="font-mono text-stone-700">
        {{ props.modelValue }}{{ props.unit ?? '' }}
      </span>
    </span>
    <input
      v-model.number="value"
      type="range"
      :min="props.min ?? 0"
      :max="props.max ?? 100"
      :step="props.step ?? 1"
      class="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-stone-200 accent-brand-600"
    />
  </label>
</template>
