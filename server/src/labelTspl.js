// BAR commands keep the raster compatible with Print Bridge's UTF-8 RAW endpoint.


export function encodeTspl(image, paperWidthMm, paperHeightMm, copies = 1) {
  const commands = [
    `SIZE ${paperWidthMm} mm,${paperHeightMm} mm`,
    'GAP 2 mm,0 mm', 'DIRECTION 1', 'CLS',
  ];
  let previous = new Map();
  for (let y = 0; y < image.height; y += 1) {
    const current = new Map();
    for (let x = 0; x < image.width;) {
      const start = x;
      while (x < image.width && image.data[(y * image.width + x) * 4] < 128) x += 1;
      if (start === x) {
        x += 1;
        continue;
      }
      const width = x - start;
      const key = `${start},${width}`;
      const bar = previous.get(key);
      current.set(key, bar ? { ...bar, height: bar.height + 1 } : { x: start, y, width, height: 1 });
      previous.delete(key);
    }
    for (const { x, y, width, height } of previous.values()) commands.push(`BAR ${x},${y},${width},${height}`);
    previous = current;
  }
  for (const { x, y, width, height } of previous.values()) commands.push(`BAR ${x},${y},${width},${height}`);
  const command = [...commands, copies===1 ? 'PRINT 1' : `PRINT 1,${copies}`, ''].join('\r\n');
  if (command.length > 256 * 1024) throw new Error('Сложный макет. Используйте печать через браузер.');
  return command;
}
