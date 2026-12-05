/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      /*
       * 设计 tokens（DESIGN1，2026-11-28）：全部指向 src/ui/kit/tokens.css。
       *
       * 只新增名字，不改 Tailwind 既有档位：
       * - 没有覆盖 spacing 的 1/2/3/4、fontSize 的 sm/base、borderRadius 的 lg，
       *   所以现有页面的 class 生成结果一个字节都不变；
       * - 新名字只给 src/ui/kit/* 与后续区块用。
       */
      colors: {
        /* 全站画风（2026-12-02）：原始调色板改为引用主题变量，存量 bg-white / text-slate-500 自动跟随。
           变量定义在 src/ui/theme/themes.css，值为 RGB 三元组。 */
        white: 'rgb(var(--p-white) / <alpha-value>)',
        slate: {
          50: 'rgb(var(--p-slate-50) / <alpha-value>)',
          100: 'rgb(var(--p-slate-100) / <alpha-value>)',
          200: 'rgb(var(--p-slate-200) / <alpha-value>)',
          300: 'rgb(var(--p-slate-300) / <alpha-value>)',
          400: 'rgb(var(--p-slate-400) / <alpha-value>)',
          500: 'rgb(var(--p-slate-500) / <alpha-value>)',
          600: 'rgb(var(--p-slate-600) / <alpha-value>)',
          700: 'rgb(var(--p-slate-700) / <alpha-value>)',
          800: 'rgb(var(--p-slate-800) / <alpha-value>)',
          900: 'rgb(var(--p-slate-900) / <alpha-value>)',
          /* 兜底（2026-12-05 摘取补）：项目里在用但主题没定义的色阶，取最接近的已定义档，
             避免这些类因未映射而直接掉色；暗色档里也还能跟着主题走。 */
          950: 'rgb(var(--p-slate-900) / <alpha-value>)',
        },
        emerald: {
          50: 'rgb(var(--p-emerald-50) / <alpha-value>)',
          100: 'rgb(var(--p-emerald-100) / <alpha-value>)',
          200: 'rgb(var(--p-emerald-200) / <alpha-value>)',
          300: 'rgb(var(--p-emerald-300) / <alpha-value>)',
          500: 'rgb(var(--p-emerald-500) / <alpha-value>)',
          600: 'rgb(var(--p-emerald-600) / <alpha-value>)',
          700: 'rgb(var(--p-emerald-700) / <alpha-value>)',
          800: 'rgb(var(--p-emerald-800) / <alpha-value>)',
          /* 兜底（2026-12-05 摘取补）：400 取 500、900/950 取 800 */
          400: 'rgb(var(--p-emerald-500) / <alpha-value>)',
          900: 'rgb(var(--p-emerald-800) / <alpha-value>)',
          950: 'rgb(var(--p-emerald-800) / <alpha-value>)',
        },
        amber: {
          50: 'rgb(var(--p-amber-50) / <alpha-value>)',
          100: 'rgb(var(--p-amber-100) / <alpha-value>)',
          200: 'rgb(var(--p-amber-200) / <alpha-value>)',
          300: 'rgb(var(--p-amber-300) / <alpha-value>)',
          600: 'rgb(var(--p-amber-600) / <alpha-value>)',
          700: 'rgb(var(--p-amber-700) / <alpha-value>)',
          800: 'rgb(var(--p-amber-800) / <alpha-value>)',
          // 性格 chip 的深字（卡里一直用）：欠了这条，暗色档会变成深棕压深底
          900: 'rgb(var(--p-amber-900) / <alpha-value>)',
          /* 兜底（2026-12-05 摘取补）：400 取 300、500 取 600 */
          400: 'rgb(var(--p-amber-300) / <alpha-value>)',
          500: 'rgb(var(--p-amber-600) / <alpha-value>)',
        },
        // 性别粉：母本精灵卡 / 配窝卡 / 背包卡底色与性别标注（2026-12-02 可读性）
        pink: {
          50: 'rgb(var(--p-pink-50) / <alpha-value>)',
          100: 'rgb(var(--p-pink-100) / <alpha-value>)',
          200: 'rgb(var(--p-pink-200) / <alpha-value>)',
          300: 'rgb(var(--p-pink-300) / <alpha-value>)',
          600: 'rgb(var(--p-pink-600) / <alpha-value>)',
          800: 'rgb(var(--p-pink-800) / <alpha-value>)',
          /* 兜底（2026-12-05 摘取补）：400 取 300、500 取 600、700/900/950 取 800 */
          400: 'rgb(var(--p-pink-300) / <alpha-value>)',
          500: 'rgb(var(--p-pink-600) / <alpha-value>)',
          700: 'rgb(var(--p-pink-800) / <alpha-value>)',
          900: 'rgb(var(--p-pink-800) / <alpha-value>)',
          950: 'rgb(var(--p-pink-800) / <alpha-value>)',
        },
        rose: {
          50: 'rgb(var(--p-rose-50) / <alpha-value>)',
          100: 'rgb(var(--p-rose-100) / <alpha-value>)',
          200: 'rgb(var(--p-rose-200) / <alpha-value>)',
          300: 'rgb(var(--p-rose-300) / <alpha-value>)',
          600: 'rgb(var(--p-rose-600) / <alpha-value>)',
          700: 'rgb(var(--p-rose-700) / <alpha-value>)',
          /* 兜底（2026-12-05 摘取补）：400 取 300、500 取 600、800/900/950 取 700 */
          400: 'rgb(var(--p-rose-300) / <alpha-value>)',
          500: 'rgb(var(--p-rose-600) / <alpha-value>)',
          800: 'rgb(var(--p-rose-700) / <alpha-value>)',
          900: 'rgb(var(--p-rose-700) / <alpha-value>)',
          950: 'rgb(var(--p-rose-700) / <alpha-value>)',
        },
        sky: {
          50: 'rgb(var(--p-sky-50) / <alpha-value>)',
          100: 'rgb(var(--p-sky-100) / <alpha-value>)',
          200: 'rgb(var(--p-sky-200) / <alpha-value>)',
          300: 'rgb(var(--p-sky-300) / <alpha-value>)',
          600: 'rgb(var(--p-sky-600) / <alpha-value>)',
          700: 'rgb(var(--p-sky-700) / <alpha-value>)',
          800: 'rgb(var(--p-sky-800) / <alpha-value>)',
          /* 兜底（2026-12-05 摘取补）：400 取 300、500 取 600、900 取 800 */
          400: 'rgb(var(--p-sky-300) / <alpha-value>)',
          500: 'rgb(var(--p-sky-600) / <alpha-value>)',
          900: 'rgb(var(--p-sky-800) / <alpha-value>)',
        },
        ink: {
          DEFAULT: 'var(--color-ink)',
          strong: 'var(--color-ink-strong)',
          soft: 'var(--color-ink-soft)',
          muted: 'var(--color-ink-muted)',
          faint: 'var(--color-ink-faint)',
        },
        surface: {
          DEFAULT: 'var(--color-surface)',
          sunken: 'var(--color-surface-sunken)',
          raised: 'var(--color-surface-raised)',
        },
        // 页面底色（`我的` 页原型 body #eef2f7）：只给页面壳用，卡片仍是 surface
        page: 'var(--color-page)',
        line: {
          DEFAULT: 'var(--color-line)',
          soft: 'var(--color-line-soft)',
          strong: 'var(--color-line-strong)',
        },
        accent: {
          DEFAULT: 'var(--color-accent)',
          strong: 'var(--color-accent-strong)',
          soft: 'var(--color-accent-soft)',
          line: 'var(--color-accent-line)',
        },
        // 强调色底上的前景色（酸柠档是黑字、暗黑档是深墨字、其余是白字）
        on: {
          accent: 'var(--color-on-accent)',
        },
        warn: {
          DEFAULT: 'var(--color-warn)',
          soft: 'var(--color-warn-soft)',
          line: 'var(--color-warn-line)',
        },
        danger: {
          DEFAULT: 'var(--color-danger)',
          strong: 'var(--color-danger-strong)',
          soft: 'var(--color-danger-soft)',
          line: 'var(--color-danger-line)',
        },
        info: {
          DEFAULT: 'var(--color-info)',
          soft: 'var(--color-info-soft)',
          line: 'var(--color-info-line)',
        },
        female: {
          soft: 'var(--color-female-soft)',
          line: 'var(--color-female-line)',
        },
        male: {
          soft: 'var(--color-male-soft)',
          line: 'var(--color-male-line)',
        },
      },
      fontSize: {
        caption: ['var(--fs-caption)', { lineHeight: 'var(--lh-caption)' }],
        meta: ['var(--fs-meta)', { lineHeight: 'var(--lh-meta)' }],
        body: ['var(--fs-body)', { lineHeight: 'var(--lh-body)' }],
        title: ['var(--fs-title)', { lineHeight: 'var(--lh-title)' }],
        hero: ['var(--fs-hero)', { lineHeight: 'var(--lh-hero)' }],
        'egg-card': ['var(--fs-egg-card)', { lineHeight: 'var(--lh-egg-card)' }],
        'pet-micro': ['var(--fs-pet-card-micro)', { lineHeight: 'var(--lh-pet-card-micro)' }],
        'card-index': ['var(--fs-card-index)', { lineHeight: 'var(--lh-card-index)' }],
        'sim-cell': ['var(--fs-sim-cell)', { lineHeight: 'var(--lh-sim-cell)' }],
      },
      spacing: {
        s1: 'var(--space-1)',
        s2: 'var(--space-2)',
        s3: 'var(--space-3)',
        s4: 'var(--space-4)',
      },
      borderRadius: {
        chip: 'var(--radius-sm)',
        tile: 'var(--radius-md)',
        card: 'var(--radius-lg)',
        pill: 'var(--radius-pill)',
      },
      minHeight: {
        touch: 'var(--size-touch)',
        'skeleton-card': 'var(--size-skeleton-card)',
      },
      boxShadow: {
        card: 'var(--shadow-card)',
      },
    },
  },
  plugins: [],
};
