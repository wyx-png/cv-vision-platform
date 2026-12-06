/**
 * 3D 高斯泼溅（3DGS）模块核心工具：
 * ① COLMAP sparse 重建的 points3D.bin 二进制解析
 * ② 稀疏点云的透视投影 + 深度排序光栅化（canvas 2D 软件渲染）
 */

// ==================== COLMAP points3D.bin 解析 ====================

/** 解析后的稀疏点云（坐标已居中并归一化到单位球） */
export interface GsPointCloud {
  /** 解析出的总点数（COLMAP 原始输出） */
  count: number
  /** 归一化后的 XYZ（长度 count*3） */
  xyz: Float32Array
  /** 颜色 RGB（长度 count*3，uint8） */
  rgb: Uint8Array
  /** 归一化前包围盒 */
  bboxMin: [number, number, number]
  bboxMax: [number, number, number]
  /** 平均 track 长度（每个 3D 点由几张图的 2D 观测三角化而来） */
  trackAvg: number
  /** 亮度对比度增强用：5% 分位（用于暗部拉伸，暗室拍摄的点云颜色普遍偏暗） */
  contrastLo: number
  /** 亮度对比度增强用：98% 分位 */
  contrastHi: number
}

/**
 * 解析 COLMAP points3D.bin（官方二进制格式，小端）：
 *   uint64  num_points
 *   每点：uint64 point3D_id
 *         float64 x, y, z          （3D 坐标）
 *         uint8   r, g, b          （平均颜色）
 *         float64 error            （重投影误差）
 *         uint64  track_len        （该点被多少幅图观测）
 *         track_len × (uint32 image_id, uint32 point2D_idx)
 */
export function parsePoints3DBin(buffer: ArrayBuffer): GsPointCloud {
  const view = new DataView(buffer)
  const count = Number(view.getBigUint64(0, true))
  if (count <= 0 || count > 50_000_000) {
    throw new Error(`points3D.bin 点数异常：${count}`)
  }
  const xyz = new Float32Array(count * 3)
  const rgb = new Uint8Array(count * 3)
  let off = 8
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  let trackSum = 0

  for (let i = 0; i < count; i++) {
    off += 8 // point3D_id
    const x = view.getFloat64(off, true)
    const y = view.getFloat64(off + 8, true)
    const z = view.getFloat64(off + 16, true)
    off += 24
    rgb[i * 3] = view.getUint8(off)
    rgb[i * 3 + 1] = view.getUint8(off + 1)
    rgb[i * 3 + 2] = view.getUint8(off + 2)
    off += 3
    off += 8 // error（float64，演示仅统计用）
    const trackLen = Number(view.getBigUint64(off, true))
    off += 8 + trackLen * 8 // 跳过 track 观测列表

    xyz[i * 3] = x
    xyz[i * 3 + 1] = y
    xyz[i * 3 + 2] = z
    trackSum += trackLen
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }

  // 居中 + 缩放到单位球（半径 1），便于任意视角观察
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const cz = (minZ + maxZ) / 2
  const half = Math.max(maxX - minX, maxY - minY, maxZ - minZ) / 2 || 1
  const s = 1 / half
  for (let i = 0; i < count; i++) {
    xyz[i * 3] = (xyz[i * 3] - cx) * s
    xyz[i * 3 + 1] = (xyz[i * 3 + 1] - cy) * s
    xyz[i * 3 + 2] = (xyz[i * 3 + 2] - cz) * s
  }

  // 亮度分位统计：5% / 98%（暗室拍摄的点云颜色普遍偏暗，用于渲染时对比度拉伸）
  const lum = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    lum[i] = 0.3 * rgb[i * 3] + 0.59 * rgb[i * 3 + 1] + 0.11 * rgb[i * 3 + 2]
  }
  const sorted = Array.from(lum).sort((a, b) => a - b)
  const contrastLo = sorted[Math.floor(count * 0.05)]
  const contrastHi = sorted[Math.min(count - 1, Math.floor(count * 0.98))]

  return {
    count,
    xyz,
    rgb,
    bboxMin: [minX, minY, minZ],
    bboxMax: [maxX, maxY, maxZ],
    trackAvg: trackSum / count,
    contrastLo,
    contrastHi,
  }
}

// ==================== 视角与投影渲染 ====================

