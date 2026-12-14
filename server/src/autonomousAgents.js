import { getWarehouseState } from './warehouse.js';
import { openaiChat, getOpenAiApiKey, getDefaultChatModel } from './ai.js';
import fetch from 'node-fetch';
import {
  initOpenClawMemory,
  recallOpenClawMemory,
  rememberOpenClawMemory,
} from './openclawMemory.js';

export function initAgentSchema(db) {
  initOpenClawMemory();
  db.exec(`
    CREATE TABLE IF NOT EXISTS autonomous_agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      role TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'idle',
      last_run_at INTEGER,
      config TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS agent_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agent_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', -- pending, in_progress, completed, failed
      progress INTEGER DEFAULT 0,
      result TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (agent_id) REFERENCES autonomous_agents(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS agent_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agent_id TEXT NOT NULL,
      message TEXT NOT NULL,
      level TEXT DEFAULT 'info',
      timestamp INTEGER NOT NULL,
      FOREIGN KEY (agent_id) REFERENCES autonomous_agents(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS agent_chats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agent_id TEXT NOT NULL,
      role TEXT NOT NULL, -- user, assistant
      content TEXT NOT NULL,
      timestamp INTEGER NOT NULL,
      FOREIGN KEY (agent_id) REFERENCES autonomous_agents(id) ON DELETE CASCADE
    );
  `);

  // Seed initial agents if not exists
  const count = db.prepare('SELECT COUNT(*) as c FROM autonomous_agents').get().c;
  if (count === 0) {
    const defaultModel = getDefaultChatModel();
    db.prepare('INSERT INTO autonomous_agents (id, name, role, config) VALUES (?, ?, ?, ?)').run(
      'ceo',
      'СЕО (Директор склада)',
      'ceo',
      JSON.stringify({ model: defaultModel, interval_ms: 3600000 })
    );
    db.prepare('INSERT INTO autonomous_agents (id, name, role, config) VALUES (?, ?, ?, ?)').run(
      'sales',
      'Агент Продажник',
      'sales',
      JSON.stringify({ model: defaultModel, interval_ms: 3600000 })
    );
    db.prepare('INSERT INTO autonomous_agents (id, name, role, config) VALUES (?, ?, ?, ?)').run(
      'openclaw',
      'Агент OpenFactory',
      'manager',
      JSON.stringify({ model: defaultModel, interval_ms: 1800000 })
    );
  }

  // Update existing agents if they have the old gpt-4o-mini model hardcoded
  const defaultModel = getDefaultChatModel();
  const agents = db.prepare('SELECT id, config FROM autonomous_agents').all();
  for (const agent of agents) {
    try {
      const config = JSON.parse(agent.config);
      if (['gpt-4o-mini', 'MiniMax-M2.1-highspeed', 'abab6.5s-chat'].includes(config.model)) {
        config.model = defaultModel;
        db.prepare('UPDATE autonomous_agents SET config = ? WHERE id = ?').run(JSON.stringify(config), agent.id);
      }
    } catch (e) {
      // ignore parse errors
    }
  }
}

/**
 * Поиск в Google через внешний API
 */
async function searchGoogle(query) {
  const apiKey = process.env.SEARCH_API_KEY;
  const url = process.env.SEARCH_API_URL;
  if (!apiKey || !url) return 'Поиск не настроен';
  
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': apiKey
      },
      body: JSON.stringify({ query, size: 5, prepare_rag_chunks: true })
    });
    if (!res.ok) return `Ошибка поиска: ${res.status}`;
    return await res.json();
  } catch (e) {
    return `Ошибка сети при поиске: ${e.message}`;
  }
}

/**
 * Логика СЕО: Анализ состояния склада
 */
