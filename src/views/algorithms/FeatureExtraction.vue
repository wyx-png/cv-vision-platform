<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import AlgorithmPage from '@/components/AlgorithmPage.vue'
import DataSetPicker, { type DataSetItem } from '@/components/DataSetPicker.vue'
import ImageUploader from '@/components/ImageUploader.vue'
import ImageCanvas from '@/components/ImageCanvas.vue'
import ParamSlider from '@/components/ParamSlider.vue'
import { getAlgorithm } from '@/config/algorithms'
import {
  loadImage,
  imageToImageData,
  toGrayscale,
  gradientSobel,
  lbpImage,
  lbpHistogram,
  lbpAt,
  hogVisualize,
  harrisCorners,
  markCorners,
  matchKeypoints,
  putImageDataToCanvas,
  type LbpDetail,
  type HarrisResult,
  type MatchResult,
} from '@/lib/image'

const meta = getAlgorithm('feature-extraction')!

const BASE = import.meta.env.BASE_URL + 'datasets/'

// ---------- 子算法切换 ----------
type SubTab = 'lbp' | 'hog' | 'harris' | 'match'

const subTabs: { id: SubTab; name: string; note: string }[] = [
  { id: 'lbp', name: 'LBP', note: '局部二值模式纹理描述' },
  { id: 'hog', name: 'HOG', note: '梯度方向直方图' },
  { id: 'harris', name: 'Harris', note: '角点检测' },
  { id: 'match', name: '特征点匹配', note: '关键点+描述子+比值测试' },
]

const subTab = ref<SubTab>('lbp')

// ---------- 主数据集（LBP/HOG/Harris 共用） ----------
const datasetItems: DataSetItem[] = [
  { id: 'airport', name: '候机大厅（实拍）', url: BASE + 'scene_airport.png', note: '纹理丰富，LBP/HOG 效果好', builtin: true },
  { id: 'shapes', name: '几何形状（合成）', url: BASE + 'gen_shapes.png', note: '角点清晰，Harris 教科书效果', builtin: true },
  { id: 'face', name: '人像（课件人脸库）', url: BASE + 'face_abbas.png', note: 'LBP 人脸识别经典场景', builtin: true },
]

const selected = ref('airport')
const loading = ref(false)
const errorMsg = ref('')
const srcData = ref<ImageData | null>(null)

async function loadFromUrl(url: string) {
  loading.value = true
  errorMsg.value = ''
  try {
    const img = await loadImage(url)
    const d = imageToImageData(img, 480)
    srcData.value = d
    if (d) lbpAnchor.value = { x: Math.floor(d.width / 2), y: Math.floor(d.height / 2) }
  } catch (e) {
    errorMsg.value = e instanceof Error ? e.message : '图片加载失败'
  } finally {
    loading.value = false
  }
}

function onSelect(item: DataSetItem) {
  if (item.url) loadFromUrl(item.url)
}

function onUpload(url: string) {
  loadFromUrl(url)
}

// ---------- LBP ----------
const lbpMode = ref<'raw' | 'uniform'>('raw')

const lbpModeOptions: { id: 'raw' | 'uniform'; label: string }[] = [
  { id: 'raw', label: '原始 256 模式' },
  { id: 'uniform', label: '均匀 59 模式' },
]

const lbpData = computed<ImageData | null>(() => (srcData.value ? lbpImage(srcData.value) : null))

const lbpHist = computed<number[]>(() =>
  lbpData.value ? lbpHistogram(lbpData.value, lbpMode.value === 'uniform') : [],
)

const lbpHistMax = computed(() => Math.max(1, ...lbpHist.value))

const lbpAnchor = ref<{ x: number; y: number } | null>(null)
const lbpCanvas = ref<HTMLCanvasElement | null>(null)
const grayData = computed<ImageData | null>(() => (srcData.value ? toGrayscale(srcData.value) : null))

