/**
 * `GET /models` 的目录：拿到端点声明的模型清单，并记住每个模型的上下文窗口。
 * 字段按 OpenAI 兼容目录的常见写法读取（OpenRouter 风格会带 `context_length` 等），
 * 缺的字段就不填，由调用方按“未知”处理。
 */
import type { ListedModel } from 'cortico/providers/base.ts';

function positiveInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined;
}

export class ModelCatalog {
  private known = new Map<string, number | undefined>();
  constructor(
    private readonly endpoint: () => { baseUrl: string; headers: Record<string, string> },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async list(): Promise<ListedModel[]> {
    const { baseUrl, headers } = this.endpoint();
    const res = await this.fetchImpl(`${baseUrl.replace(/\/+$/, '')}/models`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`GET /models ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const json = (await res.json()) as {
      data?: Array<{
        id?: unknown;
        name?: unknown;
        context_length?: unknown;
        top_provider?: { max_completion_tokens?: unknown } | null;
        architecture?: { input_modalities?: unknown } | null;
      }>;
    };
    if (!Array.isArray(json.data)) throw new Error('GET /models returned no data array');
    const models: ListedModel[] = [];
    for (const row of json.data) {
      if (typeof row.id !== 'string') continue;
      const model: ListedModel = { id: row.id };
      if (typeof row.name === 'string' && row.name.trim()) model.displayName = row.name;
      const window = positiveInt(row.context_length);
      if (window) model.contextWindow = window;
      const maxOutput = positiveInt(row.top_provider?.max_completion_tokens);
      if (maxOutput) model.maxOutputTokens = maxOutput;
      const modalities = row.architecture?.input_modalities;
      if (Array.isArray(modalities)) model.inputImages = modalities.includes('image');
      this.known.set(row.id, window);
      models.push(model);
    }
    return models.sort((a, b) => a.id.localeCompare(b.id));
  }

  contextWindow(model: string): number | undefined {
    return this.known.get(model);
  }
}
