import { defaultTheme } from 'react-admin';

/**
 * JV 主題 —— 依 `temp/JV控股管理平台設計` 的 **1C「紫底大區塊 · 主管視角」** 落地。
 *
 * 卡 20261216-0630（全站 UI 重構第 1 批）：保留色票，改成現代企業工作台——
 * 柔和圓角（按鈕／輸入 8、卡片 10、晶片 6／膠囊 999）、淺灰畫布 #F6F7FA 襯純白微陰影卡片、
 * 按鈕全域不換行（中文按鈕不准多行爆框）、表頭柔和底色、數值等寬數字。下面「全直角」的描述是舊版。
 *
 * 設計語言（來自設計稿的自述）：全直角、深紫 #5B4A96 / 淺紫 #7E6DB6、白底留白、
 * 1px 細線、寬字距英文小標（Archivo）、錯位色塊；警示用燒橘 #B4522C。
 *
 * 這裡只放 MUI/RA 主題能表達的部分（顏色、直角、細線、字體、選單/表格/按鈕的形）。
 * 1C 的「紫底大區塊反白數字」是頁面內容層的版型，之後做 Dashboard 時再用
 * `jvTokens` 取色，不要在頁面裡重新 hardcode 色碼。
 */

/** 設計稿色票 —— 頁面層要用 1C 的顏色一律從這裡拿 */
export const jvTokens = {
  /** 深紫（主色、選取態、實色按鈕、紫底大區塊） */
  primary: '#5B4A96',
  /** 淺紫（次要色塊、hero 的분隔線） */
  primaryLight: '#7E6DB6',
  /** 更深的紫（logo、AppBar 文字、強調） */
  primaryDark: '#3E3470',
  /** hero 紫底裡的細線 */
  heroHairline: '#7565AC',
  /** hero 紫底裡的次要文字 */
  heroMuted: '#CFC8E6',
  /** 淡紫底（hover、選取列、底部 token 區塊） */
  hoverBg: '#F4F3F8',
  /** 主要文字 */
  text: '#2B2A33',
  /** 次要文字 */
  textSecondary: '#43414F',
  /** 弱化文字 */
  muted: '#8B8797',
  /** 更弱（英文小標） */
  faint: '#9D99AA',
  /** 說明文字 */
  caption: '#6A6578',
  /** 主要框線 */
  border: '#DDDDE3',
  /** 面板細線 */
  hairline: '#E4E4EA',
  /** 表格列細線 */
  rowHairline: '#F0EFF4',
  /** 警示（高風險、待辦角標）—— 燒橘，不是紅 */
  warn: '#B4522C',
  /** 中風險金 */
  gold: '#C8A24A',
  /** 成功綠（狀態 pill） */
  ok: '#2F6B41',
  okBorder: '#C6DCCD',
  /** 進度條軌道 */
  track: '#E2DFF0',
  // ── 卡 20261216-0630：現代企業工作台層次 ──
  /** 畫布（頁面底色）：淺灰，襯出純白卡片 */
  canvas: '#F6F7FA',
  /** 卡片邊框 */
  cardBorder: '#E5E7EB',
  /** 卡片微陰影 */
  cardShadow: '0 1px 2px rgba(15,23,42,0.04)',
  /** 表頭底色 */
  tableHead: '#F9FAFB',
  /** 淡綠底（成功膠囊） */
  okBg: '#EEF6F0',
  /** 淡橘底（警示膠囊） */
  warnBg: '#FBF1EC',
  /** 淡金底（等待膠囊） */
  goldBg: '#FBF6E9',
  /** 圓角：按鈕／輸入 8、卡片 10、晶片 6 */
  radius: 8,
  radiusCard: 10,
  radiusChip: 6,
} as const;

/** 英文小標 / 數字用字體（設計稿的 Archivo；中文回退 Noto Sans TC） */
export const jvMonoLabel = {
  fontFamily: "'Archivo','Noto Sans TC',sans-serif",
  letterSpacing: '.14em',
} as const;

const fontFamily = "'Noto Sans TC','Archivo',system-ui,-apple-system,sans-serif";

