<script setup lang="ts">
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import SideNav from '@/components/SideNav.vue'
import BreadcrumbBar from '@/components/BreadcrumbBar.vue'

const route = useRoute()
const mobileNavOpen = ref(false)

watch(
  () => route.fullPath,
  () => {
    mobileNavOpen.value = false
  },
)
</script>

<template>
  <div class="min-h-screen">
    <!-- 移动端遮罩 -->
    <div
      v-if="mobileNavOpen"
      class="fixed inset-0 z-30 bg-black/30 lg:hidden"
      @click="mobileNavOpen = false"
    />

    <!-- 侧边导航 -->
    <SideNav :open="mobileNavOpen" />

    <!-- 主内容 -->
    <div class="lg:pl-72">
      <header
        class="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-stone-200/70 bg-paper/95 px-4 backdrop-blur md:px-6"
      >
        <button
          class="btn-ghost !px-2 lg:hidden"
          aria-label="打开导航"
          @click="mobileNavOpen = !mobileNavOpen"
        >
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <BreadcrumbBar />
        <div class="ml-auto hidden text-xs text-stone-400 md:block">
          纯静态 · 无后端 · GitHub Pages
        </div>
      </header>

      <main class="mx-auto max-w-[1180px] px-4 py-6 md:px-6 md:py-8">
        <router-view />
      </main>

      <footer class="border-t border-stone-200/70 px-4 py-8 text-center text-xs text-stone-400 md:px-6">
        <p>计算机视觉算法可视化平台 · 基础算法 + 视觉任务 + 前沿提升</p>
        <p class="mt-1">纯静态 · 无后端 · 可离线运行 · 由 GitHub Actions 自动部署</p>
      </footer>
    </div>
  </div>
</template>
