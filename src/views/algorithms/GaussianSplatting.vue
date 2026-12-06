<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import ImageCanvas from '@/components/ImageCanvas.vue'
import ParamSlider from '@/components/ParamSlider.vue'
import { getAlgorithm } from '@/config/algorithms'
import {
  loadImage,
  imageToImageData,
  matchKeypoints,
  drawMatchLines,
  createRansacState,
  ransacStep,
  ransacRefine,
  type MatchResult,
  type RansacState,
} from '@/lib/image'
import {
  parsePoints3DBin,
  renderPointCloud,
  cloudStats,
  fitViewDist,
  type GsPointCloud,
} from '@/lib/gs'

const meta = getAlgorithm('gaussian-splatting')!

const BASE = import.meta.env.BASE_URL + 'datasets/'
const VIDEO_SRC = import.meta.env.BASE_URL + 'videos/gs_dynamic.mp4'

// ---------- 子模块切换 ----------
type SubTab = 'wall' | 'mask' | 'match' | 'pointcloud' | 'video'

const subTabs: { id: SubTab; name: string; note: string }[] = [
  { id: 'wall', name: '① 照片采集', note: '环绕拍摄照片墙' },
  { id: 'mask', name: '② 前景掩膜', note: '背景去除前后对比' },
  { id: 'match', name: '③ SIFT 匹配', note: '特征匹配 + RANSAC' },
  { id: 'pointcloud', name: '④ 稀疏点云', note: 'COLMAP 重建可旋转查看' },
  { id: 'video', name: '⑤ 动态模型', note: '3DGS 训练输出' },
]

const subTab = ref<SubTab>('wall')

// ---------- ① 照片墙 ----------
const wallPhotos = [
  { src: '1213', name: '老式车床', note: '环绕采集第 1 张，正侧 45° 视角' },
  { src: '1257', name: '车床侧面', note: '绕行约 1/6 圈后的机位' },
  { src: '1288', name: '工业展品', note: '绕行约 1/3 圈后的机位' },
  { src: '1319', name: '展品背面', note: '绕行约 1/2 圈后的机位' },
  { src: '1346', name: '展品另一侧', note: '绕行约 2/3 圈后的机位' },
  { src: '1368', name: '展品细节', note: '绕行约 3/4 圈后的机位' },
  { src: '1468', name: '展品全貌', note: '补充机位，覆盖顶部结构' },
  { src: '1498', name: '展品收尾', note: '补拍视角，丰富纹理覆盖' },
].map((p, i) => ({
  id: i + 1,
  src: `${BASE}gs_photo_${String(i + 1).padStart(2, '0')}.jpg`,
  file: p.src,
  name: p.name,
  note: p.note,
}))

const wallSel = ref(1)

// ---------- ② 前景掩膜 ----------
type MaskMode = 'slide' | 'side' | 'diff'

const maskPairs = [
  { id: 1, name: '老式车床（1213.jpg）', note: '背景被掩膜置黑，前景完整保留' },
  { id: 2, name: '工业展品（1288.jpg）', note: '机位不同，掩膜边界随视角变化' },
  { id: 3, name: '展品全貌（1468.jpg）', note: '含顶部结构，掩膜边缘较复杂' },
]

const maskPairId = ref(1)
const maskPct = ref(50)
const maskMode = ref<MaskMode>('slide')

const maskModeOptions: { id: MaskMode; name: string }[] = [
  { id: 'slide', name: '滑动对比' },
  { id: 'side', name: '并排' },
  { id: 'diff', name: '差异图' },
]

const maskPair = computed(
  () => maskPairs.find((p) => p.id === maskPairId.value) ?? maskPairs[0],
)
const maskSrcA = computed(() => `${BASE}gs_mask_${maskPair.value.id}a.jpg`)
const maskSrcB = computed(() => `${BASE}gs_mask_${maskPair.value.id}b.jpg`)
const maskSrcDiff = computed(() => `${BASE}gs_diff_${maskPair.value.id}.jpg`)

// ---------- ③ SIFT 匹配 ----------
const matchMax = ref(140)
const matchRatio = ref(0.8)
const ransacIter = ref(60)
const ransacThresh = ref(4)

