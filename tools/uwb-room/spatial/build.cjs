'use strict';
const fs=require('node:fs'),path=require('node:path');
const web=path.resolve(__dirname,'../dist-xyz/web');
fs.mkdirSync(web,{recursive:true});
require('esbuild').buildSync({
  entryPoints:[path.join(__dirname,'app.jsx')],outfile:path.join(web,'app.js'),
  bundle:true,jsx:'automatic',minify:true,target:'es2020',legalComments:'inline',
  define:{'process.env.NODE_ENV':'"production"'}
});
fs.copyFileSync(path.join(__dirname,'index.html'),path.join(web,'index.html'));
fs.copyFileSync(path.join(__dirname,'../web/mark.svg'),path.join(web,'mark.svg'));