export const jvLightTheme = {
  palette: {
    mode: 'light' as const,
    primary: { main: jvTokens.primary, dark: jvTokens.primaryDark, light: jvTokens.primaryLight, contrastText: '#fff' },
    secondary: { main: jvTokens.primaryDark, contrastText: '#fff' },
    error: { main: jvTokens.warn },
    warning: { main: jvTokens.gold },
    success: { main: jvTokens.ok },
    // 卡 20261216-0630：淺灰畫布＋純白卡片，層次靠底色差與微陰影，不再只靠細線
    background: { default: jvTokens.canvas, paper: '#ffffff' },
    text: { primary: jvTokens.text, secondary: jvTokens.caption },
    divider: jvTokens.cardBorder,
  },
  shape: { borderRadius: jvTokens.radius },
  typography: {
    fontFamily,
    fontSize: 13,
    h5: { fontWeight: 700, letterSpacing: '.02em', color: jvTokens.text },
    h6: { fontWeight: 700, letterSpacing: '.03em', color: jvTokens.text },
    subtitle1: { fontWeight: 700 },
    button: { textTransform: 'none' as const, letterSpacing: '.02em', fontWeight: 600 },
    caption: { color: jvTokens.muted },
  },
  sidebar: { width: 238 },
  components: {
    ...defaultTheme.components,

    MuiCssBaseline: {
      styleOverrides: {
        body: { backgroundColor: jvTokens.canvas },
      },
    },

    /* ---------- AppBar：白底、下緣 1px 細線、深紫文字、零陰影 ---------- */
    MuiAppBar: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: { borderRadius: 0 },
        colorSecondary: {
          color: jvTokens.primaryDark,
          backgroundColor: '#ffffff',
          borderBottom: `1px solid ${jvTokens.cardBorder}`,
        },
      },
    },

    /* ---------- 側欄：右緣細線；⛔ 不給背景色 ----------
       側欄必須維持透明：切頁的雲霧轉場（CloudTransition）把雲畫在側欄後面、
       選單浮在雲上 —— 側欄一有底色，雲就被擋住。 */
    RaSidebar: {
      styleOverrides: {
        root: {
          borderRight: `1px solid ${jvTokens.cardBorder}`,
        },
      },
    },

    /* ---------- 選單：選取＝圓角 8 深紫膠囊，左右各留 8px（不再生硬切邊） ---------- */
    RaMenuItemLink: {
      styleOverrides: {
        root: {
          color: jvTokens.textSecondary,
          fontSize: '13.5px',
          paddingTop: 8,
          paddingBottom: 8,
          marginLeft: 8,
          marginRight: 8,
          marginTop: 1,
          marginBottom: 1,
          borderRadius: jvTokens.radius,
          borderLeft: 'none',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          '& .RaMenuItemLink-icon': { color: jvTokens.caption, minWidth: 34 },
          '&:hover': { backgroundColor: jvTokens.hoverBg },
          '&.RaMenuItemLink-active': {
            backgroundColor: jvTokens.primary,
            color: '#ffffff',
            fontWeight: 600,
            '& .RaMenuItemLink-icon': { color: '#ffffff' },
            '&:hover': { backgroundColor: jvTokens.primary },
          },
        },
      },
    },

    /* ---------- 面板：白卡＋1px 邊框＋微陰影 ---------- */
    MuiPaper: {
      styleOverrides: {
        root: { backgroundClip: 'padding-box' },
        rounded: { borderRadius: jvTokens.radiusCard },
        outlined: { borderColor: jvTokens.cardBorder },
        elevation1: { boxShadow: jvTokens.cardShadow, border: `1px solid ${jvTokens.cardBorder}` },
        elevation2: { boxShadow: jvTokens.cardShadow, border: `1px solid ${jvTokens.cardBorder}` },
        // 下拉選單／彈窗：柔和浮起
        elevation8: { boxShadow: '0 12px 32px rgba(15,23,42,.12)', border: `1px solid ${jvTokens.cardBorder}` },
      },
    },
    MuiCard: {
      styleOverrides: {
        root: { boxShadow: jvTokens.cardShadow, border: `1px solid ${jvTokens.cardBorder}`, borderRadius: jvTokens.radiusCard },
      },
    },
    MuiCardContent: {
      styleOverrides: {
        root: { padding: 20, '&:last-child': { paddingBottom: 20 } },
      },
    },
    MuiDialog: {
      styleOverrides: {
        paper: { borderRadius: 12 },
        paperFullScreen: { borderRadius: 0 },
      },
    },
    MuiDrawer: {
      styleOverrides: {
        paper: { borderRadius: 0 },
      },
    },

    /* ---------- 按鈕：圓角 8、全域不換行、固定高度與內距（杜絕中文按鈕多行爆框） ---------- */
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          borderRadius: jvTokens.radius,
          whiteSpace: 'nowrap',
          flexShrink: 0,
          minHeight: 36,
          paddingLeft: 14,
          paddingRight: 14,
          lineHeight: 1.3,
        },
        sizeSmall: { minHeight: 32, paddingLeft: 10, paddingRight: 10, fontSize: '12.5px' },
        sizeLarge: { minHeight: 42 },
        text: { paddingLeft: 10, paddingRight: 10 },
        containedPrimary: {
          '&:hover': { backgroundColor: jvTokens.primaryDark },
        },
        outlined: {
          borderColor: jvTokens.border,
          color: jvTokens.textSecondary,
          backgroundColor: '#ffffff',
          '&:hover': { borderColor: jvTokens.primary, backgroundColor: jvTokens.hoverBg },
        },
        outlinedPrimary: { borderColor: jvTokens.primary, color: jvTokens.primary },
      },
    },
    MuiIconButton: { styleOverrides: { root: { borderRadius: jvTokens.radius } } },
    MuiToggleButton: {
      styleOverrides: {
        root: { whiteSpace: 'nowrap', textTransform: 'none' as const, borderRadius: jvTokens.radius, lineHeight: 1.3 },
      },
    },

    /* ---------- Datagrid：表頭柔和底色、列細線、數值等寬 ---------- */
    RaDatagrid: {
      styleOverrides: {
        root: {
          '& .RaDatagrid-headerCell': {
            backgroundColor: jvTokens.tableHead,
            color: jvTokens.caption,
            fontSize: '12px',
            fontWeight: 600,
            letterSpacing: '.04em',
            borderBottom: `1px solid ${jvTokens.cardBorder}`,
          },
          '& .RaDatagrid-rowCell': {
            fontSize: '13px',
            color: jvTokens.textSecondary,
            borderBottom: `1px solid ${jvTokens.rowHairline}`,
            fontVariantNumeric: 'tabular-nums',
          },
          '& .RaDatagrid-row:hover': { backgroundColor: jvTokens.hoverBg },
        },
      },
    },
    MuiTableRow: {
      styleOverrides: {
        root: { '&:last-child td': { borderBottom: 0 } },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: { borderBottom: `1px solid ${jvTokens.rowHairline}`, fontSize: '13px', color: jvTokens.textSecondary, fontVariantNumeric: 'tabular-nums' },
        head: {
          backgroundColor: jvTokens.tableHead,
          color: jvTokens.caption,
          fontSize: '12px',
          fontWeight: 600,
          letterSpacing: '.04em',
          borderBottom: `1px solid ${jvTokens.cardBorder}`,
          whiteSpace: 'nowrap',
        },
      },
    },

    /* ---------- 輸入框：圓角 8 外框式，聚焦轉紫 ---------- */
    MuiTextField: { defaultProps: { size: 'small' as const } },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: jvTokens.radius,
          backgroundColor: '#ffffff',
          '& .MuiOutlinedInput-notchedOutline': { borderColor: jvTokens.border },
          '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: jvTokens.muted },
          '&.Mui-focused .MuiOutlinedInput-notchedOutline': { borderColor: jvTokens.primary, borderWidth: 1 },
        },
      },
    },
    MuiFilledInput: {
      styleOverrides: {
        root: {
          borderTopLeftRadius: jvTokens.radius,
          borderTopRightRadius: jvTokens.radius,
        },
      },
    },

    /* ---------- Chip / 狀態 pill：圓角 6 ---------- */
    MuiChip: {
      styleOverrides: {
        root: { borderRadius: jvTokens.radiusChip, fontSize: '11.5px', fontWeight: 500 },
        outlined: { borderColor: jvTokens.border },
      },
    },

    /* ---------- 其他小件 ---------- */
    MuiLinearProgress: {
      styleOverrides: {
        root: { borderRadius: 999, backgroundColor: jvTokens.track, height: 5 },
        bar: { borderRadius: 999 },
      },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: { borderRadius: 6, backgroundColor: jvTokens.text, fontSize: '11.5px' },
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: { borderRadius: jvTokens.radius },
      },
    },
    MuiMenuItem: {
      styleOverrides: {
        root: {
          fontSize: '13px',
          '&.Mui-selected': { backgroundColor: jvTokens.hoverBg, color: jvTokens.primary },
          '&.Mui-selected:hover': { backgroundColor: jvTokens.hoverBg },
        },
      },
    },
    MuiTabs: {
      styleOverrides: {
        root: { minHeight: 44 },
        indicator: { height: 3, borderRadius: 3, backgroundColor: jvTokens.primary },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: { textTransform: 'none' as const, letterSpacing: '.02em', minHeight: 44, whiteSpace: 'nowrap', fontWeight: 600 },
      },
    },
  },
};

export default jvLightTheme;