/** 观察参数：球坐标视角（yaw 绕 Y，pitch 绕 X）、相机距离、视场角 */
export interface GsView {
  yaw: number
  pitch: number
  dist: number
  fovDeg: number
}

/** 屏幕投影结果（供统计/调试） */
export interface GsRenderStats {
  /** 实际绘制点数（含采样） */
  drawn: number
  /** 视锥裁剪掉的点 */
  culled: number
}

/**
 * 软件渲染稀疏点云到 canvas：
 * 世界 → 旋转（yaw/pitch）→ 透视投影 → 深度排序 → ImageData 光栅化（近点覆盖远点）。
 * @param ctx       目标 2D 上下文
 * @param cloud     解析后的点云
 * @param view      观察参数
 * @param w         画布像素宽（已含 dpr）
 * @param h         画布像素高（已含 dpr）
 * @param sampleStride 渲染采样步长（1 = 全部点，越大越稀疏）
 * @param pointRadius  基础点半径（投影前，逻辑像素）
 */
export function renderPointCloud(
  ctx: CanvasRenderingContext2D,
  cloud: GsPointCloud,
  view: GsView,
  w: number,
  h: number,
  sampleStride: number,
  pointRadius: number,
): GsRenderStats {
  if (cloud.count === 0) return { drawn: 0, culled: 0 }

  // 采样点下标（均匀步进）
  const n = Math.ceil(cloud.count / sampleStride)
  const idx: number[] = new Array(n)
  for (let i = 0; i < n; i++) idx[i] = Math.min(i * sampleStride, cloud.count - 1)

  // 旋转矩阵（列主序语义：先绕 Y 轴 yaw，再绕 X 轴 pitch）
  const cy = Math.cos(view.yaw)
  const sy = Math.sin(view.yaw)
  const cp = Math.cos(view.pitch)
  const sp = Math.sin(view.pitch)

  // 透视焦距：f = (min(w,h)/2) / tan(fov/2)
  const f = Math.min(w, h) / 2 / Math.tan((view.fovDeg * Math.PI) / 360)

  // 每点投影结果（重用的工作数组）
  const px = new Float32Array(n)
  const py = new Float32Array(n)
  const pr = new Float32Array(n)
  const pz = new Float32Array(n)
  const order: number[] = new Array(n)

  let culled = 0
  for (let k = 0; k < n; k++) {
    const i = idx[k]
    const x = cloud.xyz[i * 3]
    const y = cloud.xyz[i * 3 + 1]
    const z = cloud.xyz[i * 3 + 2]
    // 绕 Y：x' = x·cy + z·sy；z' = −x·sy + z·cy
    const x1 = x * cy + z * sy
    const z1 = -x * sy + z * cy
    // 绕 X：y' = y·cp − z·sp；z'' = y·sp + z·cp
    const y2 = y * cp - z1 * sp
    const z2 = y * sp + z1 * cp
    // 相机位于 +z 方向 dist 处看向原点：深度 = dist − z2
    const depth = view.dist - z2
    if (depth < 0.4) {
      pz[k] = -1
      culled++
      continue
    }
    const s = f / depth
    px[k] = w / 2 + x1 * s
    py[k] = h / 2 - y2 * s
    // 点大小定义为"点云中心（depth = dist）处的屏幕像素半径"，随深度近大远小
    pr[k] = Math.max(0.6, (pointRadius * view.dist) / depth)
    pz[k] = z2 // z2 越大离相机越近
    order[k] = k
  }

  // 深度排序：远（z2 小）先画，近（z2 大）后画覆盖
  order.sort((a, b) => pz[a] - pz[b])

  // 颜色对比度拉伸查找表（暗室拍摄点云偏暗：把 [lo, hi] 拉伸到全范围）
  const span = Math.max(30, cloud.contrastHi - cloud.contrastLo)
  const lut = new Uint8Array(256)
  for (let v = 0; v < 256; v++) {
    const t = ((v - cloud.contrastLo) / span) * 255
    lut[v] = t < 0 ? 0 : t > 255 ? 255 : Math.round(t)
  }

  // ImageData 光栅化（注意：createImageData 初始 alpha=0，
  // 必须先整体填充不透明背景，否则 putImageData 会把画布铺成透明）
  const img = ctx.createImageData(w, h)
  const data = img.data
  const u32 = new Uint32Array(data.buffer)
  u32.fill(0xff090a0c) // ABGR：#0c0a09 不透明
  for (let k = 0; k < n; k++) {
    const m = order[k]
    if (pz[m] < 0) continue // 被裁剪
    const cx0 = px[m]
    const cy0 = py[m]
    const r = pr[m]
    const ci = idx[m] * 3
    const cr = lut[cloud.rgb[ci]]
    const cg = lut[cloud.rgb[ci + 1]]
    const cb = lut[cloud.rgb[ci + 2]]
    const r2 = r * r
    const x0 = Math.floor(cx0 - r)
    const x1 = Math.floor(cx0 + r)
    const y0 = Math.floor(cy0 - r)
    const y1 = Math.floor(cy0 + r)
    for (let yy = y0; yy <= y1; yy++) {
      if (yy < 0 || yy >= h) continue
      const dy = yy - cy0
      for (let xx = x0; xx <= x1; xx++) {
        if (xx < 0 || xx >= w) continue
        const dx = xx - cx0
        if (dx * dx + dy * dy > r2) continue
        const o = (yy * w + xx) * 4
        data[o] = cr
        data[o + 1] = cg
        data[o + 2] = cb
        data[o + 3] = 255
      }
    }
  }
  ctx.putImageData(img, 0, 0)
  return { drawn: n - culled, culled }
}