const matchLeft = ref<ImageData | null>(null)
const matchRight = ref<ImageData | null>(null)
const matchBusy = ref(false)
const matchError = ref('')
const matchRes = ref<MatchResult | null>(null)

async function loadMatchPair() {
  if (matchLeft.value && matchRight.value) return
  matchBusy.value = true
  matchError.value = ''
  try {
    const [l, r] = await Promise.all([
      loadImage(BASE + 'gs_match_l.jpg'),
      loadImage(BASE + 'gs_match_r.jpg'),
    ])
    matchLeft.value = imageToImageData(l, 480)
    matchRight.value = imageToImageData(r, 480)
  } catch (e) {
    matchError.value = e instanceof Error ? e.message : '图像对加载失败'
  } finally {
    matchBusy.value = false
  }
}

// 匹配计算（防抖）
let matchTimer: number | undefined

function scheduleMatch() {
  window.clearTimeout(matchTimer)
  matchBusy.value = true
  matchTimer = window.setTimeout(() => {
    if (matchLeft.value && matchRight.value) {
      matchRes.value = matchKeypoints(
        matchLeft.value,
        matchRight.value,
        matchMax.value,
        matchRatio.value,
      )
    }
    matchBusy.value = false
  }, 200)
}

watch([matchLeft, matchRight, matchMax, matchRatio], scheduleMatch)

// RANSAC 动画（复用图像拼接页的交互模式）
const playing = ref(false)
const ransacState = ref<RansacState | null>(null)
const ransacFrame = ref<ImageData | null>(null)

let ransacTimer: number | undefined

function currentFrame(): ImageData | null {
  const mr = matchRes.value
  if (!mr) return null
  if (!matchLeft.value || !matchRight.value) return null
  const st = ransacState.value
  if (!st) return mr.visual
  const flags = st.done ? st.bestInliers : st.curInliers
  return drawMatchLines(
    matchLeft.value,
    matchRight.value,
    mr.matches,
    mr.leftPts,
    mr.rightPts,
    (i) => (flags[i] ? 'inlier' : 'outlier'),
    st.done ? [] : st.sampled,
  )
}

function startRansac() {
  const mr = matchRes.value
  if (!mr || playing.value || !matchLeft.value || !matchRight.value) return
  playing.value = true
  ransacState.value = createRansacState(ransacIter.value, ransacThresh.value)
  ransacFrame.value = currentFrame()
  ransacTimer = window.setInterval(() => {
    const st = ransacState.value
    if (!st || !mr || !matchLeft.value || !matchRight.value) return
    ransacStep(st, mr.matches, mr.leftPts, mr.rightPts)
    ransacFrame.value = currentFrame()
    if (st.done) {
      window.clearInterval(ransacTimer)
      // 用全部内点重新最小二乘拟合，得到最终 H（几何一致的匹配点对即 SfM 三角化的输入）
      ransacRefine(st, mr.matches, mr.leftPts, mr.rightPts)
      ransacFrame.value = currentFrame()
      playing.value = false
    }
  }, 120)
}

function resetRansac() {
  window.clearInterval(ransacTimer)
  playing.value = false
  ransacState.value = null
  ransacFrame.value = matchRes.value?.visual ?? null
}

watch(matchRes, () => {
  resetRansac()
  ransacFrame.value = matchRes.value?.visual ?? null
})

watch([ransacIter, ransacThresh], resetRansac)

const inlierRate = computed(() => {
  const mr = matchRes.value
  const st = ransacState.value
  if (!mr || !st || mr.matches.length === 0) return null
  return (st.bestCount / mr.matches.length) * 100
})

// ---------- ④ COLMAP 稀疏点云 ----------
type DensityId = 'sparse' | 'mid' | 'dense' | 'full'

const densityMap: Record<DensityId, number> = { sparse: 6, mid: 3, dense: 2, full: 1 }

const densityOptions: { id: DensityId; name: string }[] = [
  { id: 'sparse', name: '稀疏' },
  { id: 'mid', name: '中等' },
  { id: 'dense', name: '密集' },
  { id: 'full', name: '全部' },
]

const pcCanvas = ref<HTMLCanvasElement | null>(null)
const cloud = ref<GsPointCloud | null>(null)
const pcBusy = ref(false)
const pcError = ref('')
const densityId = ref<DensityId>('dense')
const pointSize = ref(2.8)
const autoRotate = ref(true)

