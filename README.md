# 横杠消失（cortico-provider-chat-plain）

一个 Coopanion / Cortico **模型供应商（provider）扩展**，中文名「横杠消失」，英文名 “Dash Gone”。
它走 OpenAI Chat Completions，但**不会**为缺少推理内容的工具调用伪造 `reasoning_content`。

## 它解决什么

桌宠（“大肥鱼”）收到外部事件时，有时整件事被读成“空”：事件帧只剩一个 `-`。

原因是 Coopanion 内置的 provider 在把历史发给模型前，会给“带 `tool_calls` 但没有推理”
的 assistant 消息补一段占位推理文本，值是 `-`（见 `cortico-provider-coo` 的
`SYNTHETIC_REASONING_TEXT` / `roundReasoning`，以及 Responses 路径的
`sendSyntheticReasoning`）。框架自己合成的 `external_event_frame` 工具调用偏偏没有推理，
于是模型看到一个只有 `-` 的“思考”，把事件读成空。

「横杠消失」就是为此做的 Chat Completions 方言（基于 Cortico 的 provider 模板）：

- 没有任何位置写入合成的 `reasoning_content`；该字段只来自真实历史记录。
- 模型真实记录的推理仍按 Coo Chat 路径的同一规则回传（`thinking` 与
  `context.keepPastThinking` 共同决定保留多久）。
- 支持拉取模型列表（`GET /models`，返回 `contextWindow` 等字段）；支持图片输入
  （端点勾选多模态后走框架媒体路径）。

## 安装与更新

1. 打开 Coopanion 的 **高级模式 → 模型供应商**。
2. 进入「扩展市场」→「手动安装」→「从本机目录安装」，
   选择本目录（例如 `D:\so well event\cortico-provider-chat-plain`）。
   安装前框架会做只读的清单校验；本目录以 `link:` 方式接入。
3. 重启 Coopanion（新代码需要重启才能加载）。已经装过 0.1.0 的只需重启后生效，
   不需要删除重装。

> 注意：Coopanion 0.2.28 的扩展管理**没有**「启用/停用」或「打开」开关。
> 扩展装好后即为已加载；不用时只能删除（正在被模型连接使用的供应商会被拦住），
> 安装和删除都需要重启。供应商的「设为当前」是选用，不是启用开关。

## 使用

1. 在「模型供应商」里**新建**一个端点（已保存端点的 `kind` 不能修改）：
   - 供应商类型：**横杠消失 / Dash Gone**（内部 id：`chat-plain`）
   - 基础地址：填你现有的代理地址，例如 `http://127.0.0.1:18900/v1`
   - 点「拉取模型」从端点选模型；选模型会自动带出上下文窗口
   - 模型、推理强度、温度等按原来的填
   - 密钥：如代理需要，按端点条目里的环境变量名提供
   - 「连接协议」里可选填：**端点路径**（默认 `/chat/completions`）、
     **附加请求头**、**附加请求体字段**
2. 保存后点「设为当前」。
3. 和桌宠对话，让它查看一次外部事件，确认事件正文不再变成 `-`。

## 已知边界（请先读）

- **只去掉伪造的 `-`，不改事件投递设计。** 如果你的模型仍把事件读成空，问题在
  Core 的投递文案（`deliveryLine()` 只发条数与日期，正文在工具回执里），那是
  Coopanion / Cortico 本体的问题，provider 扩展修不了。
- **有些上游要求工具调用前必须有推理。** DeepSeek 官方接口在输入中的工具调用缺少
  `reasoning_content` 时会返回 400（Cortico 的 `vendors.ts` 里对 deepseek 的注释说明了这一点，
  因此内置 provider 默认会补占位）。本扩展不补，所以如果你把请求直接打到会较真的上游，
  可能收到 400。走代理时是否较真取决于代理；若不接受，只能换成不较真的上游/代理。
- 本扩展不读取、不上传任何私有数据或 API 密钥；密钥只按框架约定在发请求时作为
  `Authorization` 头发给端点。

## 开发

```powershell
corepack pnpm install
corepack pnpm typecheck
corepack pnpm test
```

- `src/index.ts` — provider 模块（`id: "chat-plain"`，协议 `openai-chat`），协议选项与校验
- `src/catalog.ts` — `GET /models` 模型目录与上下文窗口
- `src/native.ts` — 请求体、历史推理取舍、请求头与附加字段
- `src/strings.ts` — 中英文界面文字
- `tests/provider.test.ts` — 覆盖：试挂载、无伪造 `reasoning_content`、真实推理保留、
  参数按需出现、模型目录、协议选项、清单与 `describe.json` 一致性

## 来源与许可

本扩展基于 Cortico / Coopanion 的官方 provider 模板
（`templates/extension/provider`）改写，原始模板以 MIT 许可发布，
Copyright (c) 2026 Phantivia。模型目录与协议选项的写法参考了框架自带的
`openai-responses-compat`。见 [LICENSE](./LICENSE)。

模板来源：<https://github.com/Pal-AI-Lab/Cortico/tree/main/templates/extension>
（经 jsDelivr 镜像读取：<https://cdn.jsdelivr.net/gh/Pal-AI-Lab/Cortico@main/templates/extension/>）。