/** 点云统计摘要（页面展示用） */
export function cloudStats(cloud: GsPointCloud): { text: string }[] {
  const b = cloud.bboxMax
  const a = cloud.bboxMin
  const size = [
    (b[0] - a[0]).toFixed(2),
    (b[1] - a[1]).toFixed(2),
    (b[2] - a[2]).toFixed(2),
  ].join(' × ')
  return [
    { text: `3D 点数量：${cloud.count.toLocaleString()}` },
    { text: `平均 track 长度：${cloud.trackAvg.toFixed(2)}（每点平均被 5 幅左右图像共同观测）` },
    { text: `包围盒尺寸（归一化前）：${size}` },
  ]
}

/**
 * 自动适配视角：给定 yaw/pitch 角度与画布尺寸，二分求解相机距离 dist，
 * 使点云屏幕包围盒占画布 min(w,h) 的 targetRatio（默认 55%）。
 * 保证物体始终完整可见且充满画面，无需手动调距离。
 */
export function fitViewDist(
  cloud: GsPointCloud,
  w: number,
  h: number,
  yaw: number,
  pitch: number,
  fovDeg: number,
  targetRatio = 0.55,
): number {
  const cy = Math.cos(yaw)
  const sy = Math.sin(yaw)
  const cp = Math.cos(pitch)
  const sp = Math.sin(pitch)
  const f = Math.min(w, h) / 2 / Math.tan((fovDeg * Math.PI) / 360)

  // 抽样点的旋转结果（旋转与 dist 无关，只算一次）
  const step = Math.max(1, Math.floor(cloud.count / 3000))
  const n = Math.ceil(cloud.count / step)
  const rx = new Float32Array(n)
  const ry = new Float32Array(n)
  const rz = new Float32Array(n)
  let z2max = 0
  for (let k = 0; k < n; k++) {
    const i = Math.min(k * step, cloud.count - 1)
    const x = cloud.xyz[i * 3]
    const y = cloud.xyz[i * 3 + 1]
    const z = cloud.xyz[i * 3 + 2]
    const x1 = x * cy + z * sy
    const z1 = -x * sy + z * cy
    rx[k] = x1
    ry[k] = y * cp - z1 * sp
    rz[k] = y * sp + z1 * cp
    if (rz[k] > z2max) z2max = rz[k]
  }

  // dist 越小点越大；ratio(dist) 单调递减。二分求目标占比。
  let lo = 1.1 + z2max // 下限：保证最近点 depth ≥ 1.1（不触发 cull）
  let hi = lo * 8
  for (let iter = 0; iter < 16; iter++) {
    const mid = (lo + hi) / 2
    let mx = 0
    let my = 0
    for (let k = 0; k < n; k++) {
      const s = f / (mid - rz[k])
      const ax = Math.abs(rx[k]) * s / (w / 2)
      const ay = Math.abs(ry[k]) * s / (h / 2)
      if (ax > mx) mx = ax
      if (ay > my) my = ay
    }
    const ratio = Math.max(mx, my)
    if (ratio > targetRatio) lo = mid
    else hi = mid
  }
  return hi
}