// 初始角度：3/4 俯视（43°），距离由 fitViewDist 按画布尺寸自动适配
const view = reactive({ yaw: 0.1, pitch: 0.75, dist: 2.4, fovDeg: 50 })
const initialYaw = view.yaw
const initialPitch = view.pitch
let fittedDist = 0
let fittedW = 0
let fittedH = 0

function resetView() {
  view.yaw = initialYaw
  view.pitch = initialPitch
  view.dist = fittedDist > 0 ? fittedDist : view.dist
  view.fovDeg = 50
}

const stats = computed(() => (cloud.value ? cloudStats(cloud.value) : []))

let rafId = 0
let lastT = 0
let dragging = false
let lastX = 0
let lastY = 0

function drawCloud() {
  const canvas = pcCanvas.value
  if (!canvas || !cloud.value) return
  const dpr = window.devicePixelRatio || 1
  const cw = canvas.clientWidth
  const ch = canvas.clientHeight
  if (cw === 0 || ch === 0) return
  const pw = Math.round(cw * dpr)
  const ph = Math.round(ch * dpr)
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw
    canvas.height = ph
  }
  // 首次渲染/画布尺寸变化时自动适配相机距离，让点云充满画布
  if (fittedW !== pw || fittedH !== ph) {
    fittedDist = fitViewDist(cloud.value, pw, ph, view.yaw, view.pitch, view.fovDeg, 0.7)
    view.dist = fittedDist
    fittedW = pw
    fittedH = ph
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  renderPointCloud(ctx, cloud.value, view, pw, ph, densityMap[densityId.value], pointSize.value * dpr)
}

// 按需重绘：视角/参数变化或自动旋转时才画，静止时零开销
let needDraw = true

function requestDraw() {
  needDraw = true
}

function loop(t: number) {
  if (lastT > 0 && autoRotate.value && !dragging) {
    view.yaw += ((t - lastT) / 16.7) * 0.006
    needDraw = true
  }
  lastT = t
  if (needDraw) {
    drawCloud()
    needDraw = false
  }
  rafId = requestAnimationFrame(loop)
}

watch([() => view.yaw, () => view.pitch, () => view.dist, () => view.fovDeg, pointSize, densityId], requestDraw)

async function onPcMounted() {
  if (!cloud.value && !pcBusy.value) {
    pcBusy.value = true
    pcError.value = ''
    try {
      const resp = await fetch(BASE + 'gs_points3d.bin')
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
      const buf = await resp.arrayBuffer()
      cloud.value = parsePoints3DBin(buf)
    } catch (e) {
      pcError.value = e instanceof Error ? e.message : '点云加载失败'
    } finally {
      pcBusy.value = false
    }
  }
  if (rafId === 0) {
    lastT = 0
    needDraw = true
    rafId = requestAnimationFrame(loop)
  }
}

function onPcUnmounted() {
  cancelAnimationFrame(rafId)
  rafId = 0
}

function onPointerDown(e: PointerEvent) {
  dragging = true
  lastX = e.clientX
  lastY = e.clientY
}

function onPointerMove(e: PointerEvent) {
  if (!dragging) return
  view.yaw += (e.clientX - lastX) * 0.008
  view.pitch = Math.min(1.5, Math.max(-1.5, view.pitch + (e.clientY - lastY) * 0.008))
  lastX = e.clientX
  lastY = e.clientY
}

function onPointerUp() {
  dragging = false
}

function onWheel(e: WheelEvent) {
  view.dist = Math.min(8, Math.max(1.6, view.dist * (e.deltaY > 0 ? 1.12 : 1 / 1.12)))
}

onUnmounted(() => {
  window.clearTimeout(matchTimer)
  window.clearInterval(ransacTimer)
  cancelAnimationFrame(rafId)
})

