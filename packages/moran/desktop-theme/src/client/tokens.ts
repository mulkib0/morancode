/**
 * MoRanCode가 덮는 테마 토큰. 색 토큰은 디자인 팔레트 이름으로 짝지어 밝은 판
 * (`palette.ts`)과 어두운 판(`palette-dark.ts`, 제안)에서 값을 고른다. 모서리·글꼴·굵기는
 * 두 판에 같은 값이다. 짝 표의 설명과 쓰이는 자리는 패키지의 `TOKENS.md`에 있다.
 * upstream 이름이 사라지면 덮기가 조용히 빠지므로 `tests/moran-theme-tokens.client.spec.ts`가 모든 이름을 확인한다.
 */
import type { ThemeTokenOverrides } from '@deepseek-ai/dsh-client-ui-theme/client'
import { FONT_FAMILY, WORDMARK_FONT_FAMILY } from './font-family.ts'
import type { MoranPalette } from './palette.ts'

/** 팔레트 하나에서 토큰 값 하나를 고르는 식. */
type Pick = (p: MoranPalette, mode: 'light' | 'dark') => string

const pair = (light: string, dark: string): Pick => (_palette, mode) => mode === 'light' ? light : dark

/** upstream `--dsw-*` 색 토큰 → 디자인 색. */
export const COLOR_TOKENS: Readonly<Record<string, Pick>> = {
  // 면
  '--dsw-alias-bg-base': p => p.bg,
  // 메뉴·선택기·대화상자 판: 밝은 화면은 바탕색에 선과 그림자로 띄우고(raised = bg),
  // 어두운 화면은 한 단계 밝은 raised로 띄운다(사용자 확정 2026-12-01, 시안 면 2번).
  '--dsw-alias-bg-layer-1': p => p.raised,
  '--dsw-alias-bg-layer-2': p => p.raised,
  '--dsw-alias-bg-layer-3': p => p.raised,
  // 메뉴 판(MenuSurface: 입력창 `/`·`@` 메뉴, 오른쪽 클릭 메뉴)과 예약·작업 팝오버 판. upstream 값은 반투명이라
  // (어두움 rgba(48,49,54,.64)를 본문 판 위에 겹침) 본문 판과 거의 같은 #2e2f35로 보여 raised로 맞춘다.
  '--dsw-menu-surface-fill': p => p.raised,
  '--dsw-specific-menu': p => p.raised,
  '--dsw-specific-input-major': p => p.bg,
  // 설정의 고르기 칸·모듈 카드 바탕과 그 단단한 올림.
  '--dsw-alias-bg-module-platform': p => p.fill2,
  '--dsw-alias-interactive-bg-hover-solid': p => p.fill,
  '--dsw-alias-card-fill': p => p.side,
  '--dsw-alias-card-fill-hover': p => p.fill2,
  '--dsw-alias-markdown-code-block': p => p.side,
  '--dsw-alias-markdown-code-block-banner': p => p.side,
  '--dsw-alias-markdown-inline-code': p => p.fill2,
  '--dsw-specific-bubble': p => p.fill,
  '--dsw-specific-bubble-highlight': p => p.tile,
  // 레일·사이드바 한 면과 흰 선택 타일. macOS 반투명(tint·wash)은 불투명 한 면으로 바꾼다.
  '--dsw-specific-sidebar-fill': p => p.chrome,
  '--dsw-specific-sidebar-tint': p => p.chrome,
  '--dsw-specific-sidebar-wash-top': () => 'transparent',
  '--dsw-specific-sidebar-wash-top-clear': () => 'transparent',
  '--dsw-specific-sidebar-wash-bottom': () => 'transparent',
  '--dsw-specific-sidebar-wash-bottom-clear': () => 'transparent',
  // 쓰는 곳은 설정 판(흰 판)의 왼쪽 목록뿐이라 흰 타일이 아니라 흐린 면으로 고른 줄을 보인다.
  '--dsw-specific-sidebar-nav-item-active': p => p.fill,
  '--dsw-specific-sidebar-nav-item-active-accent': p => p.tile,
  // 글자
  '--dsw-alias-label-primary': p => p.fg,
  '--dsw-alias-label-primary-bluish': p => p.fg,
  '--dsw-alias-label-secondary': p => p.fg2,
  '--dsw-alias-label-tertiary': p => p.fg3,
  '--dsw-alias-brand-text': p => p.fg,
  '--dsw-alias-brand-primary': p => p.primary,
  // 선
  '--dsw-alias-border-l2': p => p.line,
  '--dsw-alias-border-l3': p => p.line2,
  // 올림
  '--dsw-alias-interactive-bg-hover': p => p.sel,
  // 포인트 로즈: 링크·포커스·진행·선택·강조 배지
  '--dsw-alias-link': p => p.accent,
  '--dsw-alias-state-business-primary': p => p.accent,
  '--dsw-alias-state-business-tertiary': p => p.tile,
  '--dsw-alias-trajectory-accent': p => p.accent,
  '--dsw-alias-brand-primary-new-colorprimary-new-color': p => p.accent,
  '--dsw-alias-toast-action': p => p.accentOnInk,
  '--dsw-alias-bg-document-selection': p => `color-mix(in srgb, ${p.accent} 24%, transparent)`,
  '--dsw-alias-label-deep-diving': p => p.accent,
  '--dsw-alias-label-deep-diving-shimmer': p => `color-mix(in srgb, ${p.accent} 40%, ${p.bg})`,
  '--dsw-alias-chart-messages': p => p.accent,
  '--dsw-alias-chart-tools': p => p.accentStrong,
  // 주 행동 단추(보내기 등): 파랑 대신 검은 단추
  '--dsw-alias-button-info-fill': p => p.primaryOnColor,
  '--dsw-alias-button-info-hover': p => `color-mix(in srgb, ${p.primaryOnColor} 88%, ${p.bg})`,
  // 상태색
  '--dsw-alias-state-success-primary': p => p.ok,
  '--dsw-alias-state-success-secondary': p => `color-mix(in srgb, ${p.ok} 75%, ${p.bg})`,
  '--dsw-alias-state-success-tertiary': p => p.okBg,
  '--dsw-alias-state-done-primary': p => p.ok,
  '--dsw-alias-state-warn-label': p => p.warn,
  '--dsw-alias-state-warn-primary': p => p.warn,
  '--dsw-alias-state-warn-secondary': p => `color-mix(in srgb, ${p.warn} 75%, ${p.bg})`,
  '--dsw-alias-state-warn-tertiary': p => p.warnBg,
  '--dsw-alias-state-error-primary': p => p.err,
  '--dsw-alias-state-error-secondary': p => `color-mix(in srgb, ${p.err} 80%, ${p.bg})`,
  '--dsw-alias-interactive-bg-hover-danger': p => `color-mix(in srgb, ${p.err} 10%, transparent)`,
}