async function runCeoCycle(db, agent) {
  const apiKey = getOpenAiApiKey();
  if (!apiKey) return;

  const state = getWarehouseState(db, 1);
  if (!state) return;
  const context = JSON.stringify(state);

  const prompt = `Ты — СЕО (Директор склада). Твоя задача: вести учет, анализировать состояние склада и предлагать эргономичные улучшения.
Текущее состояние склада (JSON): ${context}

Проанализируй:
1. Заполненность стеллажей.
2. Эргономику расположения (тяжелые товары внизу, часто используемые ближе).
3. Общее состояние.

Если видишь проблемы — создай задачу для исправления.
Отвечай кратко. Если всё ок, просто напиши "Склад в порядке".`;

  const messages = [{ role: 'user', content: prompt }];
  const agentConfig = JSON.parse(agent.config || '{}');
  const out = await openaiChat({ apiKey, model: agentConfig.model || getDefaultChatModel(), messages, warehouseContext: {} });
  
  const timestamp = Date.now();
  db.prepare('INSERT INTO agent_logs (agent_id, message, timestamp) VALUES (?, ?, ?)').run(
    'ceo',
    `Цикл анализа завершен: ${out.text.slice(0, 200)}`,
    timestamp
  );
  
  db.prepare("UPDATE autonomous_agents SET last_run_at = ?, status = 'idle' WHERE id = 'ceo'").run(timestamp);
}

/**
 * Логика Продажника: Поиск каналов и фин-модели
 */
async function runSalesCycle(db, agent) {
  const apiKey = getOpenAiApiKey();
  if (!apiKey) return;

  const state = getWarehouseState(db, 1);
  if (!state) return;
  const items = state.items.map((i) => i.name).join(', ');

  // 1. Ищем в Google
  const searchQuery = `кому продать оптом ${items} или где купить дешевле`;
  const searchResults = await searchGoogle(searchQuery);
  
  const prompt = `Ты — Агент Продажник. Твоя цель: искать каналы продаж, составлять фин-модели и воронки продаж.
На складе сейчас: ${items}
Результаты поиска в сети: ${JSON.stringify(searchResults)}

Сформируй краткий отчет для СЕО:
1. Потенциальные каналы сбыта.
2. Предложение по цене или закупке.
3. План воронки продаж.

Отправь этот отчет СЕО.`;

  const messages = [{ role: 'user', content: prompt }];
  const agentConfig = JSON.parse(agent.config || '{}');
  const out = await openaiChat({ apiKey, model: agentConfig.model || getDefaultChatModel(), messages, warehouseContext: {} });
  
  const timestamp = Date.now();
  // Сохраняем отчет как лог или сообщение в чат
  db.prepare('INSERT INTO agent_chats (agent_id, role, content, timestamp) VALUES (?, ?, ?, ?)').run(
    'sales',
    'assistant',
    out.text,
    timestamp
  );

  db.prepare('INSERT INTO agent_tasks (agent_id, title, description, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    'sales',
    'Анализ рынка',
    `Поиск покупателей для: ${items.slice(0, 50)}...`,
    'completed',
    timestamp,
    timestamp
  );

  db.prepare("UPDATE autonomous_agents SET last_run_at = ?, status = 'idle' WHERE id = 'sales'").run(timestamp);
}

/**
 * Запуск циклов агентов
 */
export async function tickAgents(db) {
  const now = Date.now();
  const agents = db.prepare('SELECT * FROM autonomous_agents').all();

  for (const agent of agents) {
    const config = JSON.parse(agent.config);
    const lastRun = agent.last_run_at || 0;

    if (now - lastRun > config.interval_ms) {
      db.prepare("UPDATE autonomous_agents SET status = 'working' WHERE id = ?").run(agent.id);

      if (agent.id === 'ceo') runAgentCycle(db, agent, runCeoCycle);
      if (agent.id === 'sales') runAgentCycle(db, agent, runSalesCycle);
      if (agent.id === 'openclaw') runAgentCycle(db, agent, runOpenClawCycle);
    }
  }
}

