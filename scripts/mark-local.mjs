import { writeFile } from 'node:fs/promises';
await writeFile(new URL('../dist/local-warehouse.json', import.meta.url), JSON.stringify({localWarehouse:true,terminalApi:2}));
