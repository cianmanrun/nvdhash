// 全站共用的章节表。镜头、场景动作、界面面板都按这份对时间，改时间只改这里。
// p 是滚动进度 0 到 1；[a, b] 是停留段，镜头在里面只慢慢漂，面板在里面完整可读；side 是面板在哪一侧
export const ROAD_VH = 1200
export const CHAPTERS = [
  { id: 'orbit', dwell: [0, 0.045], side: null },
  { id: 'connect', dwell: [0.15, 0.225], side: 'left' },
  { id: 'check', dwell: [0.335, 0.415], side: 'right' },
  { id: 'receipts', dwell: [0.525, 0.615], side: 'left' },
  { id: 'launch', dwell: [0.72, 0.795], side: 'right' },
  { id: 'return', dwell: [0.965, 1], side: null },
]
export const mid = (c) => (c.dwell[0] + c.dwell[1]) / 2
// 面板的进出：停留段前后各 fade 这么长，完全跟着滚动走，不用定时动画
export const FADE = 0.032