// ---------- 数据与代码 Tab ----------
const codeSnippets = [
  {
    title: 'COLMAP points3D.bin 二进制解析（真实输出直接加载）',
    code: `// 官方格式（小端）：uint64 点数，每点 43 字节头 + track 列表
const view = new DataView(buffer)
const count = Number(view.getBigUint64(0, true))
for (let i = 0; i < count; i++) {
  off += 8                                    // point3D_id
  const x = view.getFloat64(off, true)        // 3D 坐标 ×3
  const y = view.getFloat64(off + 8, true)
  const z = view.getFloat64(off + 16, true)
  off += 24
  r = view.getUint8(off); g = view.getUint8(off + 1); b = view.getUint8(off + 2)
  off += 3                                    // 平均颜色
  off += 8                                    // error（重投影误差）
  const trackLen = Number(view.getBigUint64(off, true))   // 观测列表
  off += 8 + trackLen * 8                     // 跳过 image_id/point2D_idx 对
}`,
  },
  {
    title: '点云透视投影 + 深度排序（演示页渲染核心）',
    code: `// 旋转：先绕 Y 轴 yaw、再绕 X 轴 pitch（观察者绕物体转）
const x1 = x * cy + z * sy,  z1 = -x * sy + z * cy
const y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp
// 透视投影：相机在 +z 方向 dist 处看向原点
const s = f / (dist - z2)          // f = (h/2) / tan(fov/2)
screenX = w / 2 + x1 * s
screenY = h / 2 - y2 * s
// 深度排序（画家算法）：远点先画，近点覆盖
order.sort((a, b) => z2[a] - z2[b])`,
  },
  {
    title: '3DGS 渲染方程：高斯泼溅（论文核心）',
    code: `// 每个高斯：中心 μ、3D 协方差 Σ、颜色 c、不透明度 α
// ① 协方差投影到屏幕：Σ' = J W Σ Wᵀ Jᵀ
//    W 为视角变换，J 为投影近似的雅可比
// ② 按深度排序后逐像素 α 混合（从前到后）：
C = Σᵢ cᵢ · αᵢ · Πⱼ<ᵢ (1 - αⱼ)
//    αᵢ = σᵢ · exp(-½(x - μᵢ')ᵀ Σᵢ'⁻¹(x - μᵢ'))
// ③ 自适应密度控制：梯度累积 → 分裂/克隆/剪枝
// ④ 损失：L1 + λ·D-SSIM，迭代优化 μ/Σ/c/α`,
  },
]
</script>

