import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWarehouseAssessmentMessages,
  buildWarehouseContext,
  buildWarehouseHealthContext,
  getDefaultChatModel,
  sanitizeAiText,
} from '../src/ai.js';

test('AI answers are sanitized from markdown before returning to chat UI', () => {
  const text = sanitizeAiText(`
# Что хранится
- **Товар:** \`00:0001\`
- **Количество:** 1 шт.

1. *Рекомендация:* заполните вес.
`);

  assert.equal(text.includes('#'), false);
  assert.equal(text.includes('**'), false);
  assert.equal(text.includes('`'), false);
  assert.equal(text.includes('- '), false);
  assert.match(text, /Товар: 00:0001/);
  assert.match(text, /Количество: 1 шт\./);
  assert.match(text, /Рекомендация: заполните вес\./);
});

test('warehouse AI context aggregates quantities and shelf loads', () => {
  const context = buildWarehouseContext({
    shelves: [
      {
        id: 'shelf_1',
        name: 'Стеллаж 1',
        position: [0, 0, 0],
        rotation: 0,
        beamTiers: 2,
        levelHeight: 1.8,
        rackType: 'r1300',
        width: 3.5,
        depth: 1.2,
      },
    ],
    pallets: [{ id: 'pallet_1', name: 'Палета 1', shelfId: 'shelf_1', shelfLevel: 0, position: 0 }],
    items: [
      {
        id: 'item_1',
        name: '00:LOAD',
        description: '',
        weightKg: 10,
        palletId: 'pallet_1',
        layer: 0,
        position: 0,
      },
      {
        id: 'item_2',
        name: '00:LOAD',
        description: '',
        weightKg: 5,
        palletId: 'pallet_1',
        layer: 0,
        position: 1,
      },
      {
        id: 'item_3',
        name: '00:UNKNOWN',
        description: '',
        weightKg: 0,
        palletId: 'pallet_1',
        layer: 0,
        position: 2,
      },
    ],
  });

  assert.deepEqual(context.summary, { shelves: 1, pallets: 1, items: 3 });
  assert.deepEqual(context.itemsByName.find((item) => item.name === '00:LOAD'), {
    name: '00:LOAD',
    count: 2,
    totalWeightKg: 15,
    unknownWeightCount: 0,
  });
  assert.deepEqual(context.loads[0], {
    shelfId: 'shelf_1',
    shelfLevel: 0,
    weightKg: 15,
    unknownCount: 1,
  });
});

test('warehouse health context exposes audit signals for LLM assessment', () => {
  const context = buildWarehouseHealthContext(
    {
      shelves: [{ id: 'shelf_1', name: 'Стеллаж 1' }],
      pallets: [
        { id: 'pallet_1', shelfId: 'shelf_1' },
        { id: 'pallet_2', shelfId: 'shelf_1', condition: 'damaged' },
      ],
      boxes: [{ id: 'box_1', name: 'Box', condition: 'damaged' }],
      items: [
        { id: 'item_1', name: '', palletId: null, boxId: null, groundPosition: [1, 2], weightKg: 0 },
        { id: 'item_2', name: '00:PALLET', palletId: 'pallet_1', boxId: null, weightKg: 10 },
        { id: 'item_3', name: '00:BOX', palletId: null, boxId: 'box_1', weightKg: 2 },
        { id: 'item_4', name: '00:SHELF', palletId: null, boxId: null, shelfId: 'shelf_1', weightKg: 3 },
      ],
      floorZones: [
        { id: 'z1', kind: 'storage' },
        { id: 'z2', kind: 'free' },
      ],
    },
    [{ user_login: 'worker@example.com', action_type: 'add', target_type: 'item', target_name: '00:PALLET' }],
  );

  assert.deepEqual(context.warehouseHealth.zones, { total: 2, storage: 1, passages: 1 });
  assert.deepEqual(context.warehouseHealth.placement, {
    groundItems: 1,
    palletItems: 1,
    boxedItems: 1,
    shelfItems: 1,
    placedItems: 4,
    emptyPallets: 1,
  });
  assert.deepEqual(context.warehouseHealth.dataQuality, {
    itemsWithoutWeight: 1,
    unidentifiedItems: 1,
  });
  assert.deepEqual(context.warehouseHealth.damage, { damagedPallets: 1, damagedBoxes: 1 });
  assert.equal(context.warehouseHealth.recentEmployeeActions[0].user, 'worker@example.com');
});

test('warehouse assessment prompt asks for actionable non-markdown audit output', () => {
  const messages = buildWarehouseAssessmentMessages();

  assert.equal(messages.length, 1);
  assert.equal(messages[0].role, 'user');
  assert.match(messages[0].content, /Оцени текущее состояние склада/);
  assert.match(messages[0].content, /Быстрые улучшения/);
  assert.match(messages[0].content, /без Markdown-разметки/);
  assert.match(messages[0].content, /Что измерять/);
});

test('default AI model follows provider base URL and ignores deprecated model value', () => {
  const oldBaseUrl = process.env.OPENAI_BASE_URL;
  const oldModel = process.env.OPENAI_MODEL;
  const oldJustRouterKey = process.env.JUSTROUTER_API_KEY;
  const oldJustRouterModel = process.env.JUSTROUTER_MODEL;

  delete process.env.JUSTROUTER_API_KEY;
  delete process.env.JUSTROUTER_MODEL;
  process.env.OPENAI_BASE_URL = 'https://api.openai.com/v1';
  delete process.env.OPENAI_MODEL;
  assert.equal(getDefaultChatModel(), 'gpt-4o-mini');

  process.env.OPENAI_BASE_URL = 'https://api.minimax.chat/v1';
  delete process.env.OPENAI_MODEL;
  assert.equal(getDefaultChatModel(), 'MiniMax-M2.1-highspeed');

  process.env.OPENAI_MODEL = 'abab6.5s-chat';
  assert.equal(getDefaultChatModel(), 'MiniMax-M2.1-highspeed');

  process.env.JUSTROUTER_API_KEY = 'jr-test';
  assert.equal(getDefaultChatModel(), 'deepseek/deepseek-v4-flash');

  if (oldBaseUrl === undefined) delete process.env.OPENAI_BASE_URL;
  else process.env.OPENAI_BASE_URL = oldBaseUrl;
  if (oldModel === undefined) delete process.env.OPENAI_MODEL;
  else process.env.OPENAI_MODEL = oldModel;
  if (oldJustRouterKey === undefined) delete process.env.JUSTROUTER_API_KEY;
  else process.env.JUSTROUTER_API_KEY = oldJustRouterKey;
  if (oldJustRouterModel === undefined) delete process.env.JUSTROUTER_MODEL;
  else process.env.JUSTROUTER_MODEL = oldJustRouterModel;
});