/** MoRan 전용 토큰(upstream에 맞는 뜻의 이름이 없는 값). */
export const MORAN_TOKENS: Readonly<Record<string, Pick>> = {
  // 교육용 생물도감. 지도와 픽셀 단추 그림은 색을 유지하고 카드·본문·선택 상태는 테마에 맞춘다.
  '--moran-world-trail': () => '#ffb500',
  '--moran-world-gold': () => '#ffcf76',
  '--moran-world-destination': () => '#ffefbb',
  '--moran-world-brown': () => '#432914',
  '--moran-world-jade': () => '#164b49',
  '--moran-world-mint': () => '#d4ffda',
  '--moran-world-navy': () => '#1e3054',
  '--moran-atlas-ink': pair('#222e2a', '#e3eee8'),
  '--moran-atlas-body': pair('#44554d', '#d0dfd6'),
  '--moran-atlas-muted': pair('#66736d', '#bacac2'),
  '--moran-atlas-green': pair('#16604a', '#86d5ac'),
  '--moran-atlas-green-action': pair('#16604a', '#18654e'),
  '--moran-atlas-rose-action': pair('#aa3951', '#a8334e'),
  '--moran-atlas-border': pair('#d8e1d8', '#515c55'),
  '--moran-atlas-selection': pair('#538867', '#82b998'),
  '--moran-atlas-canvas': pair('#f1f5f1', '#1c2b25'),
  '--moran-atlas-success': pair('#eaf5ec', '#233e32'),
  '--moran-atlas-task': pair('#f6f5ef', '#37352c'),
  '--moran-atlas-task-ink': pair('#585439', '#e9dfb7'),
  '--moran-atlas-device': pair('#223834', '#5d766a'),
  '--moran-atlas-sign': () => '#54301ff5',
  '--moran-atlas-sign-edge': () => '#fff1c6',
  '--moran-atlas-sign-text': () => '#fff5e3',
  '--moran-atlas-caption': () => '#102f20ba',
  '--moran-atlas-grass': () => '#cee3a1',
  '--moran-atlas-white': () => '#ffffff',
  '--moran-atlas-mint-edge': () => '#559777',
  '--moran-atlas-mint-fill': () => '#e9f7ea',
  '--moran-atlas-mint-ink': () => '#18543f',
  '--moran-atlas-mint-plus': () => '#227354',
  '--moran-atlas-amber-edge': () => '#d4a253',
  '--moran-atlas-amber-fill': () => '#fff4d9',
  '--moran-atlas-amber-ink': () => '#71450a',
  '--moran-atlas-amber-plus': () => '#9d5b0c',
  '--moran-atlas-blue-edge': () => '#7c97c8',
  '--moran-atlas-blue-fill': () => '#eef4ff',
  '--moran-atlas-blue-ink': () => '#294776',
  '--moran-atlas-blue-plus': () => '#466393',
  '--moran-atlas-purple-edge': () => '#ac88bd',
  '--moran-atlas-purple-fill': () => '#faf1ff',
  '--moran-atlas-purple-ink': () => '#673979',
  '--moran-atlas-purple-plus': () => '#86549b',
  // 모델 선택기 안에서만 쓰는 단계 색.
  '--moran-tier-1': p => p.tier1,
  '--moran-tier-2': p => p.tier2,
  '--moran-tier-3': p => p.tier3,
  '--moran-tier-4': p => p.tier4,
  // 로고 표시(desktop-brand).
  '--moran-logo-tile': p => p.logoTile,
  '--moran-logo-line': p => p.logoLine,
  // 레일 계정 아바타 바탕(desktop-shell).
  '--moran-fill': p => p.fill,
  // 모델 선택기 판 위에서 고른 줄의 바탕(desktop-model-picker). 밝음은 fill2 그대로, 어두움은 fill(사용자 결정 2026-12-01).
  '--moran-picked-row': p => p.pickedRow,
  // 입력창 시안 08의 두 번짐 색(ui-conversation InputBar.module.css).
  '--moran-composer-mesh-blue': p => p.composerMeshBlue,
  '--moran-composer-mesh-pink': p => p.composerMeshPink,
  // 모델 선택기의 영문 모델 이름: Fredoka Light(사용자 결정 2026-12-01). 한글은 latin만 든 Fredoka에 없어 앱 글꼴로 넘어간다.
  '--moran-picker-font': () => `'${WORDMARK_FONT_FAMILY}', var(--dsw-font-family)`,
}

