/**
 * Chat Completions 方言的客户端。`OpenAIHttpClient` 带着 HTTP / SSE 引擎、重试、计量与
 * Chat 流的装配；方言只给请求体与请求头。
 *
 * 与框架自带 Chat 路径（如 `llamacpp`）的差别：历史里某个 assistant 消息带
 * `tool_calls` 却没有 `reasoning_content` 时，本方言不替它补一个占位值（如 "-"）。
 * 模型真实记录下来的推理照常回传；当前轮与历史推理的取舍规则与 Coo 的 Chat 路径相同。
 * 工具结果里的图片挪到紧随其后的 user 消息里（与 Coo Chat 路径的 `imagesAfterResults`
 * 一致），因为 Chat Completions 的 `role: "tool"` 行只带文本。
 */
import type { Logger, ModelSpec, ToolSchema } from 'cortico/core/types.ts';
import type { GenerateOptions } from 'cortico/core/generation.ts';
import { nullLogger } from 'cortico/core/util.ts';
import type { Request } from 'cortico/protocol/open-responses/index.ts';
import { OpenAIHttpClient } from 'cortico/providers/transport/chat.ts';
import {
  dropPastThinking,
  mapTools,
  renderMessagesWithMedia,
  type CompatMediaOptions,
} from 'cortico/providers/transport/history.ts';
import type { NativeChatMessage } from 'cortico/providers/transport/native-types.ts';

/**
 * 历史推理的取舍：`keepThinking` 开启时全部保留；关闭时丢掉最新用户消息之前的旧推理
 * （合成开场 `head` 除外），当前轮保留，因为工具调用往返需要同一轮的推理。
 */
export function historyForRequest(
  messages: NativeChatMessage[],
  keepThinking: boolean,
): NativeChatMessage[] {
  if (keepThinking) return messages;
  let start = messages.length - 1;
  while (start >= 0 && messages[start].role !== 'user') start--;
  const cut = Math.max(start, 0);
  return [...dropPastThinking(messages.slice(0, cut)), ...messages.slice(cut)];
}

export type PlainChatMessage = Record<string, unknown>;

/** 只装了图片、没有文字的工具结果在挪走图片后留下的占位文字（同 Coo Chat 路径）。 */
const IMAGE_RESULT = '[image]';

/**
 * 工具结果（`role: "tool"`）里的图片挪到紧跟在整组工具结果之后的一条 user 消息里。
 * Chat Completions 的 tool 行只带文本：原样发出去时，`image_url` 要么被拒，要么被上游
 * 当成文本丢掉。原工具结果的文字保留；只有图片的结果以 `[image]` 占位，图片按原顺序
 * 挂到组后的 user 消息。没有图片的工具结果与其它消息不动。
 */
export function imagesAfterResults(messages: readonly PlainChatMessage[]): PlainChatMessage[] {
  const out: PlainChatMessage[] = [];
  let images: PlainChatMessage[] = [];
  const flush = () => {
    if (images.length) out.push({ role: 'user', content: images });
    images = [];
  };
  for (const m of messages) {
    const isResult = m.role === 'tool';
    if (!isResult) flush();
    const parts = isResult && Array.isArray(m.content) ? (m.content as PlainChatMessage[]) : null;
    if (!parts?.some((p) => p.type === 'image_url')) {
      out.push(m);
      continue;
    }
    const text = parts.filter((p) => p.type === 'text').map((p) => String(p.text ?? '')).join('\n');
    out.push({ ...m, content: text || IMAGE_RESULT });
    images.push(...parts.filter((p) => p.type === 'image_url'));
  }
  flush();
  return out;
}

/**
 * 请求体：模型、消息、工具；采样参数只在端点条目给了时出现。
 * 没有任何位置会写入合成的 `reasoning_content`；它只会来自 `messages` 里的原始记录。
 */
export function buildPlainChatRequestBody(
  spec: ModelSpec,
  messages: NativeChatMessage[],
  tools?: ToolSchema[],
  media?: CompatMediaOptions,
  opts?: { keepThinking?: boolean },
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: spec.model,
    messages: imagesAfterResults(
      renderMessagesWithMedia(historyForRequest(messages, opts?.keepThinking === true), media, {
        keepReasoning: spec.thinking,
      }),
    ),
  };
  if (spec.thinking && spec.reasoningEffort) body.reasoning_effort = spec.reasoningEffort;
  if (spec.temperature !== undefined) body.temperature = spec.temperature;
  if (spec.maxTokens !== undefined) body.max_tokens = spec.maxTokens;
  const mapped = mapTools(tools);
  if (mapped) body.tools = mapped;
  return body;
}

/** 端点级协议选项（存在端点条目的 `options` 下）。 */
export interface PlainChatOptions {
  endpointPath?: string;
  extraHeaders?: Record<string, string>;
  extraBody?: Record<string, unknown>;
}

export class PlainChatProvider extends OpenAIHttpClient {
  private readonly apiKey?: string;
  private readonly media?: CompatMediaOptions;
  private readonly keepThinking: () => boolean;
  private readonly extraHeaders?: Record<string, string>;
  private readonly extraBody?: Record<string, unknown>;

  constructor(opts: {
    baseUrl: string;
    apiKey?: string;
    log?: Logger;
    media?: CompatMediaOptions;
    keepThinking?: () => boolean;
    endpointPath?: string;
    extraHeaders?: Record<string, string>;
    extraBody?: Record<string, unknown>;
  }) {
    super(opts.baseUrl, opts.log ?? nullLogger());
    this.apiKey = opts.apiKey;
    this.media = opts.media;
    this.keepThinking = opts.keepThinking ?? (() => true);
    this.extraHeaders = opts.extraHeaders;
    this.extraBody = opts.extraBody;
    if (opts.endpointPath) this.chatPath = opts.endpointPath;
  }

  protected buildBody(spec: ModelSpec, messages: NativeChatMessage[], tools?: ToolSchema[]): Record<string, unknown> {
    return buildPlainChatRequestBody(spec, messages, tools, this.media, {
      keepThinking: this.keepThinking(),
    });
  }

  protected override buildResponseBody(request: Request, options: GenerateOptions): Record<string, unknown> {
    return { ...super.buildResponseBody(request, options), ...this.extraBody };
  }

  protected headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      ...this.extraHeaders,
      ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
    };
  }
}
