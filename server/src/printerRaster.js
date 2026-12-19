// 8-bit grayscale with PackBits row compression shared by PWG and Apple Raster.
function pageHeader(apple,count,w,h,dpi){
  if(apple){
    const header=Buffer.alloc(32);
    header[0]=8; header[2]=1; header[3]=4;
    header.writeUInt32BE(w,12);
    header.writeUInt32BE(h,16);
    header.writeUInt32BE(dpi,20);
    return header;
  }
  const header=Buffer.alloc(1796);
  header.write('PwgRaster');
  const pw=Math.round(w*72/dpi),ph=Math.round(h*72/dpi);
  const words={
    276:dpi,280:dpi,292:pw,296:ph,340:1,352:pw,356:ph,
    372:w,376:h,384:8,388:8,392:w,400:18,420:1,
    452:count,456:1,460:1,472:w,476:h,480:0xffffff
  };
  for(const [offset,value] of Object.entries(words))header.writeUInt32BE(value,Number(offset));
  return header;
}

export function printRaster(pages,width,height,dpi,apple=false){
  if(!Number.isInteger(dpi)||dpi<100||dpi>600)throw Error('Unsupported raster resolution');
  const w=Math.round(width*dpi/25.4),h=Math.round(height*dpi/25.4);
  if(w*h*pages.length>48000000)throw Error('Raster job too large');
  const magic=Buffer.from(apple?'UNIRAST\0':'RaS2');
  const chunks=[magic];
  if(apple){
    const count=Buffer.alloc(4);
    count.writeUInt32BE(pages.length);chunks.push(count);
  }
  for(const page of pages){
    chunks.push(pageHeader(apple,pages.length,w,h,dpi));
    const output=Buffer.allocUnsafe(h*(2*w+1));
    let pos=0;
    for(let y=0;y<h;y++){
      const sy=Math.floor(y*page.height/h);
      let repeat=1;
      while(repeat<256&&y+repeat<h&&Math.floor((y+repeat)*page.height/h)===sy)repeat++;
      y+=repeat-1;
      output[pos++]=repeat-1;
      let previous=-1,run=0;
      for(let x=0;x<w;x++){
        const index=4*(sy*page.width+Math.floor(x*page.width/w));
        const value=page.data[index+3]<128||page.data[index]>=128?255:0;
        if(previous!==value||run===128){
          if(run){output[pos++]=run-1;output[pos++]=previous}
          previous=value;run=0;
        }
        run++;
      }
      output[pos++]=run-1;output[pos++]=previous;
    }
    chunks.push(output.subarray(0,pos));
  }
  return Buffer.concat(chunks);
}
