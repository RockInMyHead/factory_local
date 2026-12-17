import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { OneCCatalogModal } from './OneCCatalogModal';
const products=Array.from({length:150},(_,i)=>({id:`id-${i}`,name:`Товар ${String(i).padStart(3,'0')}`,code:i===149?'000000562  ':String(i),article:`ART-${i}`,quantity:i===149?263:undefined,barcodes:[]}));
vi.mock('@/lib/oneC', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/oneC')>(),
  fetchOneCCatalog: vi.fn(async () => ({ enabled: true, products })),
}));
vi.mock('@/store/authStore',()=>({useAuthStore:Object.assign((select:any)=>select({token:'test'}),{getState:()=>({token:'test'})})}));
vi.mock('@/lib/barcodePrint',()=>({printBarcodeLabels:vi.fn()}));
describe('full catalogue search',()=>{
 it('searches by code and article beyond the first display page and restores pagination',async()=>{
  render(<OneCCatalogModal open onOpenChange={()=>{}} onOpenPrinter={()=>{}} />);
  await waitFor(()=>expect(screen.getByText('Страница 1 из 2')).toBeTruthy());
  const input=screen.getByPlaceholderText('Название, код, артикул или штрихкод');
  fireEvent.change(input,{target:{value:'562'}});
  await waitFor(()=>expect(screen.getByText('Найдено 1 из 150 · на странице 1')).toBeTruthy());
  expect(screen.getAllByText('Товар 149').length).toBeGreaterThan(0);
  fireEvent.change(input,{target:{value:'000000562'}});
  expect(screen.getByText('Найдено 1 из 150 · на странице 1')).toBeTruthy();
  fireEvent.change(input,{target:{value:'ART-149'}});
  expect(screen.getByText('Найдено 1 из 150 · на странице 1')).toBeTruthy();
  fireEvent.change(input,{target:{value:''}});
  fireEvent.click(screen.getByRole('button',{name:'Далее'}));
  expect(screen.getByText('Страница 2 из 2')).toBeTruthy();
 });
});
