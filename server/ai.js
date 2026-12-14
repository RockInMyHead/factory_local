import fetch from 'node-fetch';
import { HttpsProxyAgent } from 'https-proxy-agent';

/**
 * Ключ только из окружения (см. server/.env.example).
 */
export function getOpenAiApiKey() {
  return process.env.JUSTROUTER_API_KEY?.trim() || process.env.MINIMAX_API_KEY?.trim() || process.env.OPENAI_API_KEY?.trim() || '';
}

/** База для /chat/completions: OpenAI или MiniMax (OPENAI-совместимый). */
export function getOpenAiBaseUrl() {
  const b = process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1';
  return b.replace(/\/$/, '');
}

export function getDefaultChatModel() {
  if (process.env.JUSTROUTER_API_KEY?.trim() || getOpenAiBaseUrl().toLowerCase().includes('justrouter')) {
    return process.env.JUSTROUTER_MODEL?.trim() || 'deepseek/deepseek-v4-flash';
  }
  const baseUrl = getOpenAiBaseUrl().toLowerCase();
  const envModel = process.env.OPENAI_MODEL?.trim() || '';
  const fallback = baseUrl.includes('minimax') ? 'MiniMax-M2.1-highspeed' : 'gpt-4o-mini';
  if (!envModel) return fallback;
  if (envModel === 'abab6.5s-chat') return fallback;
  return envModel;
}

export function getDefaultOcrModel() {
  return process.env.JUSTROUTER_OCR_MODEL?.trim() || process.env.OPENAI_OCR_MODEL?.trim() || 'gpt-4o-mini';
}

export function getDefaultSpeechModel() {
  return process.env.JUSTROUTER_STT_MODEL?.trim() || process.env.OPENAI_STT_MODEL?.trim() || 'whisper-1';
}

function isJustRouterProvider() {
  return Boolean(process.env.JUSTROUTER_API_KEY?.trim()) || getOpenAiBaseUrl().toLowerCase().includes('justrouter');
}

export function sanitizeAiText(raw) {
  return String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/^\s*(?:Мысли|Размышления|Reasoning|Thinking)\s*:[\s\S]*?(?=\n\s*(?:Ответ|Answer)\s*:|\n{2,}|$)/i, '')
    .replace(/^\s*(?:Ответ|Answer)\s*:\s*/i, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-*]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .trim();
}

export function buildProxyAgent() {
  const use =
    process.env.AI_USE_PROXY === '1' ||
    process.env.AI_USE_PROXY?.toLowerCase() === 'true';
  if (!use) return null;
  const host = process.env.AI_PROXY_HOST?.trim();
  const port = process.env.AI_PROXY_PORT?.trim();
  if (!host || !port) return null;
  const user = process.env.AI_PROXY_USER?.trim() || '';
  const pass = process.env.AI_PROXY_PASS?.trim() || '';
  const auth = user && pass ? `${encodeURIComponent(user)}:${encodeURIComponent(pass)}@` : '';
  const url = `http://${auth}${host}:${port}`;
  return new HttpsProxyAgent(url);
}

function buildWarehouseDirectorSystemPrompt() {
  return [
    'Ты — ИИ-директор склада (WMS).',
    'Отвечай по-русски, кратко и по делу, с конкретикой.',
    'Если спрашивают "где находится товар" — укажи: стеллаж, палета, ярус, слот в ряду, слой, а также id товара.',
    'Если спрашивают "сколько" — считай количество по имени товара (точное совпадение) и также покажи ближайшие похожие названия.',
    'Нагрузка: используй вес (weightKg) товаров. Если weightKg=0, считай что вес неизвестен и скажи, что нужно заполнить веса.',
    'Если данных недостаточно — задай 1 уточняющий вопрос и предложи варианты.',
    'Не используй Markdown-разметку: без **, без #, без backticks `, без markdown-списков. Пиши обычным текстом.',
    'Ты также видишь историю действий сотрудников склада: кто и когда добавлял/убирал палеты, коробки и товары.',
    'Если тебя спрашивают о том, что делали сотрудники — посмотри в историю действий и расскажи.',
  ].join('\n');
}

