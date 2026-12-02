"use strict";

// Checked 2026-12-02. Each preset uses chat/completions with a JPEG data URL.
// "direct" refers only to the public site's CORS preflight with Authorization
// and Content-Type. It does not establish model access for a particular key.
globalThis.VISION_MODELS = [
  {
    group: "国内服务", provider: "阿里云百炼（北京）", model: "qwen3-vl-flash",
    base: "https://dashscope.aliyuncs.com/compatible-mode/v1", direct: true,
    note: "日常记餐可从 Flash 开始。填写北京地域的百炼 API Key；如使用业务空间专属地址，可在下方替换。",
    docs: "https://help.aliyun.com/zh/model-studio/qwen3-vl-flash"
  },
  {
    group: "国内服务", provider: "阿里云百炼（北京）", model: "qwen3-vl-plus",
    base: "https://dashscope.aliyuncs.com/compatible-mode/v1", direct: true,
    note: "可用同一张照片和 Flash 对比估算。使用北京地域的百炼 API Key。",
    docs: "https://help.aliyun.com/zh/model-studio/qwen3-vl-plus"
  },
  {
    group: "国内服务", provider: "DeepSeek", model: "deepseek-flash",
    base: "https://api.deepseek.com", direct: true,
    note: "填写 DeepSeek 开放平台 API Key。Flash 支持直接传入 JPEG。",
    docs: "https://api-docs.deepseek.com/guides/vision/"
  },
  {
    group: "国内服务", provider: "月之暗面 Kimi", model: "kimi-k3.1-pro",
    base: "https://api.moonshot.cn/v1", direct: true,
    note: "填写 Kimi 开放平台的国内 API Key。",
    docs: "https://platform.kimi.com/docs/guide/use-kimi-vision-model"
  },
  {
    group: "国内服务", provider: "火山方舟（北京）", model: "doubao-seed-2-0-lite-260428",
    base: "https://ark.cn-beijing.volces.com/api/v3", direct: true,
    note: "先在方舟开通豆包 Seed 2.0 Lite。使用专属推理接入点时，可将下方模型名改为控制台的 ep-… ID。",
    docs: "https://docs.volcengine.com/docs/ark/model-list?lang=zh"
  },
  {
    group: "国际服务", provider: "阿里云百炼（新加坡）", model: "qwen3-vl-plus",
    base: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", direct: true,
    note: "使用新加坡地域的百炼 API Key。北京密钥请选北京预设。",
    docs: "https://help.aliyun.com/zh/model-studio/base-url"
  },
  {
    group: "国际服务", provider: "OpenAI", model: "gpt-4.1-mini",
    base: "https://api.openai.com/v1", direct: true,
    note: "填写 OpenAI API 项目的密钥，并确认账号已开通 API 计费。",
    docs: "https://developers.openai.com/api/docs/models/gpt-4.1-mini"
  },
  {
    group: "国际服务", provider: "Google Gemini", model: "gemini-3.6-flash",
    base: "https://generativelanguage.googleapis.com/v1beta/openai", direct: true,
    note: "使用 Gemini Developer API 密钥。已填入 Google 的 OpenAI 兼容地址。",
    docs: "https://ai.google.dev/gemini-api/docs/openai"
  },
  {
    group: "国际服务", provider: "Mistral AI", model: "mistral-small-2603",
    base: "https://api.mistral.ai/v1", direct: true,
    note: "填写 Mistral AI 平台密钥，此型号支持图像输入和文本输出。",
    docs: "https://docs.mistral.ai/models/mistral-small-4"
  },
  {
    group: "国际服务", provider: "OpenRouter", model: "openai/gpt-4o-mini",
    base: "https://openrouter.ai/api/v1", direct: true,
    note: "照片经 OpenRouter 路由到模型服务商。使用 OpenRouter 密钥。",
    docs: "https://openrouter.ai/openai/gpt-4o-mini"
  },
  {
    group: "国际服务", provider: "OpenRouter", model: "anthropic/claude-sonnet-4.6",
    base: "https://openrouter.ai/api/v1", direct: true,
    note: "通过 OpenRouter 调用 Claude。请填写 OpenRouter 的密钥。",
    docs: "https://openrouter.ai/anthropic/claude-sonnet-4.6"
  }
];
