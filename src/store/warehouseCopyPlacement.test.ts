import { beforeEach, describe, expect, it } from 'vitest';
import { wallFromPoints, type Point } from '@/components/warehouse/plannerGeometry';
import { useWarehouseStore, type Box, type Pallet, type Shelf, type WarehouseItem } from './warehouseStore';
import { planWarehouseCopies, type WarehouseCopyRequest } from './warehouseCopyPlacement';

const store = useWarehouseStore.getState;
const place = useWarehouseStore.setState;
const roomId = 'room_main';
const shelf: Shelf = {
  id:'rack', name:'Стеллаж тест', roomId, floorIndex:0, position:[0,0,0], rotation:0,
  width:3.6, depth:1.2, beamTiers:3, levelHeight:1.8, rackType:'r1300', slotColumns:3, slotRows:1,
};
const box: Box = {id:'box',name:'Коробка тест',roomId,floorIndex:0,shelfId:null,parentPalletId:null,groundPosition:[0,0],
  shelfLevel:0,position:0,sizeW:.4,sizeD:.4,sizeH:.25,condition:'normal',color:'#a74f19'};
const pallet: Pallet = {id:'pallet',name:'Палета тест',roomId,floorIndex:0,shelfId:'rack',
  shelfLevel:0,position:0,sizeW:.6,sizeD:.6,sizeH:.145,condition:'normal'};
const cargo: WarehouseItem = {id:'item',name:'Гайка',description:'',roomId,quantity:4,oneCId:'00123',batchNumber:'LOT-7',
  boxId:'box',palletId:null,sizeW:.04,sizeD:.04,sizeH:.04,weightKg:.1,layer:0,position:0,color:'#347bcc'};
const boxRequest: WarehouseCopyRequest = {type:'box',id:box.id,count:2,contents:true};

beforeEach(()=>store().resetWarehouse());