watch([grayData, lbpCanvas], async () => {
  await nextTick()
  if (grayData.value && lbpCanvas.value) putImageDataToCanvas(lbpCanvas.value, grayData.value)
})

function onLbpCanvasClick(e: MouseEvent) {
  const canvas = lbpCanvas.value
  const d = srcData.value
  if (!canvas || !d) return
  const rect = canvas.getBoundingClientRect()
  const x = Math.floor(((e.clientX - rect.left) / rect.width) * d.width)
  const y = Math.floor(((e.clientY - rect.top) / rect.height) * d.height)
  lbpAnchor.value = {
    x: Math.min(Math.max(x, 1), d.width - 2),
    y: Math.min(Math.max(y, 1), d.height - 2),
  }
}

const lbpDetail = computed<LbpDetail | null>(() => {
  const d = srcData.value
  const a = lbpAnchor.value
  if (!d || !a) return null
  return lbpAt(d, a.x, a.y)
})

/** bits 数组（左上起顺时针 8 位）映射到 3×3 网格位置 */
const bitGrid = computed<number[]>(() => {
  const det = lbpDetail.value
  if (!det) return []
  const b = det.bits
  return [b[0], b[1], b[2], b[7], -1, b[3], b[6], b[5], b[4]]
})

// ---------- HOG ----------
const cellSize = ref(8)
const cellOptions = [4, 8, 16]

const hogImg = computed<ImageData | null>(() =>
  srcData.value ? hogVisualize(srcData.value, cellSize.value, 9) : null,
)

const gradMagImg = computed<ImageData | null>(() => {
  if (!srcData.value) return null
  return gradientSobel(srcData.value).mag
})

// ---------- Harris ----------
const harrisK = ref(0.04)
const harrisThreshold = ref(30)
const winSize = ref<3 | 5>(3)
const winOptions: (3 | 5)[] = [3, 5]

const harrisRes = computed<HarrisResult | null>(() =>
  srcData.value ? harrisCorners(srcData.value, harrisK.value, harrisThreshold.value, winSize.value) : null,
)

const cornerImg = computed<ImageData | null>(() => {
  if (!srcData.value || !harrisRes.value) return null
  return markCorners(srcData.value, harrisRes.value.corners)
})

const cornerCount = computed(() => harrisRes.value?.corners.length ?? 0)

// ---------- 特征点匹配 ----------
interface PairOption {
  id: string
  name: string
  left: string
  right: string
}

const pairOptions: PairOption[] = [
  { id: 'airport', name: '机场实拍对（平移 + 0.95 缩放）', left: BASE + 'match_airport_left.png', right: BASE + 'match_airport_right.png' },
  { id: 'shapes', name: '几何形状对（纯平移）', left: BASE + 'match_shapes_left.png', right: BASE + 'match_shapes_right.png' },
]

const pairId = ref('airport')
const matchLeft = ref<ImageData | null>(null)
const matchRight = ref<ImageData | null>(null)
const matchMax = ref(100)
const matchRatio = ref(0.75)
const matchBusy = ref(false)
const matchRes = ref<MatchResult | null>(null)

