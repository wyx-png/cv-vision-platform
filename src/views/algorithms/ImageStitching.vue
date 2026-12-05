<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import ImageUploader from '@/components/ImageUploader.vue'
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
  buildPanorama,
  type MatchResult,
  type RansacState,
  type StitchResult,
} from '@/lib/image'

const meta = getAlgorithm('image-stitching')!

const BASE = import.meta.env.BASE_URL + 'datasets/'

// ---------- 图像对 ----------
interface PairOption {
  id: string
  name: string
  left: string
  right: string
}

const pairOptions: PairOption[] = [
  { id: 'airport', name: '机场对：水平平移，重叠约 44%（默认）', left: BASE + 'match_airport_left.png', right: BASE + 'match_airport_right.png' },
  { id: 'airport-v', name: '机场对：垂直平移（竖拍全景）', left: BASE + 'match_airport_v_top.png', right: BASE + 'match_airport_v_bottom.png' },
  { id: 'shapes', name: '几何形状对：纯水平平移', left: BASE + 'match_shapes_left.png', right: BASE + 'match_shapes_right.png' },
]

const pairId = ref('airport')
const matchLeft = ref<ImageData | null>(null)
const matchRight = ref<ImageData | null>(null)
const errorMsg = ref('')

async function loadPair(p: PairOption) {
  errorMsg.value = ''
  resetRansac()
  try {
    const [l, r] = await Promise.all([loadImage(p.left), loadImage(p.right)])
    matchLeft.value = imageToImageData(l, 480)
    matchRight.value = imageToImageData(r, 480)
  } catch (e) {
    errorMsg.value = e instanceof Error ? e.message : '图像对加载失败'
  }
}

function onSelectPair(p: PairOption) {
  pairId.value = p.id
  loadPair(p)
}

function onUploadLeft(url: string) {
  loadImage(url).then((img) => {
    matchLeft.value = imageToImageData(img, 480)
  })
}

function onUploadRight(url: string) {
  loadImage(url).then((img) => {
    matchRight.value = imageToImageData(img, 480)
  })
}

// ---------- 匹配参数与计算（防抖） ----------
const maxPoints = ref(100)
const ratio = ref(0.75)
const iterations = ref(60)
const inlierThreshold = ref(5)
const matchBusy = ref(false)
const matchRes = ref<MatchResult | null>(null)

let matchTimer: number | undefined

function scheduleMatch() {
  window.clearTimeout(matchTimer)
  matchBusy.value = true
  matchTimer = window.setTimeout(() => {
    if (matchLeft.value && matchRight.value) {
      matchRes.value = matchKeypoints(matchLeft.value, matchRight.value, maxPoints.value, ratio.value)
    }
    matchBusy.value = false
  }, 150)
}

watch([matchLeft, matchRight, maxPoints, ratio], scheduleMatch)

// ---------- RANSAC 动画 ----------
const playing = ref(false)
const ransacState = ref<RansacState | null>(null)
const ransacFrame = ref<ImageData | null>(null)
const stitchRes = ref<StitchResult | null>(null)
const blendMode = ref<'avg' | 'weighted'>('weighted')

let ransacTimer: number | undefined

function currentFrame(): ImageData | null {
  const mr = matchRes.value
  if (!mr) return null
  const st = ransacState.value
  if (!st) return mr.visual
  if (!matchLeft.value || !matchRight.value) return mr.visual
  // 动画进行中显示当前模型的内外点 + 采样高亮；结束后显示最优内点集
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
  ransacState.value = createRansacState(iterations.value, inlierThreshold.value)
  ransacFrame.value = currentFrame()
  ransacTimer = window.setInterval(() => {
    const st = ransacState.value
    if (!st || !mr || !matchLeft.value || !matchRight.value) return
    ransacStep(st, mr.matches, mr.leftPts, mr.rightPts)
    ransacFrame.value = currentFrame()
    if (st.done) {
      window.clearInterval(ransacTimer)
      playing.value = false
      stitchRes.value = buildPanorama(
        matchLeft.value,
        matchRight.value,
        mr.matches,
        mr.leftPts,
        mr.rightPts,
        st,
      )
    }
  }, 220)
}

function resetRansac() {
  window.clearInterval(ransacTimer)
  playing.value = false
  ransacState.value = null
  stitchRes.value = null
  ransacFrame.value = matchRes.value?.visual ?? null
}