describe('copy placement',()=>{
  it('shows floor copies without changing warehouse data, then commits and undoes them as a batch',()=>{
    place({boxes:[box],items:[cargo],floorZones:[
      {id:'store',roomId,kind:'storage',minX:-2,maxX:2,minZ:-1,maxZ:1},
      {id:'aisle',roomId,kind:'free',minX:2,maxX:4,minZ:-1,maxZ:1},
    ]});
    expect(store().startCopyPreview(boxRequest)).toBe(true);
    expect(store().boxes).toHaveLength(1);
    const preview=store().copyPreview!;
    expect(preview.ghosts).toHaveLength(2);
    expect(preview.ghosts.every(ghost=> Math.abs(ghost.position[0])+.2<2 && Math.abs(ghost.position[2])+.2<1)).toBe(true);
    expect(store().confirmCopyPreview()).toBe('placed');
    expect(store().boxes.slice(1).map(row=>row.groundPosition)).toEqual(preview.ghosts.map(ghost=>[ghost.position[0],ghost.position[2]]));
    const copiedItems=store().items.slice(1);
    expect(copiedItems).toHaveLength(2);
    expect(new Set([...store().boxes,...store().items].map(row=>row.id)).size).toBe(6);
    expect(copiedItems.every(item=>item.oneCId==='00123'&&item.batchNumber==='LOT-7'&&item.quantity===4)).toBe(true);
    expect(store().confirmCopyPreview()).toBe('stale');
    expect(store().undoLastChange()).toBe(true);
    expect(store().boxes).toEqual([box]);
    expect(store().items).toEqual([cargo]);
    expect(store().redoLastChange()).toBe(true);
    expect(store().boxes).toHaveLength(3);
  });

  it('assigns each copy the next available box number even after earlier numbers were removed', () => {
    place({ boxes:[{...box,name:'Коробка 7'},{...box,id:'previous',name:'Коробка 42 — копия',groundPosition:[4,4]}] });
    expect(store().startCopyPreview({...boxRequest,contents:false})).toBe(true);
    expect(store().confirmCopyPreview()).toBe('placed');
    expect(store().boxes.map(row => row.name)).toEqual(['Коробка 7','Коробка 42 — копия','Коробка 43','Коробка 44']);
  });

  it('keeps the box 1C code while assigning separate sequential QR identities', () => {
    place({boxes:[{...box,id:'obj_50',name:'Коробка 50',oneCId:'BOX-050'}]});
    expect(store().startCopyPreview({...boxRequest,id:'obj_50',contents:false})).toBe(true);
    expect(store().confirmCopyPreview()).toBe('placed');
    expect(store().boxes.map(({id,oneCId})=>[id,oneCId])).toEqual([
      ['obj_50','BOX-050'],['obj_51','BOX-050'],['obj_52','BOX-050'],
    ]);
  });

  it('unpacks without deleting the contents and can place the same item on the floor', () => {
    place({boxes:[box],items:[cargo]});
    expect(store().unpackBox(box.id)).toBe(true);
    expect(store().boxes).toEqual([]);
    expect(store().items[0]).toMatchObject({
      id:cargo.id, quantity:cargo.quantity, batchNumber:cargo.batchNumber, oneCId:cargo.oneCId,
      boxId:null, groundPosition:null, pendingPlacement:[0,0],
    });
    expect(store().placePendingItemOnFloor(cargo.id)).toBe(true);
    expect(store().items[0]).toMatchObject({id:cargo.id,groundPosition:[0,0],pendingPlacement:null});
    expect(store().undoLastChange()).toBe(true);
    expect(store().undoLastChange()).toBe(true);
    expect(store().boxes).toEqual([box]);
    expect(store().items).toEqual([cargo]);
  });

  it('moves a single floor ghost without moving its peers and rejects occupied positions', () => {
    place({boxes:[box]});
    expect(store().startCopyPreview({...boxRequest,contents:false})).toBe(true);
    const other=store().copyPreview?.destinations[1];
    expect(store().moveCopyGhost(0,[3,3])).toBe(true);
    expect(store().copyPreview?.destinations[1]).toEqual(other);
    expect(store().boxes).toEqual([box]);
    expect(store().moveCopyGhost(0,[0,0])).toBe(false);
    expect(store().confirmCopyPreview()).toBe('placed');
    expect(store().boxes[1].groundPosition).toEqual([3,3]);
  });

  it.each([false,true])('removes a box from a pallet to the floor without losing stock, rack=%s', onRack => {
    const parent={...pallet,shelfId:onRack?shelf.id:null,groundPosition:onRack?null:[2,2] as [number,number]};
    const loaded={...box,parentPalletId:parent.id,shelfId:parent.shelfId,groundPosition:null};
    place({boxes:[loaded],pallets:[parent],items:[cargo],shelves:onRack?[shelf]:[]});
    expect(store().moveBoxToFloor(box.id,onRack?[0,0]:[2,2])).toBe(false);
    expect(store().moveBoxToFloor(box.id,[5,5])).toBe(true);
    expect(store().boxes[0]).toMatchObject({id:box.id,parentPalletId:null,shelfId:null,groundPosition:[5,5]});
    expect(store().items[0]).toMatchObject({id:cargo.id,boxId:box.id,quantity:cargo.quantity,oneCId:cargo.oneCId});
    expect(store().undoLastChange()).toBe(true);
    expect(store().boxes).toEqual([loaded]);
  });

  it('recomputes stale placement and keeps confirmation atomic',()=>{
    place({boxes:[box]});
    expect(store().startCopyPreview(boxRequest)).toBe(true);
    const [x,,z]=store().copyPreview!.ghosts[0].position;
    place({boxes:[box,{...box,id:'blocker',groundPosition:[x,z]}]});
    expect(store().confirmCopyPreview()).toBe('stale');
    expect(store().boxes).toHaveLength(2);
    expect(store().copyPreview!.ghosts.every(ghost=>ghost.position[0]!==x || ghost.position[2]!==z)).toBe(true);
    expect(store().confirmCopyPreview()).toBe('placed');
    expect(store().boxes).toHaveLength(4);
  });

  it('keeps the full footprint inside the original room and off an overlapping aisle',()=>{
    const corners: Point[] = [[0,0],[4,0],[4,3],[0,3]];
    const elements = corners.map((corner,index) => wallFromPoints({
      id:`wall-${index}`,kind:'wall',label:'Стена',x:0,z:0,width:1,depth:.2,height:2.7,rotation:0,
    },corner,corners[(index+1)%corners.length]));
    place({boxes:[{...box,groundPosition:[.55,1.5]}],warehouse2DPlans:{[`${roomId}:0`]:{
      roomId,floorIndex:0,width:40,depth:40,elements,updatedAt:'2026-12-07T00:00:00Z',
    }},floorZones:[
      {id:'storage',roomId,kind:'storage',minX:0,maxX:4,minZ:0,maxZ:3},
      {id:'aisle',roomId,kind:'free',minX:1,maxX:2,minZ:0,maxZ:3},
    ]});
    const preview=planWarehouseCopies(store(),{...boxRequest,count:8})!;
    expect(preview.ghosts).toHaveLength(8);
    for (const {position:[x,,z]} of preview.ghosts) {
      expect(x-.2).toBeGreaterThanOrEqual(.1);
      expect(x+.2).toBeLessThanOrEqual(3.9);
      expect(z-.2).toBeGreaterThanOrEqual(.1);
      expect(z+.2).toBeLessThanOrEqual(2.9);
      expect(x+.2<=1 || x-.2>=2).toBe(true);
    }
  });

  it('skips occupied and retired slots and never partially commits',()=>{
    place({shelves:[{...shelf,beamTiers:2,removedLevels:[1]}],pallets:[pallet],
      boxes:[{...box,shelfId:shelf.id,groundPosition:null,position:1}],items:[cargo]});
    expect(store().startCopyPreview(boxRequest)).toBe(true);
    expect(store().copyPreview?.destinations).toEqual([{kind:'shelf',shelfId:shelf.id,level:0,slot:2}]);
    expect(store().confirmCopyPreview()).toBe('capacity');
    expect(store().boxes).toHaveLength(1);
    store().cancelCopyPreview();
    expect(store().copyPreview).toBeNull();
  });

  it('preserves box anchors and item catalogue links in a pallet copy on a rack',()=>{
    place({shelves:[shelf],pallets:[pallet],boxes:[{...box,shelfId:shelf.id,parentPalletId:pallet.id,groundPosition:null}],items:[cargo]});
    const request={type:'pallet',id:pallet.id,count:1,contents:true} as const;
    expect(store().startCopyPreview(request)).toBe(true);
    expect(store().confirmCopyPreview()).toBe('placed');
    const newPallet=store().pallets[1];
    const newBox=store().boxes[1];
    expect(newPallet.position).toBe(1);
    expect(newBox).toMatchObject({shelfId:shelf.id,parentPalletId:newPallet.id,shelfLevel:newPallet.shelfLevel});
    expect(store().items[1]).toMatchObject({boxId:newBox.id,oneCId:'00123'});
  });

  it('skips levels with shallower slots when they would shrink the pallet',()=>{
    place({shelves:[{...shelf,beamTiers:2,slotRowsByLevel:[1,2],slotColumnsByLevel:[1,2]}],
      pallets:[{...pallet,sizeD:1}]});
    expect(store().startCopyPreview({type:'pallet',id:pallet.id,count:1,contents:false})).toBe(true);
    expect(store().copyPreview?.destinations).toEqual([]);
    expect(store().confirmCopyPreview()).toBe('capacity');
  });

  it('places boxes in the existing pallet packing pattern',()=>{
    place({pallets:[{...pallet,shelfId:null,groundPosition:[3,3],sizeW:1.2,sizeD:1.2}],boxes:[
      {...box,parentPalletId:pallet.id,groundPosition:null,shelfId:null},
    ]});
    expect(store().startCopyPreview(boxRequest)).toBe(true);
    const ghosts=store().copyPreview!.ghosts;
    expect(ghosts).toHaveLength(2);
    expect(ghosts[0].position).not.toEqual(ghosts[1].position);
    expect(store().confirmCopyPreview()).toBe('placed');
    expect(store().boxes.slice(1).map(row=>[row.parentPalletId,row.position])).toEqual([[pallet.id,1],[pallet.id,2]]);
  });

  it('previews copies from the floor on a chosen pallet and preserves their contents', () => {
    place({ boxes:[box], items:[cargo], pallets:[{...pallet, shelfId:null, groundPosition:[3,3]}] });
    expect(store().startCopyPreview({...boxRequest, palletId:pallet.id})).toBe(true);
    expect(store().copyPreview?.destinations.map(slot => slot.kind)).toEqual(['pallet','pallet']);
    expect(store().boxes).toHaveLength(1);
    expect(store().confirmCopyPreview()).toBe('placed');
    expect(store().boxes.slice(1).map(row => [row.parentPalletId,row.groundPosition])).toEqual([[pallet.id,null],[pallet.id,null]]);
    expect(store().items.slice(1).map(row => row.boxId)).toEqual(store().boxes.slice(1).map(row => row.id));
  });

  it('moves an already copied box by ID to a pallet on the rack and keeps its stock and identity', () => {
    place({boxes:[box], items:[cargo], shelves:[shelf], pallets:[pallet]});
    expect(store().startCopyPreview({...boxRequest, count:1})).toBe(true);
    expect(store().confirmCopyPreview()).toBe('placed');
    const copiedBox=store().boxes[1];
    const copiedItem=store().items[1];
    expect(store().moveBoxToPallet(copiedBox.id,pallet.id)).toBe(true);
    expect(store().boxes[1]).toMatchObject({id:copiedBox.id,parentPalletId:pallet.id,shelfId:shelf.id,groundPosition:null});
    expect(store().items[1]).toMatchObject({id:copiedItem.id,boxId:copiedBox.id,oneCId:'00123',batchNumber:'LOT-7',quantity:4});
    expect(store().items).toHaveLength(2);
    expect(store().moveBoxToPallet(copiedBox.id,pallet.id)).toBe(false);
    expect(store().undoLastChange()).toBe(true);
    expect(store().boxes[1]).toEqual(copiedBox);
  });

  it('rejects moving onto a pallet with insufficient deck space or on another floor', () => {
    const groundPallet={...pallet,shelfId:null,groundPosition:[2,2] as [number,number]};
    place({boxes:[box],items:[cargo],pallets:[{...groundPallet,sizeW:.3},{...groundPallet,id:'up',floorIndex:1}]});
    expect(store().moveBoxToPallet(box.id,pallet.id)).toBe(false);
    expect(store().moveBoxToPallet(box.id,'up')).toBe(false);
    expect(store().boxes).toEqual([box]);
    expect(store().items).toEqual([cargo]);
  });

  it('plans empty rack copies and rejects invalid quantities and a changed floor',()=>{
    place({shelves:[shelf],pallets:[pallet]});
    const request={type:'shelf',id:shelf.id,count:2,contents:false} as const;
    for(const count of [0,NaN,1.5,101]) expect(planWarehouseCopies(store(),{...request,count})).toBeNull();
    expect(store().startCopyPreview(request)).toBe(true);
    place({activeFloorIndex:1});
    expect(store().confirmCopyPreview()).toBe('stale');
    expect(store().shelves).toHaveLength(1);
    place({activeFloorIndex:0});
    expect(store().startCopyPreview(request)).toBe(true);
    expect(store().confirmCopyPreview()).toBe('placed');
    expect(store().shelves).toHaveLength(3);
    expect(store().pallets).toHaveLength(1);
  });
});