async function loadPair(p: PairOption) {
  matchBusy.value = true
  try {
    const [l, r] = await Promise.all([loadImage(p.left), loadImage(p.right)])
    matchLeft.value = imageToImageData(l, 480)
    matchRight.value = imageToImageData(r, 480)
  } catch (e) {
    errorMsg.value = e instanceof Error ? e.message : '图像对加载失败'
  } finally {
    matchBusy.value = false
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

// 匹配计算（防抖：Harris + patch 描述子 + 暴力匹配较耗时）
let matchTimer: number | undefined

function scheduleMatch() {
  window.clearTimeout(matchTimer)
  matchBusy.value = true
  matchTimer = window.setTimeout(() => {
    if (matchLeft.value && matchRight.value) {
      matchRes.value = matchKeypoints(matchLeft.value, matchRight.value, matchMax.value, matchRatio.value)
    }
    matchBusy.value = false
  }, 150)
}

watch([matchLeft, matchRight, matchMax, matchRatio], scheduleMatch)

// ---------- 数据与代码 Tab ----------
const codeSnippets = [
  {
    title: 'LBP 编码核心',
    code: `// 3×3 邻域与中心比较，左上角起顺时针排成 8 位码
for (let b = 0; b < 8; b++) {
  const v = gray(x + dx[b], y + dy[b])      // 8 邻域
  if (v >= center) code |= 1 << b           // ≥ 中心记 1
}
// 均匀模式：循环二进制 0→1 跳变次数 ≤ 2（共 58 种）
// 其余模式归入第 59 个桶 → 直方图 58+1 维`,
  },
  {
    title: 'HOG：cell 方向直方图',
    code: `// ① Sobel 求梯度幅值与方向（方向取无符号 0-180°）
// ② 每个 cell（8×8）内按方向投票（9 bins，幅值加权）
const bin = Math.floor(deg / (180 / bins))
hist[cy * cols + cx][bin] += mag
// ③ block 归一化：2×2 cells 组成 block，L2 归一化
//    消除光照/对比度影响
// ④ 全部 block 特征拼接 → HOG 描述子（行人检测 SVM 输入）`,
  },
  {
    title: 'Harris 角点响应',
    code: `// 二阶矩矩阵 M = Σ_w [ Ix²   IxIy ]
//                      [ IxIy  Iy²  ]   (窗口 w 内求和)
const det   = sxx * syy - sxy * sxy
const trace = sxx + syy
const R = det - k * trace * trace   // k 经验值 0.04~0.06
// R > 0 且为局部极大 → 角点；R < 0 → 边缘；|R| 小 → 平坦`,
  },
  {
    title: '特征点匹配（简化版 SIFT 思想）',
    code: `// ① 关键点：Harris 角点取 top N（间距抑制）
// ② 描述子：16×16 patch 减均值除标准差（照明不变）
for (p of keypoints) {
  vec = patch16x16(p) - mean
  vec /= std(vec)
}
// ③ 最近邻 + Lowe 比值测试
for (a of leftPts) {
  d1 = minDist(a, rightDescs)   // 最近邻
  d2 = minDist(a, rightDescs \\ {best})  // 次近邻
  if (d1 / d2 < 0.75) matches.push({a, best})
}`,
  },
]

// 初始加载默认数据集与图像对
loadFromUrl(datasetItems[0].url!)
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
              算法选择
            </h3>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                v-for="t in subTabs"
                :key="t.id"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  subTab === t.id
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                :title="t.note"
                @click="subTab = t.id"
              >
                {{ t.name }}
              </button>
            </div>
          </div>

          <!-- 主数据集（匹配子算法用图像对面板） -->
          <template v-if="subTab !== 'match'">
            <div class="card p-4">
              <DataSetPicker
                :items="datasetItems"
                :model-value="selected"
                @update:model-value="selected = $event"
                @select="onSelect"
              />
            </div>
            <div class="card p-4">
              <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
                本地上传
              </h3>
              <ImageUploader @uploaded="onUpload" />
            </div>
          </template>
          <template v-else>
            <div class="card p-4">
              <h3 class="mb-2 text-xs font-semibold uppercase tracking-wider text-stone-400">
                预置图像对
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
                替换左图 / 右图（本地上传）
              </h3>
              <div class="space-y-2">
                <div>
                  <p class="mb-1 text-xs font-medium text-stone-500">上传左图</p>
                  <ImageUploader @uploaded="onUploadLeft" />
                </div>
                <div>
                  <p class="mb-1 text-xs font-medium text-stone-500">上传右图</p>
                  <ImageUploader @uploaded="onUploadRight" />
                </div>
              </div>
              <p class="mt-2 text-[11px] leading-relaxed text-stone-400">
                两图需有重叠区域；本演示描述子不含旋转归一化，上传图尽量为平移/缩放变换。
              </p>
            </div>
          </template>

          <!-- 参数面板（按子算法切换） -->
          <div v-if="subTab === 'lbp'" class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              LBP 参数
            </h3>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                v-for="m in lbpModeOptions"
                :key="m.id"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  lbpMode === m.id
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="lbpMode = m.id"
              >
                {{ m.label }}
              </button>
            </div>
            <p class="text-[11px] leading-relaxed text-stone-400">
              点击左侧原图任意像素，查看该点 3×3 邻域的完整编码过程。
            </p>
          </div>

          <div v-else-if="subTab === 'hog'" class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              HOG 参数
            </h3>
            <p class="text-xs text-stone-500">cell 大小（像素）</p>
            <div class="grid grid-cols-3 gap-1.5">
              <button
                v-for="c in cellOptions"
                :key="c"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  cellSize === c
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="cellSize = c"
              >
                {{ c }}×{{ c }}
              </button>
            </div>
            <p class="text-[11px] leading-relaxed text-stone-400">
              9 个方向 bins（0-180° 无符号梯度）。cell 越小，方向场越细腻但抗噪越差。
            </p>
          </div>

          <div v-else-if="subTab === 'harris'" class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              Harris 参数
            </h3>
            <ParamSlider v-model="harrisK" label="k（经验值 0.04~0.06）" :min="0.01" :max="0.1" :step="0.01" />
            <ParamSlider v-model="harrisThreshold" label="响应阈值 R" :min="0" :max="255" :step="1" />
            <p class="text-xs text-stone-500">求和窗口</p>
            <div class="grid grid-cols-2 gap-1.5">
              <button
                v-for="s in winOptions"
                :key="s"
                type="button"
                class="cursor-pointer rounded-lg border px-1 py-1.5 text-xs font-medium transition-colors"
                :class="
                  winSize === s
                    ? 'border-brand-600 bg-brand-600 text-white'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-brand-300'
                "
                @click="winSize = s"
              >
                {{ s }}×{{ s }}
              </button>
            </div>
            <p class="text-[11px] leading-relaxed text-stone-400">
              当前检测到 <span class="font-mono font-semibold text-brand-700">{{ cornerCount }}</span> 个角点。阈值越高角点越少越可靠。
            </p>
          </div>

          <div v-else class="card space-y-3 p-4">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
              匹配参数
            </h3>
            <ParamSlider v-model="matchMax" label="每图关键点数" :min="50" :max="200" :step="10" />
            <ParamSlider v-model="matchRatio" label="比值测试阈值" :min="0.5" :max="0.95" :step="0.05" />
            <p class="text-[11px] leading-relaxed text-stone-400">
              d1/d2 &lt; 阈值才保留（Lowe 建议 0.8）。阈值越小匹配越可靠但数量越少。
            </p>
          </div>
        </div>

        <!-- 右侧显示区 -->
        <div class="space-y-5">
          <!-- LBP 显示 -->
          <template v-if="subTab === 'lbp'">
            <div class="card p-4">
              <div class="grid gap-4 lg:grid-cols-2">
                <div>
                  <div class="relative overflow-hidden rounded-lg bg-stone-100 ring-1 ring-stone-200">
                    <canvas
                      v-if="grayData"
                      ref="lbpCanvas"
                      class="block max-h-[420px] w-full cursor-crosshair object-contain"
                      @click="onLbpCanvasClick"
                    />
                    <div v-else class="flex h-40 items-center justify-center text-xs text-stone-400">
                      {{ loading ? '加载中…' : errorMsg || '暂无数据' }}
                    </div>
                  </div>
                  <p class="mt-1.5 text-center text-xs text-stone-500">
                    原灰度图（点击选取编码窗口，红色中心为当前像素）
                  </p>
                </div>
                <ImageCanvas :data="lbpData" label="LBP 编码图（码值 0-255 直接作灰度显示）" />
              </div>
            </div>

            <div class="card p-4">
              <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                  编码明细（位置 {{ lbpAnchor ? lbpAnchor.x + ', ' + lbpAnchor.y : '—' }}）
                </h3>
                <div v-if="lbpDetail" class="flex items-center gap-3">
                  <p class="font-mono text-sm text-stone-600">
                    二进制 <span class="font-semibold text-brand-700">{{ lbpDetail.binStr }}</span>
                    = 十进制 <span class="font-semibold text-brand-700">{{ lbpDetail.value }}</span>
                  </p>
                  <span
                    class="rounded-full px-2 py-0.5 text-[11px] font-medium"
                    :class="lbpDetail.uniform ? 'bg-brand-50 text-brand-700' : 'bg-stone-100 text-stone-500'"
                  >
                    {{ lbpDetail.uniform ? '均匀模式' : '非均匀模式' }}
                  </span>
                </div>
              </div>
              <div v-if="lbpDetail" class="flex flex-wrap items-center gap-6">
                <div class="grid grid-cols-3 gap-1">
                  <div
                    v-for="(v, i) in lbpDetail.win"
                    :key="'w' + i"
                    class="flex h-10 w-10 items-center justify-center rounded font-mono text-xs"
                    :class="
                      i === 4
                        ? 'bg-rose-100 font-bold text-rose-700 ring-2 ring-rose-400'
                        : 'bg-stone-100 text-stone-700'
                    "
                  >
                    {{ v }}
                  </div>
                  <p class="col-span-full mt-1 text-center text-[11px] text-stone-400">
                    3×3 邻域灰度值（红=中心像素）
                  </p>
                </div>
                <p class="self-center font-mono text-lg text-stone-400">→</p>
                <div class="grid grid-cols-3 gap-1">
                  <div
                    v-for="(v, i) in bitGrid"
                    :key="'b' + i"
                    class="flex h-10 w-10 items-center justify-center rounded font-mono text-xs"
                    :class="
                      i === 4
                        ? 'bg-rose-100 font-bold text-rose-400 ring-2 ring-rose-400'
                        : v === 1
                          ? 'bg-brand-50 font-bold text-brand-700'
                          : 'bg-stone-100 text-stone-400'
                    "
                  >
                    {{ i === 4 ? '×' : v }}
                  </div>
                  <p class="col-span-full mt-1 text-center text-[11px] text-stone-400">
                    与中心比较：≥ 中心 → 1（左上起顺时针读数）
                  </p>
                </div>
                <div class="rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
                  {{ lbpDetail.binStr }}<sub>₂</sub> = {{ lbpDetail.value }}<sub>₁₀</sub>
                </div>
              </div>
            </div>

            <div class="card p-4">
              <h3 class="mb-3 text-xs font-semibold uppercase tracking-wider text-stone-400">
                LBP 直方图（{{ lbpMode === 'raw' ? '256 种模式' : '59 种模式：58 均匀 + 1 非均匀' }}）
              </h3>
              <svg
                :viewBox="`0 0 ${lbpHist.length * 3 + 20} 150`"
                class="w-full rounded border border-stone-100 bg-white"
                role="img"
                aria-label="LBP 直方图"
              >
                <rect
                  v-for="(v, i) in lbpHist"
                  :key="i"
                  :x="10 + i * 3"
                  :y="140 - (v / lbpHistMax) * 130"
                  width="2.4"
                  :height="Math.max(0.5, (v / lbpHistMax) * 130)"
                  :fill="lbpMode === 'uniform' && i === 58 ? '#a8a29e' : '#256858'"
                />
                <line x1="10" y1="140" x2="10" y2="6" stroke="#a8a29e" stroke-width="1" />
                <line x1="10" y1="140" :x2="lbpHist.length * 3 + 8" y2="140" stroke="#a8a29e" stroke-width="1" />
                <text x="4" y="145" font-size="8" fill="#a8a29e">0</text>
                <text :x="lbpHist.length * 3 - 14" y="145" font-size="8" fill="#a8a29e">
                  {{ lbpMode === 'raw' ? '255' : '58' }}
                </text>
              </svg>
              <p class="mt-2 text-xs leading-relaxed text-stone-400">
                原始模式直方图 256 维；均匀模式把 58 种跳变 ≤2 次的模式单独编号（0-57），其余全部归入灰色桶 58。均匀模式对光照变化鲁棒，常用于纹理分类与人脸识别。
              </p>
            </div>
          </template>

          <!-- HOG 显示 -->
          <template v-else-if="subTab === 'hog'">
            <div class="card p-4">
              <div class="grid gap-4 lg:grid-cols-2">
                <ImageCanvas :data="gradMagImg" label="① 梯度幅值 |∇I|（Sobel）" />
                <ImageCanvas :data="hogImg" :label="`② HOG 可视化（cell=${cellSize}px，9 方向，线长∝幅值）`" />
              </div>
              <p class="mt-3 text-xs leading-relaxed text-stone-400">
                红线表示每个 cell 内梯度方向分布：线段方向即该 bin 的方向（0-180°），长度正比于加权幅值之和。HOG 完整流程还需 block 归一化与特征拼接（见过程 Tab）。
              </p>
            </div>
          </template>

          <!-- Harris 显示 -->
          <template v-else-if="subTab === 'harris'">
            <div class="card p-4">
              <div class="grid gap-4 lg:grid-cols-2">
                <ImageCanvas :data="harrisRes ? harrisRes.response : null" label="角点响应 R（正响应归一化显示，越亮越像角点）" />
                <ImageCanvas :data="cornerImg" :label="'角点标记（红点 = ' + cornerCount + ' 个角点）'" />
              </div>
              <p class="mt-3 text-xs leading-relaxed text-stone-400">
                R = detM − k·traceM²：正响应且为局部极大值处为角点。调整 k 与阈值观察角点数量变化；形状图（合成）中矩形顶点、星形尖角是典型角点。
              </p>
            </div>
          </template>

          <!-- 匹配显示 -->
          <template v-else>
            <div class="card p-4">
              <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 class="text-xs font-semibold uppercase tracking-wider text-stone-400">
                  特征点匹配结果
                </h3>
                <div class="flex items-center gap-3">
                  <span class="text-xs" :class="matchBusy ? 'text-brand-600' : 'text-stone-400'">
                    {{ matchBusy ? '匹配计算中…' : '实时更新' }}
                  </span>
                  <span v-if="matchRes" class="text-xs font-medium text-stone-600">
                    匹配对：<span class="font-mono font-semibold text-brand-700">{{ matchRes.matches.length }}</span>
                    （左图 {{ matchRes.leftPts.length }} 点 / 右图 {{ matchRes.rightPts.length }} 点）
                  </span>
                </div>
              </div>
              <div v-if="!matchLeft || !matchRight" class="flex h-64 items-center justify-center text-sm text-stone-400">
                {{ errorMsg || '加载图像对中…' }}
              </div>
              <ImageCanvas v-else :data="matchRes ? matchRes.visual : null" label="左图 — 右图并排，绿线为通过比值测试的匹配点对" />
              <p class="mt-2 text-xs leading-relaxed text-stone-400">
                流程：Harris 角点选关键点 → 16×16 归一化 patch 描述子 → 最近邻 + 比值测试（d1/d2 &lt; {{ matchRatio }}）。绝大多数连线应平行且指向同一偏移（正确匹配）；斜乱交叉的线是误匹配，调低比值阈值可减少。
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
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 1：局部特征与全局特征</h2>
          <div class="mb-3 grid gap-3 md:grid-cols-2">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">全局特征（直方图类）</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                LBP 模式直方图、颜色直方图等：统计整幅图像的分布，维度低、对位置不敏感，适合纹理/场景分类，但无法描述局部结构与几何关系
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">局部特征（关键点类）</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                Harris 角点、SIFT/ORB 特征点：先定位关键点，再描述其邻域，可精确匹配两幅图的几何对应关系，是图像拼接、三维重建的基础
              </p>
            </div>
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            传统计算机视觉的"手工特征"时代，特征提取是几乎所有任务的第一步；深度学习兴起后，卷积网络自动学习特征，但手工特征仍在嵌入式、小样本等场景广泛使用（课件 ch2 特征提取与 ch3 图像分类）。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 2：LBP 局部二值模式</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            3×3 邻域每个像素与中心比较：≥ 中心记 1，否则记 0，左上角起顺时针排成 8 位二进制码：
          </p>
          <div class="mb-3 flex flex-wrap items-center gap-5">
            <div class="grid grid-cols-3 gap-1">
              <div v-for="(v, i) in [120, 130, 140, 110, 125, 145, 100, 105, 150]" :key="i" class="flex h-9 w-9 items-center justify-center rounded font-mono text-xs" :class="i === 4 ? 'bg-rose-100 font-bold text-rose-700 ring-2 ring-rose-400' : 'bg-stone-100 text-stone-700'">
                {{ v }}
              </div>
            </div>
            <p class="font-mono text-lg text-stone-400">→</p>
            <div class="grid grid-cols-3 gap-1">
              <div v-for="(v, i) in [0, 1, 1, 0, -1, 1, 0, 0, 1]" :key="i" class="flex h-9 w-9 items-center justify-center rounded font-mono text-xs" :class="i === 4 ? 'bg-rose-100 font-bold text-rose-400 ring-2 ring-rose-400' : v === 1 ? 'bg-brand-50 font-bold text-brand-700' : 'bg-stone-100 text-stone-400'">
                {{ i === 4 ? '×' : v }}
              </div>
            </div>
            <p class="font-mono text-lg text-stone-400">→</p>
            <div class="rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
              0 1 1 0 1 1 0 0<sub>₂</sub> = 108
            </div>
          </div>
          <div class="mb-3 grid gap-3 md:grid-cols-2">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">均匀模式（Uniform Pattern）</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                循环二进制串中 0→1 跳变次数 ≤ 2 的模式称为均匀模式：全 0 / 全 1 共 2 种 + 连续 1 段共 56 种 = 58 种，其余归入第 59 桶。均匀模式对应边缘、角点、斑点等基本纹理结构，占自然图像模式的绝大多数
              </p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">旋转不变性与应用</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">
                循环移位取最小值可获得旋转不变 LBP。LBP 直方图是人脸识别（分块直方图 + 卡方距离，课件 ch6.5）与纹理分类的经典特征，与 HOG 组合常用于行人检测
              </p>
            </div>
          </div>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 3：HOG 梯度方向直方图</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            HOG 描述物体的轮廓形状：梯度 → cell 直方图 → block 归一化 → 特征拼接（课件 ch2 特征提取）。
          </p>
          <div class="mb-3 grid gap-3 md:grid-cols-3">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">① 梯度</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">Sobel（或 [-1,0,1] 差分）求幅值与方向，方向取无符号 0-180°（轮廓方向不分正反）</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">② cell 直方图</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">8×8 像素为一个 cell，9 个方向 bins 投票（幅值加权），得到局部方向分布</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">③ block 归一化</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">2×2 cells 组成 block，L2 归一化消除光照与对比度影响；相邻 block 重叠 50%</p>
            </div>
          </div>
          <div class="mb-3 overflow-hidden rounded-lg ring-1 ring-stone-200">
            <img :src="BASE + 'pdf_2.p_30_213.png'" alt="课件 HOG 示意图" class="w-full object-contain" loading="lazy" />
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            上图为课件中的 HOG 可视化：每个小格内的放射线即方向直方图。HOG 描述子 + SVM 是经典行人检测方案（Dalal &amp; Triggs, 2005），演示页的红色方向线图正是这一可视化的实现。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 4：Harris 角点检测</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            角点是两个方向上都剧烈变化的位置。对窗口内梯度做自相关分析，构造二阶矩矩阵 M：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            M = Σ_w [ Ix²&nbsp;&nbsp;&nbsp;IxIy ]<br />
            &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;[ IxIy&nbsp;&nbsp;Iy²&nbsp; ]<br />
            R = det(M) − k · trace(M)² &nbsp;&nbsp;&nbsp;（k 经验值 0.04~0.06）
          </div>
          <div class="mb-3 grid gap-3 md:grid-cols-3">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">R 为大正数 → 角点</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">两个方向都有强变化：两个特征值都大，det 大 trace 小</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">R 为负数 → 边缘</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">只沿一个方向变化：一个特征值大一个接近 0，det ≈ 0</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">|R| 很小 → 平坦</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">两个方向都无变化：两个特征值都接近 0</p>
            </div>
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            Harris 角点具有旋转不变性但不具备尺度不变性（角点在缩放后可能消失），且定位精度为像素级。演示页的响应图即 R 的可视化：亮斑为候选角点，红点标记为阈值 + 局部极大值 + 间距抑制后的最终角点。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 5：SIFT 四步与 ORB</h2>
          <div class="mb-3 grid gap-3 md:grid-cols-2">
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">① DoG 极值检测</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">高斯金字塔相邻层相减（DoG），在尺度空间 3×3×3 邻域内找极值——同时获得位置与尺度，实现尺度不变</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">② 方向分配</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">关键点邻域梯度方向直方图（36 bins），主方向峰值 → 旋转不变性；次峰 &gt;80% 则分裂多个关键点</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">③ 描述子</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">按主方向旋转坐标系，4×4 子块 × 8 方向 = 128 维向量，归一化后对光照鲁棒</p>
            </div>
            <div class="rounded-lg bg-stone-50 px-4 py-3">
              <p class="font-mono text-sm text-brand-700">④ 匹配</p>
              <p class="mt-1 text-xs leading-relaxed text-stone-500">最近邻 + 比值测试过滤误匹配；再配合 RANSAC 估计几何变换（见图像拼接模块）</p>
            </div>
          </div>
          <p class="mb-3 text-xs leading-relaxed text-stone-500">
            演示页实现的是简化管线：Harris 关键点（无尺度/旋转不变）+ 16×16 归一化 patch 描述子（照明不变）+ 比值测试匹配，用于直观理解"关键点 → 描述 → 匹配"三要素。工程中更常用 ORB：FAST 角点 + 灰度质心方向 + BRIEF 二值描述子 + 汉明距离匹配，速度比 SIFT 快两个数量级，且无专利限制。
          </p>
        </div>

        <div class="card p-5">
          <h2 class="mb-3 text-base font-semibold text-ink">步骤 6：匹配策略——比值测试</h2>
          <p class="mb-3 text-sm leading-relaxed text-stone-600">
            直接取最近邻会引入大量误匹配：重复纹理区域中"第二相似"的点可能同样是正确候选。Lowe 的比值测试比较最近邻与次近邻距离：
          </p>
          <div class="mb-3 overflow-x-auto rounded-lg bg-stone-900 px-4 py-3 font-mono text-sm text-brand-100">
            保留匹配 ⇔ d1 / d2 &lt; τ （τ 常用 0.8）
          </div>
          <p class="text-xs leading-relaxed text-stone-500">
            若 d1/d2 接近 1，说明最近邻并不显著优于次近邻（特征不具区分性）→ 丢弃。τ 越小匹配越少越可靠，演示页可拖动该阈值观察绿线数量与质量的变化。批量匹配还可用交叉验证（互为最近邻）进一步提纯。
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
