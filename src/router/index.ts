import { createRouter, createWebHashHistory } from 'vue-router'
import { getAlgorithm, sections } from '@/config/algorithms'

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
  }
}

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      component: () => import('@/views/HomeView.vue'),
      meta: { title: '总览' },
    },
    {
      path: '/:sectionId',
      name: 'section',
      component: () => import('@/views/SectionView.vue'),
    },
    {
      path: '/:sectionId/:algorithmId',
      name: 'algorithm',
      component: () => import('@/views/AlgorithmView.vue'),
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: () => import('@/views/NotFoundView.vue'),
    },
  ],
  scrollBehavior() {
    return { top: 0 }
  },
})

router.beforeEach((to) => {
  const sectionId = String(to.params.sectionId ?? '')
  const algorithmId = String(to.params.algorithmId ?? '')
  const section = sections.find((s) => s.id === sectionId)
  const alg = algorithmId ? getAlgorithm(algorithmId) : undefined

  const base = '计算机视觉算法可视化平台'
  if (alg) document.title = `${alg.name} · ${base}`
  else if (section) document.title = `${section.name} · ${base}`
  else if (to.name === 'home') document.title = base
  else document.title = `未找到 · ${base}`
})

export default router