function runAgentCycle(db, agent, runner) {
  runner(db, agent).catch((e) => {
    const timestamp = Date.now();
    const msg = e instanceof Error ? e.message : String(e || 'Unknown agent error');
    console.error(e);
    db.prepare('INSERT INTO agent_logs (agent_id, message, level, timestamp) VALUES (?, ?, ?, ?)').run(
      agent.id,
      `Ошибка агента: ${msg.slice(0, 500)}`,
      'error',
      timestamp,
    );
    db.prepare("UPDATE autonomous_agents SET last_run_at = ?, status = 'idle' WHERE id = ?").run(
      timestamp,
      agent.id,
    );
  });
}

/**
 * Логика агента OpenFactory: универсальный агент-помощник
 */
async function runOpenClawCycle(db, agent) {
  const apiKey = getOpenAiApiKey();
  if (!apiKey) return;

  const state = getWarehouseState(db, 1);
  if (!state) return;
  const context = JSON.stringify(state);
  const memoryContext = recallOpenClawMemory('warehouse blockers recent tasks OpenFactory OpenClaw', { maxChars: 3200 });

  const prompt = `Ты — агент OpenFactory, универсальный ИИ-ассистент склада. Никогда не называй себя OpenClaw. Не выводи <think>, reasoning, размышления или внутренний ход мыслей. Твоя задача: помогать в управлении, отвечать на вопросы и координировать действия.
${memoryContext ? `\nПамять агента:\n${memoryContext}\n` : ''}
Текущее состояние склада (JSON): ${context}

Проверь последние логи и задачи. Если есть затыки — предложи решение.
Отвечай кратко.`;

  const messages = [{ role: 'user', content: prompt }];
  const agentConfig = JSON.parse(agent.config || '{}');
  const out = await openaiChat({ apiKey, model: agentConfig.model || getDefaultChatModel(), messages, warehouseContext: {} });
  
  const timestamp = Date.now();
  db.prepare('INSERT INTO agent_logs (agent_id, message, timestamp) VALUES (?, ?, ?)').run(
    'openclaw',
    `OpenFactory cycle: ${out.text.slice(0, 200)}`,
    timestamp
  );
  rememberOpenClawMemory({
    kind: 'agent-cycle',
    title: `OpenFactory cycle ${new Date(timestamp).toISOString()}`,
    agent: 'openclaw',
    sourceRef: `agent-cycle:${timestamp}`,
    content: `Prompt summary: warehouse audit cycle\n\nAnswer:\n${out.text}`,
    metadata: { timestamp },
  });
  
  db.prepare("UPDATE autonomous_agents SET last_run_at = ?, status = 'idle' WHERE id = 'openclaw'").run(timestamp);
}


/**
 * Запуск циклической проверки агентов
 */
export function startAgents(db) {
  // Проверяем сразу при старте
  tickAgents(db).catch(console.error);
  // И затем каждые 5 минут
  return setInterval(() => tickAgents(db).catch(console.error), 300000);
}

/**
 * API функции для фронтенда
 */
export function getAgentsData(db) {
  const agents = db.prepare('SELECT * FROM autonomous_agents').all();
  const tasks = db.prepare('SELECT * FROM agent_tasks ORDER BY created_at DESC LIMIT 20').all();
  return {
    agents: agents.map(a => ({ ...a, config: JSON.parse(a.config) })),
    tasks
  };
}

export function getAgentChat(db, agentId) {
  return db.prepare('SELECT * FROM agent_chats WHERE agent_id = ? ORDER BY timestamp ASC').all(agentId);
}

export function addAgentChatMessage(db, agentId, role, content) {
  const timestamp = Date.now();
  db.prepare('INSERT INTO agent_chats (agent_id, role, content, timestamp) VALUES (?, ?, ?, ?)').run(
    agentId,
    role,
    content,
    timestamp
  );
  if (agentId === 'openclaw') {
    rememberOpenClawMemory({
      kind: 'agent-chat',
      title: `OpenClaw ${role} ${new Date(timestamp).toISOString()}`,
      agent: 'openclaw',
      sourceRef: `agent-chat:${timestamp}:${role}`,
      content,
      metadata: { role, timestamp },
    });
  }
  return { id: agentId, role, content, timestamp };
}
