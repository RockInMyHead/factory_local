export function buildWarehouseItemQr(companyId: number | null | undefined, itemId: string | undefined, origin: string): string {
  if (!companyId || !itemId) return '';
  const objectCode = `warehouse-object:${companyId}:item:${itemId}`;
  return new URL('/public/item/' + encodeURIComponent(objectCode), origin).href;
}