export function buildWarehouseContext(state) {
  // state: { shelves, pallets, items }
  const shelvesById = new Map(state.shelves.map((s) => [s.id, s]));
  const palletsById = new Map(state.pallets.map((p) => [p.id, p]));

  const locations = state.items.map((it) => {
    const p = palletsById.get(it.palletId);
    const s = p ? shelvesById.get(p.shelfId) : null;
    return {
      id: it.id,
      name: it.name,
      description: it.description,
      weightKg: Number(it.weightKg || 0),
      shelf: s ? { id: s.id, name: s.name } : null,
      pallet: p
        ? {
            id: p.id,
            name: p.name,
            shelfLevel: p.shelfLevel,
            slot: p.position,
          }
        : null,
      layer: it.layer,
      positionInLayer: it.position,
    };
  });

  // агрегаты по имени
  const byName = new Map();
  for (const it of state.items) {
    const k = String(it.name || '').trim();
    if (!k) continue;
    const cur = byName.get(k) || { name: k, count: 0, totalWeightKg: 0, unknownWeightCount: 0 };
    cur.count += 1;
    const w = Number(it.weightKg || 0);
    if (w > 0) cur.totalWeightKg += w;
    else cur.unknownWeightCount += 1;
    byName.set(k, cur);
  }

  // нагрузка по ярусам стеллажей
  const loadByShelfLevel = new Map(); // key: `${shelfId}:${level}`
  for (const it of state.items) {
    const p = palletsById.get(it.palletId);
    if (!p) continue;
    const key = `${p.shelfId}:${p.shelfLevel}`;
    const cur = loadByShelfLevel.get(key) || { shelfId: p.shelfId, shelfLevel: p.shelfLevel, weightKg: 0, unknownCount: 0 };
    const w = Number(it.weightKg || 0);
    if (w > 0) cur.weightKg += w;
    else cur.unknownCount += 1;
    loadByShelfLevel.set(key, cur);
  }

  return {
    summary: {
      shelves: state.shelves.length,
      pallets: state.pallets.length,
      items: state.items.length,
    },
    itemsByName: Array.from(byName.values()).sort((a, b) => b.count - a.count).slice(0, 80),
    loads: Array.from(loadByShelfLevel.values()).slice(0, 200),
    locations: locations.slice(0, 600), // ограничение размера контекста
  };
}

export function buildWarehouseHealthContext(state, employeeActions = []) {
  const safeState = state || { shelves: [], pallets: [], boxes: [], items: [], floorZones: [] };
  const base = buildWarehouseContext(safeState);
  const floorZones = Array.isArray(safeState.floorZones) ? safeState.floorZones : [];
  const storageZones = floorZones.filter((z) => z.kind === 'storage');
  const passageZones = floorZones.filter((z) => z.kind === 'free');
  const groundItems = safeState.items.filter((it) => !it.palletId && !it.boxId && Array.isArray(it.groundPosition));
  const palletItems = safeState.items.filter((it) => it.palletId);
  const boxedItems = safeState.items.filter((it) => it.boxId);
  const shelfItems = safeState.items.filter((it) => !it.palletId && !it.boxId && it.shelfId);
  const placedItems = safeState.items.filter((it) => it.palletId || it.boxId || it.shelfId || Array.isArray(it.groundPosition));
  const itemsWithoutWeight = safeState.items.filter((it) => Number(it.weightKg || 0) <= 0);
  const damagedPallets = safeState.pallets.filter((p) => p.condition === 'damaged');
  const damagedBoxes = safeState.boxes.filter((b) => b.condition === 'damaged');
  const emptyPallets = safeState.pallets.filter((p) => !safeState.items.some((it) => it.palletId === p.id));
  const unidentifiedItems = safeState.items.filter((it) => !String(it.name || '').trim());

  return {
    ...base,
    warehouseHealth: {
      zones: {
        total: floorZones.length,
        storage: storageZones.length,
        passages: passageZones.length,
      },
      placement: {
        groundItems: groundItems.length,
        palletItems: palletItems.length,
        boxedItems: boxedItems.length,
        shelfItems: shelfItems.length,
        placedItems: placedItems.length,
        emptyPallets: emptyPallets.length,
      },
      dataQuality: {
        itemsWithoutWeight: itemsWithoutWeight.length,
        unidentifiedItems: unidentifiedItems.length,
      },
      damage: {
        damagedPallets: damagedPallets.length,
        damagedBoxes: damagedBoxes.length,
      },
      recentEmployeeActions: employeeActions.slice(0, 30).map((a) => ({
        user: a.user_login || a.user,
        action: a.action_type || a.action,
        target: a.target_type || a.target,
        name: a.target_name || a.name,
        time: a.created_at || a.time,
        details: a.details || '',
      })),
    },
  };
}

