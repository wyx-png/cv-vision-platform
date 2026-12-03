<script setup lang="ts">
import { sections, taskList, methodList } from '@/config/algorithms'

/** 任务 id → 对应算法 id（矩阵行首入口） */
const taskEntry: Record<string, string> = {
  classification: 'image-classification',
  segmentation: 'image-segmentation',
  detection: 'object-detection',
  biometrics: 'fingerprint-recognition',
  face: 'face-recognition',
  tracking: 'object-tracking',
}

/** 找到覆盖 (任务, 方法) 组合的算法 */
function findAlgorithm(taskId: string, methodId: string) {
  for (const s of sections) {
    for (const a of s.algorithms) {
      if (
        (a.tasks ?? []).includes(taskId) &&
        (a.methods ?? []).includes(methodId)
      ) {
        return { sectionId: s.id, alg: a }
      }
    }
  }
  return undefined
}

const stats = {
  total: sections.reduce((n, s) => n + s.algorithms.length, 0),
  ready: sections.reduce((n, s) => n + s.algorithms.filter((a) => a.status === 'ready').length, 0),
}
</script>

<template>
  <div>
    <!-- 首屏 -->
    <section class="mb-10">
      <h1 class="text-3xl font-bold text-ink md:text-4xl">
        计算机视觉算法的可视化平台
      </h1>
      <p class="mt-3 max-w-3xl text-sm leading-relaxed text-stone-600 md:text-base">
        围绕课程内容搭建的交互式算法地图：传统图像处理与深度学习两条路线并行，
        每个算法均可交互操作、查看处理过程、选择对应数据集。共收录
        {{ stats.total }} 个算法模块。
      </p>
    </section>

    <!-- 章节入口卡片 -->
    <section class="mb-10 grid gap-4 md:grid-cols-3">
      <router-link
        v-for="section in sections"
        :key="section.id"
        :to="`/${section.id}`"
        class="card card-hover block p-5"
      >
        <p class="text-xs font-semibold uppercase tracking-wider text-brand-600">
          {{ section.nameEn }}
        </p>
        <h2 class="mt-1 text-lg font-semibold text-ink">{{ section.name }}</h2>
        <p class="mt-2 line-clamp-3 text-xs leading-relaxed text-stone-500">
          {{ section.intro }}
        </p>
        <p class="mt-3 text-xs font-medium text-stone-400">
          {{ section.algorithms.length }} 个模块
          <template v-if="section.id === 'advanced'">（规划中）</template>
        </p>
      </router-link>
    </section>

    <!-- 矩阵：视觉任务 × 基础方法 -->
    <section class="card p-5">
      <h2 class="mb-1 text-lg font-semibold text-ink">任务 × 方法矩阵</h2>
      <p class="mb-4 text-xs text-stone-400">
        行：视觉任务；列：基础图像处理方法。点击实心格进入对应算法页。
      </p>
      <div class="overflow-x-auto">
        <table class="w-full min-w-[720px] border-separate border-spacing-1 text-sm">
          <thead>
            <tr>
              <th class="w-28 px-2 py-1 text-left text-xs font-medium text-stone-400">任务＼方法</th>
              <th
                v-for="m in methodList"
                :key="m.id"
                class="px-1 py-1 text-center text-xs font-medium text-stone-400"
              >
                {{ m.name }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="t in taskList" :key="t.id">
              <td class="px-2 py-1 text-xs font-medium text-stone-600">{{ t.name }}</td>
              <td v-for="m in methodList" :key="m.id" class="p-0.5 text-center">
                <template v-if="m.id === methodList[0].id">
                  <router-link
                    :to="`/tasks/${taskEntry[t.id]}`"
                    class="block rounded border border-brand-200 bg-brand-50 px-1 py-1.5 text-[11px] text-brand-700 transition-colors hover:bg-brand-100"
                    title="打开任务页"
                  >
                    任务页
                  </router-link>
                </template>
                <template v-else>
                  <router-link
                    v-if="findAlgorithm(t.id, m.id)"
                    :to="`/${findAlgorithm(t.id, m.id)!.sectionId}/${findAlgorithm(t.id, m.id)!.alg.id}`"
                    class="block rounded bg-brand-600/80 px-1 py-1.5 text-[11px] text-white transition-colors hover:bg-brand-600"
                    :title="`${findAlgorithm(t.id, m.id)!.alg.name}`"
                  >
                    ●
                  </router-link>
                  <span
                    v-else
                    class="block rounded bg-stone-100 px-1 py-1.5 text-[11px] text-stone-300"
                  >
                    —
                  </span>
                </template>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="mt-3 text-[11px] text-stone-400">
        示例：图像分割 × 边缘检测 → Canny 边界提取；生物特征识别 × 滤波 → 指纹 Gabor 增强。
      </p>
    </section>

    <!-- 全部模块速览 -->
    <section class="mt-10">
      <h2 class="mb-4 text-lg font-semibold text-ink">全部模块速览</h2>
      <div class="grid gap-3 md:grid-cols-2">
        <template v-for="section in sections" :key="`list-${section.id}`">
          <router-link
            v-for="alg in section.algorithms"
            :key="alg.id"
            :to="`/${section.id}/${alg.id}`"
            class="card card-hover flex items-center gap-3 p-4"
          >
            <span
              class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-semibold"
              :class="
                section.id === 'basics'
                  ? 'bg-teal-50 text-teal-700'
                  : section.id === 'tasks'
                    ? 'bg-indigo-50 text-indigo-600'
                    : 'bg-amber-50 text-amber-600'
              "
            >
              {{ alg.name.slice(0, 1) }}
            </span>
            <span class="min-w-0">
              <span class="block truncate text-sm font-medium text-ink">{{ alg.name }}</span>
              <span class="block truncate text-xs text-stone-400">{{ alg.summary }}</span>
            </span>
            <span class="ml-auto shrink-0 text-stone-300">→</span>
          </router-link>
        </template>
      </div>
    </section>
  </div>
</template>