// 匹配重算后重置 RANSAC 结果
watch(matchRes, () => {
  resetRansac()
  ransacFrame.value = matchRes.value?.visual ?? null
})

watch([iterations, inlierThreshold], resetRansac)

onUnmounted(() => window.clearInterval(ransacTimer))

// ---------- 派生显示 ----------
const hMatrix = computed(() => {
  const H = stitchRes.value?.H
  if (!H) return null
  return H.map((v) => (Math.abs(v) < 1e-6 ? '0' : v.toFixed(3)))
})

const shownPanorama = computed<ImageData | null>(() => {
  if (!stitchRes.value) return null
  return blendMode.value === 'avg' ? stitchRes.value.stitchedAvg : stitchRes.value.stitchedWeighted
})

// ---------- 数据与代码 Tab ----------
const codeSnippets = [
  {
    title: 'RANSAC 核心循环',
    code: `// 迭代：采样 4 点 → 拟合 H → 统计内点 → 保留最优模型
for (iter = 0; iter < maxIter; iter++) {
  const sample = random4(matches)            // 随机采 4 对点
  const H = solveHomography4(sample)         // 最小集拟合
  let count = 0
  for (m of matches) {
    const [px, py] = H * leftPts[m.a]        // 重投影
    if (hypot(px - rightPts[m.b].x, py - rightPts[m.b].y) < th) count++
  }
  if (count > bestCount) { bestCount = count; bestH = H }
}
H = refineByAllInliers(bestH)                // 全体内点最小二乘精修`,
  },
  {
    title: 'DLT 解单应矩阵（4 点最小解）',
    code: `// 每对点 (x,y) → (x',y') 贡献两个方程（h33=1 归一化）
//   h11·x + h12·y + h13 − x'·x·h31 − x'·y·h32 = x'
//   h21·x + h22·y + h23 − y'·x·h31 − y'·y·h32 = y'
for ([ax, ay, bx, by] of pairs) {
  A.push([ax, ay, 1, 0, 0, 0, -bx*ax, -bx*ay]); b.push(bx)
  A.push([0, 0, 0, ax, ay, 1, -by*ax, -by*ay]); b.push(by)
}
h = gaussElim(A, b)   // 8 方程 8 未知数
// 全体内点：构造 2n×9 的 A，解 Ah=0（AᵀA 最小特征值特征向量）`,
  },
  {
    title: '图像变换（反向映射 + 双线性插值）',
    code: `// 画布每像素反向映射回右图坐标，避免正向映射产生空洞
const invH = invert(H)
for (y, x of canvas) {
  const [rx, ry] = invH * (x - offsetX, y - offsetY)  // 变换回右图
  if (rx < 0 || rx >= W-1 || ry < 0 || ry >= H-1) continue
  // 双线性插值：4 邻域按小数部分加权
  out(x, y) = rd[x0,y0]*(1-fx)*(1-fy) + rd[x0+1,y0]*fx*(1-fy)
            + rd[x0,y0+1]*(1-fx)*fy   + rd[x0+1,y0+1]*fx*fy
}`,
  },
  {
    title: '重叠区域加权融合',
    code: `// 重叠区沿主轴线性渐变：近左图侧左图权重高 → 无缝过渡
for (y, x of canvas) {
  if (inLeft(x,y) && inRight(x,y)) {          // 重叠区
    t = (x - x0) / (x1 - x0)                  // 位置比例
    out = (1-t) * left(x,y) + t * right(x,y)  // 加权平均
  } else if (inLeft(x,y))  out = left(x,y)
  else if (inRight(x,y))   out = right(x,y)
}`,
  },
]

// 初始加载默认图像对
loadPair(pairOptions[0])
</script>

