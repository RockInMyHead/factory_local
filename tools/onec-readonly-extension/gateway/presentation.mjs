export const escapeHTML = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const inline=s=>escapeHTML(s).replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<strong>$1</strong>');
// Deliberately small Markdown subset. Raw HTML, images and active links never pass through.
export function richText(text){
 const lines=String(text).slice(0,12000).split(/\r?\n/);let out='',list=false;
 for(let i=0;i<lines.length;i++){
  const line=lines[i];
  if(/^\s*\|.*\|\s*$/.test(line)&&/^\s*\|?[\s:|-]+\|\s*$/.test(lines[i+1]||'')){
   if(list){out+='</ul>';list=false;}
   const cells=x=>x.trim().replace(/^\||\|$/g,'').split('|').slice(0,12);
   out+='<div class="table-wrap"><table><thead><tr>'+cells(line).map(x=>'<th>'+inline(x.trim())+'</th>').join('')+'</tr></thead><tbody>';i++;
   while(/^\s*\|.*\|\s*$/.test(lines[i+1]||'')){i++;out+='<tr>'+cells(lines[i]).map(x=>'<td>'+inline(x.trim())+'</td>').join('')+'</tr>';}
   out+='</tbody></table></div>';continue;
  }
  const bullet=line.match(/^\s*(?:[-*]|\d+\.)\s+(.+)/);
  if(bullet){if(!list){out+='<ul>';list=true;}out+='<li>'+inline(bullet[1])+'</li>';continue;}
  if(list){out+='</ul>';list=false;}
  if(!line.trim())continue;
  const heading=line.match(/^#{1,3}\s+(.+)/);out+=heading?'<h3>'+inline(heading[1])+'</h3>':'<p>'+inline(line)+'</p>';
 }
 return out+(list?'</ul>':'');
}
export function chartHTML(chart){
 if(!chart||!Array.isArray(chart.values)||chart.values.length>20)return '';
 const max=Math.max(1,...chart.values.map(x=>x.value));
 return '<section class="chart"><h3>'+escapeHTML(chart.title)+'</h3>'+chart.values.map(x=>'<div class="chart-row"><span>'+escapeHTML(x.label)+'</span><div class="track"><div class="bar" style="width:'+Math.max(0,Math.min(100,x.value/max*100))+'%"></div></div><b>'+escapeHTML(x.value)+'</b></div>').join('')+'<small>'+escapeHTML(chart.note)+'</small></section>';
}
export const present=(text,evidence=[])=>richText(text)+evidence.filter(e=>e.tool==='get_catalog_chart').map(e=>chartHTML(e.result.chart)).join('');