/**
 * 두 판에 같은 값인 토큰: 모서리 다섯 단계(6·8·12·16·20), 원호 모서리, 글꼴.
 * sm·md·lg·xl은 upstream 값과 같지만 시트 단계를 고정하려고 함께 둔다.
 */
export const FIXED_TOKENS: Readonly<Record<string, string>> = {
  '--dsw-radius-xs': '6px',
  '--dsw-radius-sm': '8px',
  '--dsw-radius-md': '12px',
  '--dsw-radius-lg': '16px',
  '--dsw-radius-xl': '20px',
  // 시트에 28이 없다. upstream은 이 토큰을 가장 둥근 요소인 입력창 카드에 쓰므로(InputBar) 시트의 입력창 단계 20으로 맞춘다.
  // 같은 토큰을 쓰는 모달·설정 판도 20이 된다(시트의 알림 카드는 16, 제안 범위).
  '--dsw-radius-panel': '20px',
  // 시트는 원호 모서리로 그렸다. upstream의 superellipse 대신 round.
  '--dsw-corner-shape': 'round',
  // 사용자 글꼴 설정(--dsh-font-family-text)이 앞에 오도록 기본 목록만 바꾼다.
  '--dsh-font-family-text-default': `'${FONT_FAMILY}', -apple-system, BlinkMacSystemFont, 'Apple SD Gothic Neo', `
    + "'Malgun Gothic', 'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif",
  // DeepSeek 브랜드 글자(Montserrat) 대신 같은 한 벌.
  '--dsw-font-family-brand': 'var(--dsh-font-family-text-default)',
  // 굵기 한 벌: 600·700을 쓰던 합성 글자 토큰을 500으로. 크기·줄 높이는 upstream 그대로다.
  '--dsw-font-markdown-h1': '500 calc(21px + var(--dsh-content-font-delta)) / calc(30px + var(--dsh-content-font-delta)) var(--dsw-font-family)',
  '--dsw-font-markdown-h1-font-weight': '500',
  '--dsw-font-markdown-h2': '500 calc(19px + var(--dsh-content-font-delta)) / calc(28px + var(--dsh-content-font-delta)) var(--dsw-font-family)',
  '--dsw-font-markdown-h2-font-weight': '500',
  '--dsw-font-markdown-h3': '500 calc(18px + var(--dsh-content-font-delta)) / calc(26px + var(--dsh-content-font-delta)) var(--dsw-font-family)',
  '--dsw-font-markdown-h3-font-weight': '500',
  '--dsw-font-markdown-h4': '500 var(--dsh-content-font-size, 14px) / calc(24px + var(--dsh-content-font-delta)) var(--dsw-font-family)',
  '--dsw-font-markdown-h4-font-weight': '500',
  '--dsw-font-markdown-base-strong': '500 var(--dsh-content-font-size, 14px) / calc(24px + var(--dsh-content-font-delta)) var(--dsw-font-family)',
  '--dsw-font-markdown-base-strong-font-weight': '500',
  '--dsw-font-markdown-base-strong-italic': 'italic 500 var(--dsh-content-font-size, 14px) / calc(24px + var(--dsh-content-font-delta)) var(--dsw-font-family)',
  '--dsw-font-markdown-base-strong-italic-font-weight': '500',
  '--dsw-font-markdown-small-strong': '500 12px/20px var(--dsw-font-family)',
  '--dsw-font-markdown-small-strong-font-weight': '500',
  '--dsw-font-markdown-small-strong-italic': 'italic 500 12px/20px var(--dsw-font-family)',
  '--dsw-font-markdown-small-strong-italic-font-weight': '500',
  '--dsw-font-xl-24': '500 24px/32px var(--dsw-font-family)',
  '--dsw-font-xl-24-font-weight': '500',
}

/**
 * 덮기 층 하나를 만든다.
 * @param light - 밝은 화면 팔레트.
 * @param dark - 어두운 화면 팔레트.
 * @returns `ctx.theme.overrideTokens`에 넘길 토큰 → `{ light, dark }` 짝.
 */
export function buildOverrides(light: MoranPalette, dark: MoranPalette): ThemeTokenOverrides {
  const tokens: ThemeTokenOverrides = {}
  for (const [name, pick] of Object.entries({ ...COLOR_TOKENS, ...MORAN_TOKENS })) {
    tokens[name] = { light: pick(light, 'light'), dark: pick(dark, 'dark') }
  }
  for (const [name, value] of Object.entries(FIXED_TOKENS)) tokens[name] = { light: value, dark: value }
  return tokens
}