export function buildWarehouseAssessmentMessages() {
  return [
    {
      role: 'user',
      content: [
        'Оцени текущее состояние склада как WMS-аудитор.',
        'Найди риски и узкие места: размещение товаров, зоны хранения и проходы, заполненность, товары без веса, повреждённые палеты или коробки, качество данных, действия сотрудников.',
        'Дай практичные варианты улучшения.',
        'Формат ответа без Markdown-разметки, без **, без #, без backticks и без markdown-списков.',
        'Структура ответа:',
        'Оценка: число от 0 до 100 и короткое объяснение.',
        'Критичные проблемы: 2-5 пунктов обычным текстом.',
        'Быстрые улучшения: 3-6 действий, которые можно сделать сегодня.',
        'План на неделю: 3-6 действий.',
        'Что измерять: 3-5 метрик.',
        'Если данных мало, прямо скажи какие поля нужно заполнить.',
      ].join('\n'),
    },
  ];
}

export async function assessWarehouseWithLlm({ apiKey, model, warehouseContext }) {
  const out = await openaiChat({
    apiKey,
    model,
    messages: buildWarehouseAssessmentMessages(),
    warehouseContext,
  });
  return { assessment: out.text, raw: out.raw };
}

export async function openaiChat({ apiKey, model, messages, warehouseContext }) {
  const systemPrompt = [
    buildWarehouseDirectorSystemPrompt(),
    `Контекст склада (JSON):\n${JSON.stringify(warehouseContext)}`,
  ].join('\n\n');

  if (isJustRouterProvider()) {
    const content = [
      systemPrompt,
      ...messages.map((m) => `${m.role === 'assistant' ? 'Ассистент' : 'Пользователь'}: ${String(m.content || '')}`),
    ].join('\n\n');
    const agent = buildProxyAgent();
    const res = await fetch('https://justrouter.ru/api/v1/chat', {
      method: 'POST',
      headers: {
        'X-Api-Key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model_id: model || getDefaultChatModel(),
        content,
      }),
      ...(agent ? { agent } : {}),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || data?.message || `JustRouter error HTTP ${res.status}`;
      throw new Error(msg);
    }
    const rawText =
      data?.content ??
      data?.response ??
      data?.text ??
      data?.reply ??
      data?.answer ??
      data?.message?.content ??
      data?.choices?.[0]?.message?.content ??
      data?.choices?.[0]?.text ??
      '';
    return { text: sanitizeAiText(rawText), raw: data };
  }

  const body = {
    model,
    messages: [
      { role: 'system', content: systemPrompt },
      ...messages.map((m) => ({
        role: m.role,
        content: String(m.content || ''),
      })),
    ],
    temperature: 0.2,
  };

  const agent = buildProxyAgent();
  const url = `${getOpenAiBaseUrl()}/chat/completions`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    ...(agent ? { agent } : {}),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || `OpenAI error HTTP ${res.status}`;
    throw new Error(msg);
  }

  const text = sanitizeAiText(data.choices?.[0]?.message?.content ?? '');
  return { text, raw: data };
}

function normalizeProviderText(data) {
  return sanitizeAiText(
    data?.text ??
      data?.content ??
      data?.response ??
      data?.reply ??
      data?.answer ??
      data?.transcript ??
      data?.transcription ??
      data?.message?.content ??
      data?.choices?.[0]?.message?.content ??
      data?.choices?.[0]?.text ??
      '',
  );
}

async function callJustRouterJson({ url, apiKey, payload }) {
  const agent = buildProxyAgent();
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'X-Api-Key': apiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    ...(agent ? { agent } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || `JustRouter error HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data;
}

export async function extractDocumentTextWithProvider({ apiKey, fileName, mimeType, base64 }) {
  if (!apiKey) throw new Error('Нет ключа LLM-провайдера');
  const url = (process.env.JUSTROUTER_OCR_URL || 'https://justrouter.ru/api/v1/ocr').trim();
  const data = await callJustRouterJson({
    url,
    apiKey,
    payload: {
      model_id: getDefaultOcrModel(),
      file_name: fileName,
      mime_type: mimeType,
      file_base64: base64,
      instruction: 'Извлеки текст из документа. Верни только распознанный текст без Markdown.',
    },
  });
  return normalizeProviderText(data);
}

export async function transcribeAudioWithProvider({ apiKey, fileName, mimeType, base64 }) {
  if (!apiKey) throw new Error('Нет ключа LLM-провайдера');
  const url = (process.env.JUSTROUTER_STT_URL || 'https://justrouter.ru/api/v1/audio/transcriptions').trim();
  const data = await callJustRouterJson({
    url,
    apiKey,
    payload: {
      model_id: getDefaultSpeechModel(),
      file_name: fileName,
      mime_type: mimeType,
      audio_base64: base64,
      language: 'ru',
    },
  });
  return normalizeProviderText(data);
}