<template>
  <AlgorithmPage :meta="meta">
    <!-- ================= 演示 Tab ================= -->
    <template #demo>
      <div class="grid gap-5 xl:grid-cols-[320px_1fr]">
        <!-- 左侧控制面板 -->
        <div class="space-y-5">
          <div class="card p-4">
            <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              预置重叠图像对
            </h3>
            <div class="space-y-1.5">
              <button
                v-for="p in pairOptions"
                :key="p.id"
                type="button"
                class="w-full cursor-pointer rounded-lg border px-2 py-1.5 text-left text-xs font-medium transition-colors"
                :class="
                  pairId === p.id
                    ? 'border-brand-600 bg-brand-50 text-brand-800'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="onSelectPair(p)"
              >
                {{ p.name }}
              </button>
            </div>
          </div>
          <div class="card p-4">
            <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
              本地上传两图（需存在重叠区域）
            </h3>
            <div class="space-y-2">
              <div>
                <p class="mb-1 text-xs font-medium text-stone-500">左图</p>
                <ImageUploader @uploaded="onUploadLeft" />
              </div>
              <div>
                <p class="mb-1 text-xs font-medium text-stone-500">右图</p>
                <ImageUploader @uploaded="onUploadRight" />
              </div>
            </div>
          </div>

          <div class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              匹配与 RANSAC 参数
            </h3>
            <ParamSlider v-model="maxPoints" label="每图关键点数" :min="50" :max="200" :step="10" />
            <ParamSlider v-model="ratio" label="比值测试阈值" :min="0.5" :max="0.95" :step="0.05" />
            <ParamSlider v-model="iterations" label="RANSAC 迭代次数" :min="20" :max="120" :step="10" />
            <ParamSlider v-model="inlierThreshold" label="内点误差阈值（px）" :min="1" :max="10" :step="1" />
            <button
              type="button"
              class="w-full cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors"
              :class="
                playing
                  ? 'border-rose-500 bg-rose-500 text-white'
                  : 'border-brand-600 bg-brand-600 text-white'
              "
              :disabled="!matchRes"
              @click="playing ? resetRansac() : startRansac()"
            >
              {{ playing ? '停止（重置）' : '▶ 播放 RANSAC 迭代动画' }}
            </button>
            <p class="text-[11px] leading-relaxed text-stone-400">
              每 0.22s 执行一次迭代：黄色粗线为当前随机采样的 4 对点，绿线为当前模型的内点、红线为外点；动画结束后自动完成全景拼接。
            </p>
          </div>
        </div>

        <!-- 右侧显示区 -->
        <div class="space-y-5">
          <!-- ① 原始匹配 -->
          <div class="card p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                ① 特征点匹配（比值测试后）
              </h3>
              <span v-if="matchRes" class="text-xs font-medium text-stone-600">
                {{ matchBusy ? '计算中…' : '' }} 匹配对
                <span class="font-mono font-semibold text-brand-700">{{ matchRes.matches.length }}</span>
                （左 {{ matchRes.leftPts.length }} 点 / 右 {{ matchRes.rightPts.length }} 点）
              </span>
            </div>
            <div v-if="!matchLeft || !matchRight" class="flex h-64 items-center justify-center text-sm text-stone-400">
              {{ errorMsg || '加载图像对中…' }}
            </div>
            <ImageCanvas v-else :data="matchRes ? matchRes.visual : null" label="绿线为最近邻 + 比值测试保留的匹配，其中混有误匹配" />
          </div>

          <!-- ② RANSAC 动画 -->
          <div class="card p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                ② RANSAC 剔除误匹配并估计单应矩阵 H
              </h3>
              <div v-if="ransacState" class="flex items-center gap-3 font-mono text-xs text-stone-600">
                <span>迭代 {{ Math.min(ransacState.iter, iterations) }}/{{ iterations }}</span>
                <span>
                  当前内点 <span class="font-semibold text-brand-700">{{ ransacState.curCount }}</span>
                </span>
                <span>
                  最优内点 <span class="font-semibold text-amber-600">{{ ransacState.bestCount }}</span>
                </span>
              </div>
            </div>
            <div v-if="!ransacState" class="flex h-40 items-center justify-center text-xs text-stone-400">
              点击左侧"播放 RANSAC 迭代动画"开始（{{ iterations }} 次迭代约需 {{ (iterations * 0.22).toFixed(0) }} 秒）
            </div>
            <template v-else>
              <ImageCanvas :data="ransacFrame" :label="playing ? '迭代中：黄=采样 4 点，绿=当前内点，红=外点' : '迭代完成：绿=内点（用于拟合 H），红=被剔除的误匹配'" />
            </template>
          </div>

          <!-- ③ 单应变换 -->
          <div class="card p-4">
            <h3 class="mb-3 text-xs font-semibold uppercase tracking-wider text-stone-400">
              ③ 单应变换：右图 warp 到左图坐标系
            </h3>
            <div v-if="!stitchRes" class="flex h-40 items-center justify-center text-xs text-stone-400">
              RANSAC 完成后自动生成
            </div>
            <div v-else class="grid items-start gap-4 lg:grid-cols-[1fr_200px]">
              <ImageCanvas :data="stitchRes.warped.warped" label="右图按 H 变换后的画布（包围盒 = 左图 + 变换后右图）" />
              <div>
                <p class="mb-2 text-xs font-medium text-stone-500">单应矩阵 H（h33=1）</p>
                <div class="grid grid-cols-3 gap-1">
                  <div
                    v-for="(v, i) in hMatrix"
                    :key="i"
                    class="flex h-9 items-center justify-center rounded font-mono text-[11px]"
                    :class="i === 8 ? 'bg-amber-50 text-amber-700' : 'bg-stone-100 text-stone-700'"
                  >
                    {{ v }}
                  </div>
                </div>
                <p class="mt-2 text-[11px] leading-relaxed text-stone-400">
                  {{ stitchRes.inlierCount }} 对内点最小二乘求得。H 描述右图到左图的几何映射；本页预置图像对为平移变换，故 H 近似平移矩阵。
                </p>
              </div>
            </div>
          </div>

          <!-- ④ 融合全景 -->
          <div class="card p-4">
            <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                ④ 融合全景图（最终结果）
              </h3>
              <div v-if="stitchRes" class="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  class="cursor-pointer rounded-lg border px-2 py-1 text-xs font-medium transition-colors"
                  :class="
                    blendMode === 'weighted'
                      ? 'border-brand-600 bg-brand-600 text-white'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                  "
                  @click="blendMode = 'weighted'"
                >
                  加权渐变（无缝）
                </button>
                <button
                  type="button"
                  class="cursor-pointer rounded-lg border px-2 py-1 text-xs font-medium transition-colors"
                  :class="
                    blendMode === 'avg'
                      ? 'border-brand-600 bg-brand-600 text-white'
                      : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                  "
                  @click="blendMode = 'avg'"
                >
                  简单平均
                </button>
              </div>
            </div>
            <div v-if="!stitchRes" class="flex h-40 items-center justify-center text-xs text-stone-400">
              RANSAC 完成后自动生成
            </div>
            <template v-else>
              <ImageCanvas
                :data="shownPanorama"
                :label="blendMode === 'weighted' ? '加权渐变融合：重叠区左图权重线性递减、右图递增，接缝不可见' : '简单平均融合：重叠区两图各占 0.5，亮度差异处可见接缝'"
              />
              <p class="mt-2 text-xs leading-relaxed text-stone-400">
                黑色区域为画布中两图都未覆盖的角落（H 为透视变换时的正常现象）。切换两种融合模式对比重叠区域的接缝差异。
              </p>
            </template>
          </div>
        </div>
      </div>
    </template>

    <!-- ================= 过程 Tab ================= -->
    <template #process>
      <div class="space-y-5">
        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 1：全景拼接总流程</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            图像拼接（课件 ch2 综合实例）是把多张有重叠的照片对齐合成为一张大视野全景图，四步流水线：
          </p>
          <div class="mb-3 grid gap-3 md:grid-cols-4">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">① 特征匹配</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">Harris 角点 + patch 描述子 + 最近邻比值测试，得到候选点对（含误匹配）</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">② RANSAC</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">随机采样最小集拟合单应矩阵 H，以内点数量评判模型，剔除误匹配</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">③ 变换对齐</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">右图按 H 变换（warp）到左图坐标系，反向映射 + 双线性插值</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">④ 融合</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">重叠区域加权平均消除接缝与曝光差异，输出全景图</p>
            </div>
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            演示页与这四个步骤一一对应：原始匹配连线（含误匹配）→ RANSAC 迭代动画（内外点分色）→ warp 后的右图与 H 矩阵 → 平均/加权两种融合对比。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 2：RANSAC 随机采样一致性</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            误匹配（外点）会严重破坏最小二乘拟合。RANSAC 的思想是"反复随机尝试，让内点投票"：
          </p>
          <div class="mb-3 space-y-2 font-mono text-xs text-stone-600">
            <div class="rounded-lg bg-stone-50 px-4 py-2">1. 随机采样 4 对匹配点（求解 H 的最小集）</div>
            <div class="rounded-lg bg-stone-50 px-4 py-2">2. 用这 4 对点拟合单应矩阵 H（DLT）</div>
            <div class="rounded-lg bg-stone-50 px-4 py-2">3. 统计所有匹配中重投影误差 &lt; 阈值的点数（内点数）</div>
            <div class="rounded-lg bg-stone-50 px-4 py-2">4. 重复 N 次，内点数最多的 H 胜出；最后用全体内点最小二乘精修 H</div>
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            若内点率为 p，4 点全为内点的概率为 p⁴，N 次迭代至少成功一次的概率为 1−(1−p⁴)ᴺ。p=0.5 时 N=60 成功率 &gt;99.9%。本页动画中可直观看到：含误匹配的模型内点数骤降，而好模型的绿线集合稳定且数量多。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 3：单应矩阵 H 与 DLT 求解</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            两图之间的透视映射可用 3×3 单应矩阵描述（8 个自由度，h33 归一化为 1）：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            [x']&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[h11 h12 h13] [x]<br />
            [y'] = λ·[h21 h22 h23]·[y]<br />
            [1 ]&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[h31 h32 h33] [1]
          </div>
          <p class="mb-3 text-xs leading-relaxed text-stone-500">
            每对点提供 2 个线性方程，4 对点即可得 8 个方程解出 H（DLT 最小解，RANSAC 每轮采样所用）；全体内点（n&gt;4）构成超定方程组，改写为齐次形式 Ah=0，其最小二乘解是 AᵀA 最小特征值对应的特征向量（SVD 等价做法）。本页用 Jacobi 特征分解实现。
          </p>
          <p class="text-xs leading-relaxed text-stone-500">
            当两图由绕光心旋转拍摄得到时，H 退化为纯旋转矩阵（3 自由度），拼接几何意义更严格；手持平移拍摄时 H 为一般透视变换，本页演示即此情形。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 4：图像变换（warp）</h2>
          <div class="mb-3 grid gap-3 md:grid-cols-2">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">正向映射的问题</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">逐像素把源图坐标映射到目标：目标图上产生空洞（未被映射到的像素）与重叠，需要额外的插值填补</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">反向映射（本页采用）</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">遍历目标画布每像素，用 H⁻¹ 映射回源图坐标，双线性插值采样——目标图无空洞，是标准做法</p>
            </div>
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            画布范围由"左图 + 右图四角经 H 变换后的包围盒"决定，可能包含负坐标，故记录偏移量 (offsetX, offsetY) 平移。演示页③展示的就是 warp 后的画布：黑色区域为两图均未覆盖的角落。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 5：重叠区域融合</h2>
          <div class="mb-3 grid gap-3 md:grid-cols-2">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">简单平均</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">out = 0.5·left + 0.5·right。两图曝光/亮度不同时，重叠区边界处亮度突变形成明显接缝</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">加权渐变（本页默认）</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">重叠区内权重沿主轴线性过渡：靠近左图处左图权重接近 1，靠近右图处右图权重接近 1，亮度平滑过渡、接缝不可见</p>
            </div>
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            更高级的融合还包括多频段融合（拉普拉斯金字塔逐层融合，消除重影）、图割最优接缝（避开运动物体错位处）等。演示页④可切换两种模式直观对比接缝。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 6：应用场景</h2>
          <p class="text-sm leading-relaxed text-stone-600">
            图像拼接是手机全景拍照、航拍地图拼接、医学图像配准、文档扫描（拍书去畸变）的核心技术。多图拼接时通常选定一张参考图，其余图像依次估计到参考图的单应变换，再统一映射到同一画布；全局优化（束调整）可消除误差累积。当场景存在视差（不同深度物体）时单应模型会失效，需使用更一般的方法。
          </p>
        </div>
      </div>
    </template>

    <!-- ================= 数据与代码 Tab ================= -->
    <template #code>
      <div class="space-y-4">
        <div v-for="s in codeSnippets" :key="s.title" class="card p-5">
          <h2 class="mb-2 text-base font-semibold text-ink">{{ s.title }}</h2>
          <pre class="overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-xs leading-relaxed text-brand-100">{{ s.code }}</pre>
        </div>
      </div>
    </template>
  </AlgorithmPage>
</template>