<template>
  <AlgorithmPage :meta="meta">
    <!-- ================= 演示 Tab ================= -->
    <template #demo>
      <div class="grid gap-5 xl:grid-cols-[300px_1fr]">
        <!-- 左侧控制面板 -->
        <div class="space-y-5">
          <div class="card p-4">
            <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              重建流程
            </h3>
            <div class="space-y-1.5">
              <button
                v-for="t in subTabs"
                :key="t.id"
                type="button"
                class="w-full cursor-pointer rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors"
                :class="
                  subTab === t.id
                    ? 'border-brand-600 bg-brand-50 text-brand-800'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                :title="t.note"
                @click="subTab = t.id"
              >
                {{ t.name }}
              </button>
            </div>
            <p class="mt-2 text-[11px] leading-relaxed text-stone-400">
              五步对应 3DGS 重建流水线：采集 → 掩膜 → SfM → 初始化 → 训练渲染。全部使用本项目真实数据（133 张环绕实拍 + COLMAP 真实输出）。
            </p>
          </div>

          <!-- 各小节参数 -->
          <div v-if="subTab === 'mask'" class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              掩膜对比方式
            </h3>
            <div class="grid grid-cols-3 gap-1.5">
              <button
                v-for="m in maskModeOptions"
                :key="m.id"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  maskMode === m.id
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="maskMode = m.id"
              >
                {{ m.name }}
              </button>
            </div>
            <p v-if="maskMode === 'slide'" class="text-[11px] leading-relaxed text-stone-400">
              拖动图片上的滑块，观察掩膜前后差异（左侧 = 原图，右侧 = 掩膜图）。
            </p>
            <p v-else-if="maskMode === 'diff'" class="text-[11px] leading-relaxed text-stone-400">
              红色越深表示该区域被掩膜改动的程度越大。
            </p>
          </div>

          <div v-else-if="subTab === 'match'" class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              匹配与 RANSAC 参数
            </h3>
            <ParamSlider v-model="matchMax" label="每图关键点数" :min="60" :max="200" :step="10" />
            <ParamSlider v-model="matchRatio" label="比值测试阈值" :min="0.55" :max="0.95" :step="0.05" />
            <ParamSlider v-model="ransacIter" label="RANSAC 迭代次数" :min="20" :max="120" :step="10" />
            <ParamSlider v-model="ransacThresh" label="内点误差阈值（px）" :min="2" :max="10" :step="1" />
            <button
              type="button"
              class="w-full cursor-pointer rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="!matchRes || matchRes.matches.length < 4 || matchBusy"
              @click="playing ? resetRansac() : startRansac()"
            >
              {{ playing ? '■ 停止动画' : '▶ 播放 RANSAC 剔除动画' }}
            </button>
            <p class="text-[11px] leading-relaxed text-stone-400">
              SfM 正是用 SIFT 匹配 + RANSAC 求相机位姿，再用多视图几何三角化出 3D 点——即右侧"④ 稀疏点云"的来源。
            </p>
          </div>

          <div v-else-if="subTab === 'pointcloud'" class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              点云显示参数
            </h3>
            <p class="text-xs text-stone-500">渲染密度</p>
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="d in densityOptions"
                :key="d.id"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-[11px] font-medium transition-colors"
                :class="
                  densityId === d.id
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="densityId = d.id"
              >
                {{ d.name }}
              </button>
            </div>
            <ParamSlider v-model="pointSize" label="点大小" :min="0.6" :max="3" :step="0.1" />
            <label class="flex cursor-pointer items-center justify-between text-xs text-stone-600">
              <span>自动旋转</span>
              <input v-model="autoRotate" type="checkbox" class="h-4 w-4 accent-brand-600" />
            </label>
            <button
              type="button"
              class="w-full cursor-pointer rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-600 transition-colors hover:border-brand-300"
              @click="resetView"
            >
              重置视角
            </button>
            <p class="text-[11px] leading-relaxed text-stone-400">
              拖拽旋转视角，滚轮缩放。"全部"约 3.4 万点（浏览器软件渲染，低端设备建议中等密度）。
            </p>
          </div>

          <div v-else-if="subTab === 'video'" class="card p-4">
            <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              视频说明
            </h3>
            <p class="text-xs leading-relaxed text-stone-500">
              该视频为 3DGS 训练完成后的实时渲染输出（2.4 倍速）。模型由 ④ 中的稀疏点云初始化，经高斯优化后以任意新视角实时渲染——对比右侧稀疏点云，可直观感受"点"到"连续高质量画面"的跨越。
            </p>
          </div>

          <div v-else class="card p-4">
            <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              采集说明
            </h3>
            <p class="text-xs leading-relaxed text-stone-500">
              以展品为中心 360° 环绕拍摄，共 133 张（约 15° 间隔），黑背景棚拍减少背景干扰。点击右侧缩略图查看不同机位。
            </p>
          </div>
        </div>

        <!-- 右侧显示区 -->
        <div class="space-y-5">
          <!-- ① 照片墙 -->
          <template v-if="subTab === 'wall'">
            <div class="card p-4">
              <div class="mb-3 flex items-center justify-between">
                <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                  环绕采集照片墙（133 张中选取 8 张）
                </h3>
                <span class="font-mono text-xs text-stone-500">
                  {{ wallPhotos[wallSel - 1].file }}.jpg
                </span>
              </div>
              <div class="overflow-hidden rounded-lg bg-stone-950 ring-1 ring-stone-200">
                <img
                  :src="wallPhotos[wallSel - 1].src"
                  :alt="wallPhotos[wallSel - 1].name"
                  class="mx-auto block max-h-[380px] object-contain"
                  loading="lazy"
                />
              </div>
              <p class="mt-2 text-center text-xs text-stone-500">
                {{ wallPhotos[wallSel - 1].name }} · {{ wallPhotos[wallSel - 1].note }}
              </p>
              <div class="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-8">
                <button
                  v-for="p in wallPhotos"
                  :key="p.id"
                  type="button"
                  class="cursor-pointer overflow-hidden rounded-md ring-2 transition-all"
                  :class="
                    wallSel === p.id
                      ? 'ring-brand-600'
                      : 'ring-transparent hover:ring-brand-300'
                  "
                  @click="wallSel = p.id"
                >
                  <img :src="p.src" :alt="p.name" class="h-12 w-full object-cover" loading="lazy" />
                </button>
              </div>
            </div>
          </template>

          <!-- ② 前景掩膜 -->
          <template v-else-if="subTab === 'mask'">
            <div class="card p-4">
              <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                  前景掩膜对比 — {{ maskPair.name }}
                </h3>
                <div class="flex gap-1.5">
                  <button
                    v-for="p in maskPairs"
                    :key="p.id"
                    type="button"
                    class="cursor-pointer rounded-lg border px-2 py-1 text-xs font-medium transition-colors"
                    :class="
                      maskPairId === p.id
                        ? 'border-brand-600 bg-brand-50 text-brand-800'
                        : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                    "
                    @click="maskPairId = p.id"
                  >
                    场景 {{ p.id }}
                  </button>
                </div>
              </div>

              <!-- 滑动对比 -->
              <div v-if="maskMode === 'slide'" class="relative aspect-[5/4] overflow-hidden rounded-lg bg-stone-950 ring-1 ring-stone-200">
                <img :src="maskSrcA" alt="原图" class="absolute inset-0 h-full w-full object-cover" />
                <img
                  :src="maskSrcB"
                  alt="掩膜图"
                  class="absolute inset-0 h-full w-full object-cover"
                  :style="{ clipPath: `inset(0 0 0 ${maskPct}%)` }"
                />
                <div
                  class="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow"
                  :style="{ left: maskPct + '%' }"
                />
                <div
                  class="pointer-events-none absolute top-2 -translate-x-1/2 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-stone-800 shadow"
                  :style="{ left: maskPct + '%' }"
                >
                  ◀ 原图 | 掩膜 ▶
                </div>
                <input
                  v-model.number="maskPct"
                  type="range"
                  min="0"
                  max="100"
                  step="0.5"
                  class="absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
                  aria-label="掩膜对比滑块"
                />
              </div>

              <!-- 并排 -->
              <div v-else-if="maskMode === 'side'" class="grid gap-3 md:grid-cols-2">
                <figure>
                  <div class="overflow-hidden rounded-lg bg-stone-950 ring-1 ring-stone-200">
                    <img :src="maskSrcA" alt="原图" class="w-full object-cover" />
                  </div>
                  <figcaption class="mt-1.5 text-center text-xs text-stone-500">原始照片</figcaption>
                </figure>
                <figure>
                  <div class="overflow-hidden rounded-lg bg-stone-950 ring-1 ring-stone-200">
                    <img :src="maskSrcB" alt="掩膜图" class="w-full object-cover" />
                  </div>
                  <figcaption class="mt-1.5 text-center text-xs text-stone-500">
                    掩膜处理后（背景置黑）
                  </figcaption>
                </figure>
              </div>

              <!-- 差异热力图 -->
              <div v-else class="grid gap-3 md:grid-cols-2">
                <figure>
                  <div class="overflow-hidden rounded-lg bg-stone-950 ring-1 ring-stone-200">
                    <img :src="maskSrcA" alt="原图" class="w-full object-cover" />
                  </div>
                  <figcaption class="mt-1.5 text-center text-xs text-stone-500">原始照片</figcaption>
                </figure>
                <figure>
                  <div class="overflow-hidden rounded-lg bg-stone-950 ring-1 ring-stone-200">
                    <img :src="maskSrcDiff" alt="差异热力图" class="w-full object-cover" />
                  </div>
                  <figcaption class="mt-1.5 text-center text-xs text-stone-500">
                    掩膜改动区域（红 = 改动大）
                  </figcaption>
                </figure>
              </div>

              <p class="mt-3 text-xs leading-relaxed text-stone-400">
                3DGS 输入要求前景干净：掩膜把背景置黑后，SfM 只在前景纹理上提取特征、生成 3D 点，避免背景干扰导致重建杂散点。
              </p>
            </div>
          </template>

          <!-- ③ SIFT 匹配 -->
          <template v-else-if="subTab === 'match'">
            <div class="card p-4" @vue:mounted="loadMatchPair">
              <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                  相邻视角 SIFT 匹配（1213.jpg ↔ 1219.jpg）
                </h3>
                <div class="flex items-center gap-3 text-xs">
                  <span :class="matchBusy ? 'text-brand-600' : 'text-stone-400'">
                    {{ matchBusy ? '计算中…' : '实时更新' }}
                  </span>
                  <span v-if="matchRes" class="font-medium text-stone-600">
                    匹配 <span class="font-mono font-semibold text-brand-700">{{ matchRes.matches.length }}</span> 对
                    <template v-if="inlierRate !== null">
                      · 内点率 <span class="font-mono font-semibold text-brand-700">{{ inlierRate.toFixed(0) }}%</span>
                    </template>
                  </span>
                </div>
              </div>
              <div v-if="!matchLeft || !matchRight" class="flex h-64 items-center justify-center text-sm text-stone-400">
                {{ matchError || '加载图像对中…' }}
              </div>
              <template v-else>
                <ImageCanvas
                  v-if="ransacFrame"
                  :data="ransacFrame"
                  :label="playing ? 'RANSAC 迭代中：黄 = 本轮采样 4 点，绿 = 当前内点，红 = 外点' : ransacState && ransacState.done ? '迭代完成：绿 = 内点（几何一致，用于三角化），红 = 被剔除的误匹配' : '原始匹配连线（含误匹配）'"
                />
                <p class="mt-2 text-xs leading-relaxed text-stone-400">
                  {{
                    playing
                      ? 'RANSAC 迭代中：随机采样 4 对匹配拟合基础矩阵，统计内点，多轮迭代取内点最多的模型。'
                      : ransacState && ransacState.done
                        ? '迭代完成：绿线为通过几何一致性检验的内点，SfM 即用这些可靠匹配求相机位姿、三角化 3D 点。'
                        : '原始匹配连线（含误匹配）。点击左侧按钮播放 RANSAC 剔除动画。'
                  }}
                </p>
              </template>
            </div>
          </template>

          <!-- ④ 稀疏点云 -->
          <template v-else-if="subTab === 'pointcloud'">
            <div class="card p-4" @vue:mounted="onPcMounted" @vue:unmounted="onPcUnmounted">
              <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                  COLMAP 稀疏重建点云（可拖拽旋转 / 滚轮缩放）
                </h3>
                <span v-if="cloud" class="font-mono text-xs text-stone-500">
                  {{ cloud.count.toLocaleString() }} 点 · 真实 points3D.bin
                </span>
              </div>
              <div
                class="relative overflow-hidden rounded-lg ring-1 ring-stone-200"
                style="touch-action: none"
              >
                <canvas
                  v-if="cloud"
                  ref="pcCanvas"
                  class="block h-[440px] w-full cursor-grab active:cursor-grabbing"
                  @pointerdown="onPointerDown"
                  @pointermove="onPointerMove"
                  @pointerup="onPointerUp"
                  @pointerleave="onPointerUp"
                  @wheel.prevent="onWheel"
                />
                <div
                  v-else
                  class="flex h-[440px] items-center justify-center bg-stone-950 text-sm text-stone-400"
                >
                  {{ pcBusy ? '点云解析中…' : pcError || '加载失败' }}
                </div>
              </div>
              <div v-if="cloud" class="mt-3 grid gap-2 text-xs text-stone-500 sm:grid-cols-3">
                <div v-for="(s, i) in stats" :key="i" class="rounded-lg bg-stone-50 px-3 py-2">
                  {{ s.text }}
                </div>
              </div>
            </div>
          </template>

          <!-- ⑤ 动态模型视频 -->
          <template v-else>
            <div class="card p-4">
              <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                  3DGS 训练输出 — 动态模型实时渲染（2.4 倍速）
                </h3>
                <span class="font-mono text-xs text-stone-500">gs_dynamic.mp4</span>
              </div>
              <div class="overflow-hidden rounded-lg bg-stone-950 ring-1 ring-stone-200">
                <video
                  :src="VIDEO_SRC"
                  class="mx-auto block max-h-[420px] w-full"
                  controls
                  muted
                  autoplay
                  loop
                  playsinline
                />
              </div>
              <p class="mt-3 text-xs leading-relaxed text-stone-400">
                训练收敛后的 3DGS 模型可在任意新视角下实时渲染出连续、高质量的图像（60fps），完全消除了稀疏点云的空洞感。从 ④ 到 ⑤，就是 3DGS "点 → 高斯 → 实时照片级渲染"的核心跨越。
              </p>
            </div>
          </template>
        </div>
      </div>
    </template>

    <!-- ================= 过程 Tab ================= -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">完整流水线：从照片到实时渲染的 3D 模型</h2>
          <div class="grid gap-3 md:grid-cols-5">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">① 照片采集</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">环绕展品拍摄 133 张照片，覆盖全部视角（演示页"照片墙"）</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">② 前景掩膜</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">去除背景干扰，保证重建只针对前景展品（演示页"掩膜对比"）</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">③ SfM 稀疏重建</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">COLMAP：SIFT 匹配 + RANSAC 求位姿 → 三角化 3D 点（演示页"匹配"与"点云"）</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">④ 3DGS 初始化与优化</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">点云初始化高斯 → 可微泼溅光栅化 → 梯度反传迭代优化</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">⑤ 实时渲染</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">任意新视角 60fps 照片级渲染（演示页"动态模型"视频）</p>
            </div>
          </div>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">为什么需要掩膜？</h2>
          <p class="text-sm leading-relaxed text-stone-600">
            3DGS 重建的目标是前景物体。若照片背景杂乱，SfM 会在背景区域生成大量 3D 点，高斯优化也会浪费容量在背景上。掩膜将背景置黑后：
          </p>
          <ul class="mt-3 space-y-1.5 text-sm leading-relaxed text-stone-600">
            <li>· 特征提取与匹配全部集中在前景纹理，位姿估计更准</li>
            <li>· 三角化出的 3D 点只属于前景，初始化更干净</li>
            <li>· 训练时背景区域无损失监督，优化全部集中在物体上</li>
          </ul>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">COLMAP：从 2D 匹配到 3D 点</h2>
          <div class="mb-3 grid gap-3 md:grid-cols-2">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">增量式 SfM</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                选一对视角初始化 → PnP 注册新图像（2D-3D 对应）→ 三角化新 3D 点 → 光束法平差（BA）全局优化。演示数据最终 34,371 个 3D 点，平均每个点被 4.7 幅图像共同观测（track）。
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">对极几何基础</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                两幅图的匹配点满足对极约束 x₂ᵀFx₁ = 0：基础矩阵 F 由 8 点法（RANSAC）估计，本质矩阵 E = K₂ᵀFK₁ 分解出相对位姿，再由三角化恢复 3D 坐标。演示页的 SIFT + RANSAC 正是这一过程的直观展示。
              </p>
            </div>
          </div>
          <div class="overflow-hidden rounded-lg ring-1 ring-stone-200">
            <img
              :src="BASE + 'gs_photo_01.jpg'"
              alt="重建对象示例"
              class="mx-auto max-h-[300px] object-contain"
              loading="lazy"
            />
          </div>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">3DGS 为什么"快"？</h2>
          <div class="mb-3 grid gap-3 md:grid-cols-3">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">显式场景表示</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                场景就是数百万个带参数的 3D 高斯，不需要 NeRF 那样的 MLP 网络逐点查询——渲染即"泼溅"到屏幕
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">可微光栅化</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                投影后的 2D 高斯按深度排序，直接 α 混合写像素，梯度可反传回 μ/Σ/c/α，训练几十分钟即可收敛
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">自适应密度控制</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                对欠重建区域分裂/克隆高斯，对过重建区域剪枝——从稀疏点云出发自动长成高保真模型
              </p>
            </div>
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            作为"提升与前沿"的收官内容：3DGS（SIGGRAPH 2023 最佳论文）把传统多视图几何（SIFT/RANSAC/SfM，前三个模块的内容）与可微渲染结合，代表了三维重建 + 神经渲染的新范式。演示页把真实重建数据的完整链路（采集 → 掩膜 → 匹配 → 点云 → 渲染视频）全部可视化。
          </p>
        </div>
      </div>
    </template>

    <!-- ================= 数据与代码 Tab ================= -->
    <template #code>
      <div v-for="s in codeSnippets" :key="s.title" class="card mb-4 p-5">
        <h2 class="mb-2 text-base font-semibold text-ink">{{ s.title }}</h2>
        <pre class="overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-xs leading-relaxed text-brand-100">{{ s.code }}</pre>
      </div>
    </template>
  </AlgorithmPage>
</template>
