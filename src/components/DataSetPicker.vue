<script setup lang="ts">
import { computed, ref, watch } from 'vue'

export interface DataSetItem {
  id: string
  name: string
  /** 图片 URL（相对 public/datasets 或任意） */
  url?: string
  note?: string
  builtin?: boolean
}

const props = defineProps<{
  items: DataSetItem[]
  /** 当前选中的数据集 id */
  modelValue?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', id: string): void
  (e: 'select', item: DataSetItem): void
}>()

const selectedId = ref<string>('')

watch(
  () => props.modelValue,
  (v) => {
    if (v) selectedId.value = v
  },
  { immediate: true },
)

const builtins = computed(() => props.items.filter((i) => i.builtin))
const uploads = computed(() => props.items.filter((i) => !i.builtin))

function select(item: DataSetItem) {
  selectedId.value = item.id
  emit('update:modelValue', item.id)
  emit('select', item)
}
</script>

<template>
  <div>
    <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
      数据集选择
    </h3>
    <div class="grid grid-cols-2 gap-2 md:grid-cols-3">
      <button
        v-for="item in [...builtins, ...uploads]"
        :key="item.id"
        class="flex cursor-pointer flex-col items-start gap-0.5 rounded-lg border p-2.5 text-left transition-colors"
        :class="
          selectedId === item.id
            ? 'border-brand-500 bg-brand-50'
            : 'border-stone-200 bg-white hover:border-brand-300'
        "
        @click="select(item)"
      >
        <img
          v-if="item.url"
          :src="item.url"
          :alt="item.name"
          class="mb-1.5 h-14 w-full rounded object-cover"
          loading="lazy"
        />
        <span class="text-xs font-medium text-stone-700">{{ item.name }}</span>
        <span v-if="item.note" class="text-[11px] text-stone-400">{{ item.note }}</span>
      </button>
    </div>
    <p v-if="props.items.length === 0" class="text-xs text-stone-400">
      暂无预置数据集，可使用上方"本地上传"
    </p>
  </div>
</template>
