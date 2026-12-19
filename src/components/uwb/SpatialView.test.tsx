import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SpatialView from './SpatialView';

const anchors=[
    {id:21,x:0,y:1,z:0},{id:22,x:0,y:2,z:5},
    {id:23,x:2,y:1,z:5},{id:24,x:2,y:2.5,z:0}
];
const position={x:1,y:1.6,z:2};
const props={anchors,position,showSpheres:true,trail:[],ranges:[{anchor_id:23,m:2},{anchor_id:21,m:3}]};
const scene=()=>screen.getByRole('img',{name:/пространстве XYZ/});
const radius=(id:number)=>Number(scene().querySelector(`[data-sphere="${id}"] circle`)?.getAttribute('r'));
const tag=()=>scene().querySelector('[data-tag] circle')!;

afterEach(cleanup);

describe('spatial UWB view',()=>{
    it('uses the true slant range by ID and keeps marker positions when spheres are hidden',()=>{
        const {rerender}=render(<SpatialView {...props}/>);
        expect(scene().querySelectorAll('[data-sphere]')).toHaveLength(2);
        expect(radius(21)/radius(23)).toBeCloseTo(1.5,9);
        const point=tag().getAttribute('cy');
        rerender(<SpatialView {...props} showSpheres={false}/>);
        expect(scene().querySelectorAll('[data-sphere]')).toHaveLength(0);
        expect(scene().querySelectorAll('[data-anchor]')).toHaveLength(4);
        expect(tag().getAttribute('cy')).toBe(point);
    });
    it('projects positive Y upward, separates broken tracks and removes expired fixes',()=>{
        const trail=[position,{...position,x:.5},{...position,z:3,breakBefore:true}];
        const {rerender}=render(<SpatialView {...props} trail={trail}/>);
        const x=tag().getAttribute('cx'), y=Number(tag().getAttribute('cy'));
        expect(scene().querySelector('[data-trail]')?.getAttribute('d')?.match(/[ML]/g)).toEqual(['M','L','M']);
        rerender(<SpatialView {...props} position={{...position,y:1.9,approximate:true}}/>);
        expect(tag().getAttribute('cx')).toBe(x);
        expect(Number(tag().getAttribute('cy'))).toBeLessThan(y);
        expect(screen.getByText(/≈ Тэг/)).toBeInTheDocument();
        rerender(<SpatialView {...props} position={null} ranges={[]}/>);
        expect(scene().querySelector('[data-tag]')).toBeNull();
        expect(scene().querySelector('[data-sphere]')).toBeNull();
    });
    it('rotates, zooms and restores the camera without affecting the source',()=>{
        render(<SpatialView {...props}/>);
        const origin=tag().getAttribute('cx'),originalRadius=radius(21);
        fireEvent.keyDown(scene(),{key:'ArrowRight'});
        expect(tag().getAttribute('cx')).not.toBe(origin);
        const r=radius(21);
        fireEvent.click(screen.getByRole('button',{name:'Увеличить масштаб'}));
        expect(radius(21)).toBeCloseTo(r*1.25,8);
        fireEvent.click(screen.getByRole('button',{name:'Вписать сферы'}));
        expect(screen.getByRole('button',{name:'Вписать сферы'})).toHaveAttribute('aria-pressed','true');
        expect(radius(21)*2).toBeLessThan(410);
        fireEvent.click(screen.getByRole('button',{name:'Сбросить вид'}));
        expect(tag().getAttribute('cx')).toBe(origin);
        expect(radius(21)).toBe(originalRadius);
    });
    it('shows a safe empty view for absent or invalid measurements',()=>{
        render(<SpatialView {...props} anchors={[]} position={null}/>);
        expect(screen.getByText(/Задайте координаты/)).toBeInTheDocument();
        expect(scene().outerHTML).not.toMatch(/NaN|Infinity/);
        expect(screen.getByRole('button',{name:'Вписать сферы'})).toBeDisabled();
    });
});