it('numbers copies after the highest existing box including old copy suffixes', () => {
  place({boxes:[{...box,name:'Коробка 27 — копия'}],floorZones:[
    {id:'store',roomId,kind:'storage',minX:-2,maxX:2,minZ:-1,maxZ:1},
  ]});
  expect(store().startCopyPreview(boxRequest)).toBe(true);
  expect(store().confirmCopyPreview()).toBe('placed');
  expect(store().boxes.map(row => row.name)).toEqual(['Коробка 27 — копия','Коробка 28','Коробка 29']);
  store().selectItem('box','box');
  expect(store().copySelectedObject()).toBe(true);
  expect(store().pasteCopiedObject()).toBe(true);
  expect(store().boxes.at(-1)?.name).toBe('Коробка 30');
});

it('restores a lower tier with its dimensions and keeps the upper pallet attached', () => {
  place({ shelves: [{...shelf, levelHeights: [1, 2, 1.5]}], pallets: [{...pallet, shelfLevel: 2}] });
  expect(store().removeShelfLevel(shelf.id, 0).status).toBe('removed');
  expect(store().pallets[0].shelfLevel).toBe(1);
  store().restoreShelfLevel(shelf.id);
  expect(store().shelves[0].levelHeights).toEqual([1, 2, 1.5]);
  expect(store().pallets[0].shelfLevel).toBe(2);
});
