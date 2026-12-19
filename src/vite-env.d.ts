/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 构建期 API 基址（末尾不带斜杠）；自托管构建用，例如 https://test.roco-toolbox.pages.dev */
  readonly VITE_API_BASE?: string;
  /** 测试构建标记：'1' 时注入标注工具，并显示「服务器地址」入口（正式构建不显示） */
  readonly VITE_ANNOTATOR?: string;
  /** eavon 离线自持包标记：'1' 时开放离线导入、隐藏换蛋页 / 新手引导 / 登录（只由 tools/sync-eavon-apk.ps1 注入） */
  readonly VITE_EAVON_OFFLINE?: string;
}
