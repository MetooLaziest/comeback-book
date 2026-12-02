# 为逆袭之书做贡献

首版围绕手机食迹展开。普通 HTTPS 静态托管即可运行完整的手机端。个人数据和密钥由手机上的 IndexedDB 保存。增加成长板块时，请保留食迹的摄入日期、确认流程和离线能力。

## 手机端代码

| 文件 | 职责 |
| --- | --- |
| `static/index.html`、`style.css`、`app.js` | 拍照入口、候选编辑、确认状态、档案、模型设置和历史图表 |
| `static/photo.js` | 校验图片、缩放、重新编码为 JPEG，用完释放临时图片地址 |
| `static/mobile-intake.js` | 根据参考日确定归属日期，执行离线解析或请求兼容的文字、视觉模型，校验候选 |
| `static/mobile-store.js` | IndexedDB 事务、确认幂等、按生效日取档案和统计连续记录 |
| `static/install.js`、`sw.js`、`manifest.webmanifest` | 安装入口与离线应用资源。新增必要静态文件时，同步更新缓存清单和版本 |

模型请求不读取历史餐食。图片候选必须带可检查的份量，遇到昏暗或无法判断的照片时应允许重拍或补充文字。测试请用虚构的餐食、身体资料和密钥。

## 测试

Node 版本建议 20 或更新。纯解析测试无需安装包。

```sh
node --test test-mobile-intake.cjs
```

IndexedDB、浏览器刷新恢复和 PWA 断网重开使用 Playwright。开发机安装 Google Chrome 和 Playwright 后运行下列命令。生产应用无需 Node 或 Playwright。

```sh
npm install --no-save --package-lock=false playwright
node --test test-mobile-store.cjs test-mobile-offline.cjs
```

要单独用 WebKit 核对 IndexedDB，先运行 `npx playwright install webkit`，再运行 `MEAL_QUEST_TEST_BROWSER=webkit node --test test-mobile-store.cjs`。手机验收应包括拍照或相册选图、预览前无上传、修改估算、重复确认、跨年补记、断网重开和窄屏表单。

## 可选的电脑手账

`python3 server.py` 在本机回环地址启动开发服务。默认首页仍是设备端 PWA。打开 [SQLite 兼容入口](http://127.0.0.1:8765/?storage=server) 可以使用已有的电脑数据库。这个入口提供文字和手工记账。为了保持视觉请求由设备持有，照片功能在默认手机模式使用。

电脑账本位于 `data/mealquest.sqlite3`，模型配置在 `data/settings.json`。停止服务后备份整个 `data/` 目录。电脑服务的测试使用 Python 3.10+ 标准库。

```sh
python3 -m unittest discover -v
```

## 本机 JSON 接口

请求中的日期使用 `YYYY-MM-DD`。POST 的正文是 JSON 对象，须带 `Content-Type: application/json`。下表用字段名描述对象形状。写入成功返回 `{"ok":true}`，预览成功返回候选。错误响应形如 `{"error":"请选择有效的日历日期"}`，客户端应检查 HTTP 状态并显示错误信息。

| 请求 | 输入 | 成功响应 |
| --- | --- | --- |
| `GET /api/day` | 查询参数 `date` | `{date,entries:[{id,date,label,kcal}],total_kcal,profile,streak}`，其中 `profile` 为 `{height_cm,weight_kg,age}` 或 `null` |
| `GET /api/history` | 查询参数 `end`、`days`（默认 30），如 `?end=2026-06-15&days=30` | `{days:[{date,total_kcal,count}],weights:[{date,weight_kg}]}`，其中 `count: 0` 表示当天缺少饮食记录 |
| `POST /api/profile` | `{date,height_cm,weight_kg,age}` | `{"ok":true}` |
| `POST /api/preview` | `{date,text}`，其中 `date` 为输入框选中的参考日 | `{items,source}`，来源为 `"local"` 或 `"llm"` |
| `POST /api/confirm` | `{request_id,items}`，一次确认使用一个请求标识，重试同次确认时沿用该标识 | `{"ok":true}` |
| `GET /api/settings` | 无 | `{base_url,model,has_key}` |
| `POST /api/settings` | `{base_url,model}`，可选 `api_key` | `{"ok":true}` |

`preview` 返回的 `items` 和 `confirm` 接收的 `items` 使用相同的候选结构。饮食候选包含 `kind`、`date`、`label` 和 `kcal`。资料候选包含 `kind`、`date` 以及此次提供的资料字段（`height_cm`、`weight_kg`、`age`）。例如，参考日为 2026-06-15 时，输入「昨天 苹果 95 kcal」的预览响应为

```json
{
  "items": [
    {"kind": "meal", "date": "2026-06-14", "label": "苹果", "kcal": 95}
  ],
  "source": "local"
}
```

输入「今天 体重 68 kg」时，相应的资料候选为 `{"kind":"profile","date":"2026-06-15","weight_kg":68}`。

日账本中，身高、体重和年龄分别取截至所选日最近一次明确提供的值，尚未填写的字段为 `null`。历史接口的 `weights` 只列出查询区间内实际填写体重的日期。绘图时用 `count` 区分缺记日和已记饮食的日期。相同 `request_id` 和相同候选重试只入账一次，修改候选后需要新的请求标识。

同一基地址下保存模型设置时，省略 `api_key` 会保留原密钥，显式传入空字符串会清除密钥。更换基地址时，如新服务需要密钥，请重新提供。

## 提交改动前核对

- **输入与日期**　用历史日期作为参考日，分别核对「今天」「昨天」和日期含混的描述。确定性快捷写法应能离线预览，含混日期应提示用户明确。
- **预览与入账**　生成候选后查看日账本，确认预览不会写入。再确认候选，并用同一请求标识重试，核对日期、条数和总量。
- **历史与图表**　准备两天饮食记录，中间留一天空白，再录入一次实测体重。检查缺记日、实测点与情景推演能否区分，并核对修改维持热量后的推演结果。
- **隐私**　用于复现的输入、截图、日志和示例配置都应使用虚构数据。数据库、真实体重记录、模型密钥以及可能含密钥的 `data/settings.json` 应留在本机。

说明改动时请一并附上复现步骤、相关测试命令和结果。若改动会影响日期含义、候选格式或既有手账，请说明旧数据和现有调用方会受到什么影响。

## 更新手机公开版

公开站点从 `gh-pages` 分支的根目录提供文件。将改动提交并推送到 `main` 后，在本地仓库根目录运行下列命令发布已提交的手机资源。

```sh
git subtree push --prefix=static origin gh-pages
```

部署完成后，重新打开[手机公开版](https://metoolaziest.github.io/comeback-book/)，检查首页、安装清单和离线重开。
