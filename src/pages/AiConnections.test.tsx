import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import AiConnections from './AiConnections';

vi.mock('@/store/authStore', async (importOriginal) => ({ ...await importOriginal<typeof import('@/store/authStore')>(), useAuthStore: (select: (state: unknown) => unknown) => select({
  token: 'test-account-session', user: { role: 'director', permissions: [], id: 11, companyId: 1, companyName: 'Тестовый склад' },
}) }));
const data = { endpoint:'http://localhost:3102/api/mcp', movementAccess:false,connections:[],calls:[] };
const json = (body: unknown, status=200) => new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json'}});
beforeEach(() => vi.stubGlobal('fetch',vi.fn().mockImplementation(async (input) => String(input).startsWith('/api/tasks') ? json({ tasks: [] }) : json(data))));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const view = (path='/ai-connections') => render(<MemoryRouter initialEntries={[path]}><AiConnections/></MemoryRouter>);

it('shows all target clients and disables unavailable movement scopes',async()=>{
  view();
  await screen.findByLabelText('Адрес MCP-сервера');
  for (const name of ['ChatGPT','Claude','OpenClaw','Hermes']) expect(screen.getByRole('button',{name})).toBeInTheDocument();
  expect(screen.getByRole('checkbox')).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Hermes'}));
  expect(screen.getByText(/mcp_servers:/)).toBeInTheDocument();
});

it('creates a read key without storing it in localStorage and can hide it',async()=>{
  const fetch = vi.mocked(window.fetch);
  fetch.mockImplementation(async (input) => String(input).endsWith('/keys')?json({token:'of_mcp_TEST_ONLY',id:'connection'}):json(data));
  const storage = vi.spyOn(Storage.prototype,'setItem');
  view(); await screen.findByLabelText('Адрес MCP-сервера');
  fireEvent.click(screen.getByRole('button',{name:'Создать ключ'}));
  expect(await screen.findByLabelText('Новый MCP ключ')).toHaveValue('of_mcp_TEST_ONLY');
  expect(fetch).toHaveBeenCalledWith('/api/ai-connections/keys',expect.objectContaining({body:JSON.stringify({name:'OpenClaw',scopes:'warehouse:read'})}));
  expect(storage).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Скрыть'}));
  expect(screen.queryByLabelText('Новый MCP ключ')).not.toBeInTheDocument();
  storage.mockRestore();
});

it('revokes a connection via its own endpoint',async()=>{
  const connection={id:'abc',name:'Claude',scopes:'warehouse:read',created_at:Date.now(),expires_at:Date.now()+60000,last_used_at:null,revoked:0};
  const fetch=vi.mocked(window.fetch);
  fetch.mockImplementation(async (input,init) => init?.method==='DELETE'?new Response(null,{status:204}):json({...data,connections:[connection]}));
  view(); await screen.findByRole('button',{name:'Отозвать'});
  fireEvent.click(screen.getByRole('button',{name:'Отозвать'}));
  await waitFor(()=>expect(fetch).toHaveBeenCalledWith('/api/ai-connections/abc',expect.objectContaining({method:'DELETE'})));
});

it('requires an explicit consent decision and shows the callback origin',async()=>{
  const fetch=vi.mocked(window.fetch);
  fetch.mockImplementation(async(input)=>String(input).endsWith('consent-preview')?json({ticket:'test',clientName:'Claude',callbackOrigin:'https://client.example',scopes:['warehouse:read']}):json(data));
  view('/ai-connections?client_id=test&state=test');
  expect(await screen.findByRole('button',{name:'Разрешить чтение'})).toBeInTheDocument();
  expect(screen.getByText('https://client.example')).toBeInTheDocument();
  expect(fetch.mock.calls.some(([path])=>path==='/api/ai-connections/consent')).toBe(false);
});
