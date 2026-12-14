import {createGateway} from './terminal-api.mjs';
createGateway().listen(3443,'127.0.0.1',()=>console.log('ТСД https://127.0.0.1:3443'));
