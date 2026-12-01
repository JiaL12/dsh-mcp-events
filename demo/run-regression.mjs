// Fit a line to 80 observations and measure RMSE on 20 held-out observations.
import {writeFileSync,renameSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const ys=Array.from({length:100},(_,x)=>2*x+4+Math.sin(x));
const mean=ys.slice(0,80).reduce((a,b)=>a+b)/80;
let xx=0,xy=0;
for(let x=0;x<80;x++){xx+=(x-39.5)**2;xy+=(x-39.5)*(ys[x]-mean);}
const slope=xy/xx, intercept=mean-slope*39.5;
const rmse=Math.sqrt(ys.slice(80).reduce((sum,y,i)=>sum+(slope*(80+i)+intercept-y)**2,0)/20);
const data={project:'linear-fit',run:randomUUID(),metrics:{rmse,samples:20}};
const file=process.argv[2];writeFileSync(file+'.tmp',JSON.stringify({timestamp:new Date().toISOString(),data}));renameSync(file+'.tmp',file);

