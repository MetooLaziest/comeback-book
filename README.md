# 逆袭之书

一本装在手机上的个人成长手账。首发板块 **食迹** 用镜头记录一餐。拍照或选图，补一句「米饭只吃了半碗」，视觉模型会给出食物、估算份量和千卡候选。核对日期、修改估算，再保存到这部手机。

普通聊天容易把不同日子的餐食混在一起。食迹把日期交给日历，把识别和估算交给模型。举例来说，参考日选在 1 月 1 日时，「昨晚」会落到上一年的 12 月 31 日。历史页展示已经确认的原始条目和每日合计。

<img src="docs/meal-quest.png" width="340" alt="逆袭之书手机首页，含拍照记餐、相册入口和虚构的连续记录">

## 装到手机

[在手机上打开逆袭之书](https://metoolaziest.github.io/comeback-book/)

这是适用于 iPhone 和 Android 的可安装 Web 应用（PWA）。将 **`static/` 目录中的全部文件** 放在一个 HTTPS 静态站点的同一目录，打开该目录的网址。可以放在域名根目录或项目子路径，无需构建、数据库服务器或公共模型密钥。

- **iPhone**　在 Safari 中打开站点，点分享菜单中的「添加到主屏幕」。如果出现「作为网页 App 打开」，启用后添加。
- **Android**　在 Chrome 中打开站点，从菜单选择「安装应用」或「添加到主屏幕」。
- 从主屏幕首次打开并联网加载后，应用会缓存界面。以后离线可以查看账本、手动记餐、使用带单位的快捷输入。识图和自由描述需要能连接到你配置的模型。

手机按站点地址保存数据。日常记录请使用同一 HTTPS 地址及同一安装入口。清理站点数据可能会删除账本和设置。[PWA 安装说明](https://web.dev/learn/pwa/installation)

## 用手机预览开发版

在项目目录运行以下命令，仅提供可以公开的静态应用文件。要求电脑和手机处于同一可信 Wi-Fi。

```sh
python3 -m http.server 8766 --bind 0.0.0.0 --directory static
```

在手机浏览器输入 `http://电脑局域网地址:8766/`。例如电脑地址为 `192.168.1.10` 时，手机打开 `http://192.168.1.10:8766/`。普通局域网 HTTP 适合用虚构数据预览界面。正式使用、配置真实密钥和验证安装离线能力，请用 HTTPS 站点。[Service Worker 的安全上下文要求](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)

## 第一次拍照记餐

1. 在冒险者档案填写起始身高、实测体重和年龄。每项资料从填写日期生效，之后可以输入「今天称重 68.5 公斤」更新。
2. 打开[模型设置](https://metoolaziest.github.io/comeback-book/#settings)，从国内或国际服务中选择视觉模型。应用填好接口地址和模型名，你只需输入该服务商的 API Key 并保存。使用其他兼容服务时选「自定义」，填写基地址和模型 ID，应用会补上 `/chat/completions`。
3. 在食迹选择记账日，拍照或从相册选择餐食照片。可以补充份量、用油和实际吃了多少。选择照片后先在手机预览。
4. 点击生成估算，核对模型列出的每项食物及数量描述、热量和日期，可以修改或移除候选。确认后才写入当日账本。
5. 不方便拍照时可输入「昨天 苹果 95 kcal」，也可以手动估算或根据包装上每 100 克的热量换算。不同日子的餐食分次输入，含混的日期需先明确。

## 餐食识别模型清单

**已有阿里云百炼北京地域的按量付费密钥？** 选「阿里云百炼（北京）· qwen3-vl-flash」即可开始。可用同一地域的密钥切换到 Plus。若使用业务空间专属域名，把基地址改为控制台的 OpenAI 兼容地址，例如 `https://{WorkspaceId}.cn-beijing.maas.aliyuncs.com/compatible-mode/v1`，将占位符换成真实业务空间 ID。各地域及计费方案需要配套的密钥与地址。[百炼视觉接口](https://help.aliyun.com/zh/model-studio/qwen-vl-compatible-with-openai) · [百炼地址与地域](https://help.aliyun.com/zh/model-studio/base-url)

| 服务入口 | 可选模型 ID | 自动填入的基地址 |
| --- | --- | --- |
| 国内 · [阿里云百炼北京](https://help.aliyun.com/zh/model-studio/qwen-vl-compatible-with-openai) | `qwen3-vl-flash`、`qwen3-vl-plus` | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| 国内 · [DeepSeek](https://api-docs.deepseek.com/guides/vision/) | `deepseek-flash` | `https://api.deepseek.com` |
| 国内 · [月之暗面 Kimi](https://platform.kimi.com/docs/guide/use-kimi-vision-model) | `kimi-k3.1-pro` | `https://api.moonshot.cn/v1` |
| 国内 · [火山方舟北京](https://docs.volcengine.com/docs/ark/model-list?lang=zh) | `doubao-seed-2-0-lite-260428` | `https://ark.cn-beijing.volces.com/api/v3` |
| 国际 · [阿里云百炼新加坡](https://help.aliyun.com/zh/model-studio/base-url) | `qwen3-vl-plus` | `https://dashscope-intl.aliyuncs.com/compatible-mode/v1` |
| 国际 · [OpenAI](https://developers.openai.com/api/docs/models/gpt-4.1-mini) | `gpt-4.1-mini` | `https://api.openai.com/v1` |
| 国际 · [Google Gemini](https://ai.google.dev/gemini-api/docs/models/gemini-3.6-flash) | `gemini-3.6-flash` | `https://generativelanguage.googleapis.com/v1beta/openai` |
| 国际 · [Mistral AI](https://docs.mistral.ai/models/mistral-small-4) | `mistral-small-2603` | `https://api.mistral.ai/v1` |
| 国际 · OpenRouter | [`openai/gpt-4o-mini`](https://openrouter.ai/openai/gpt-4o-mini)、[`anthropic/claude-sonnet-4.6`](https://openrouter.ai/anthropic/claude-sonnet-4.6) | `https://openrouter.ai/api/v1` |

2026-12-02 核对了官方图像输入文档，并以食迹公开站点为来源，对表中的共享端点发送了无密钥的浏览器跨域预检。上述端点均允许携带授权头发起 POST。预检不调用模型，真实识图还取决于账号权限、余额、服务地区和所选型号。通过 OpenRouter 调用 GPT 或 Claude 时使用 OpenRouter 的密钥。

**其他兼容服务**可通过「自定义」填写。图片请求使用 OpenAI Chat Completions 的 `image_url` 和内嵌 JPEG。智谱、硅基流动的官方接口在本次检查中未通过食迹所需的带授权头预检，因此未列入手机直连预设。若自建网关，需同时处理图片格式和跨域授权头。手机中的 `localhost` 指向手机本身。[浏览器授权头规则](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Access-Control-Allow-Headers)

新增模型或复核服务商端点时，可按开发者指南重现跨域预检，并验证密钥切换、拍照确认和离线设置。[维护餐食视觉模型预设](CONTRIBUTING.md#维护餐食视觉模型预设)

## 历史、连续记录和体重情景

给某一天确认第一笔饮食记录，就能完成当天的怪兽挑战。连续天数从所选日期往前数，补记一餐后会重新计算。回到任何一天，都能查看当天的饮食明细和当时生效的档案。

历史页区分缺记与零热量，单独展示实际称重。在可选情景中输入假设的每日维持热量，曲线用区间内的实测体重作起点，仅累加有记录日的摄入差额，按 7700 kcal/kg 作简单换算。确认记录日已记全全天饮食后，还可查看同样的日均摄入延续 7 天的假设变化。漏掉一顿饭就会改变结果，水分、活动和代谢变化也会影响实际体重。此图只演示假设，不预测具体体型。[NIDDK 体重模型研究](https://www.niddk.nih.gov/research-funding/at-niddk/labs-branches/laboratory-biological-modeling/integrative-physiology-section/research/body-weight-planner)

## 数据与隐私

- 手机账本、档案和模型配置保存在此站点的 IndexedDB。不同设备、浏览器、网址和端口可以对应不同账本。首版没有跨设备同步。
- 拍照或选图后在设备内缩放并重新编码为 JPEG。只有主动发起估算时，才将压缩图片、本次说明和归属日期发给用户配置的模型服务。手机账本不保存照片；相册原件由手机管理。
- 密钥保存在当前浏览器的站点存储中。模型设置仅显示是否已有密钥，更换服务地址须重新填写。托管页面的代码能访问同源存储，请选择自己信任的托管方。
- 可选的电脑 SQLite 模式供本机已有手账和开发验证使用。手机模式直接读写设备中的账本，两种存储各自独立。

## 后续板块

学习阅读、服装搭配和面部肌肉控制是后续方向。穿搭板块计划用照片对比风格变化并提供建议。这一版集中做好食迹从拍照到回看的完整流程。

开发、测试与兼容接口见 [贡献指南](CONTRIBUTING.md)。项目采用 [MIT 许可证](LICENSE)。
