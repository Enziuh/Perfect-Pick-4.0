'use strict';
// Code-only Pages release of the exact already-public Week 14 artifact.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const artifact=require('./artifact.cjs');
const {production}=require('./production-policy.cjs');
const {validatePublishedHistory}=require('./retention.cjs');
const ROOT=path.resolve(__dirname,'../..');
const INPUT=path.join(ROOT,'public-data/snapshot.json'),STAGE=path.join(ROOT,'tmp/pages-archive');
const LIVE='https://enziuh.github.io/Perfect-Pick-4.0/data/snapshot.json';
const SNAPSHOT_SHA256='e490120e721733d7e11a2bfaa494b1843f3323f5e125bb1f86c3a7157260a029';
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

function approved(bytes,now){
 if(hash(bytes)!==SNAPSHOT_SHA256)throw Error('Unreviewed archive bytes');
 const file=JSON.parse(bytes.toString('utf8'));
 if(!bytes.equals(Buffer.from(JSON.stringify(file))))throw Error('Archive serialization changed');
 production(file,Date.parse(file.capturedAt));
 validatePublishedHistory(file,now);
 return file;
}
function input(now){
 if(!fs.lstatSync(INPUT).isFile())throw Error('Unsafe archive input');
 return approved(fs.readFileSync(INPUT),now);
}
function stage(now=Date.now()){
 const file=input(now);
 artifact.stage(file,STAGE,Date.parse(file.capturedAt),true);
 return verify(now);
}
function verify(now=Date.now()){
 const file=input(now),hashes=artifact.verify(STAGE,Date.parse(file.capturedAt),true);
 if(hashes['data/snapshot.json']!==SNAPSHOT_SHA256)throw Error('Staged archive bytes changed');
 return hashes;
}
async function live(){
 const response=await fetch(LIVE,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(20000)});
 if(!response.ok||!/^application\/json\b/i.test(response.headers.get('content-type')||''))throw Error('Live archive unavailable');
 const digest=crypto.createHash('sha256');
 let length=0;
 for await(const bytes of response.body){
  length+=bytes.length;
  if(length>2000000)throw Error('Live archive too large');
  digest.update(bytes);
 }
 if(digest.digest('hex')!==SNAPSHOT_SHA256)throw Error('Live archive bytes changed');
 return SNAPSHOT_SHA256;
}
if(require.main===module)(async()=>{
 const command=process.argv[2];
 if(command==='stage')stage();
 else if(command==='verify')verify();
 else if(command==='live'){
  const digest=await live();
  if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'snapshot_sha256='+digest+'\n');
 }else throw Error('Unsupported archive operation');
 console.log('PASS: exact approved archive bytes');
})().catch(()=>{console.error('Archive Pages release blocked by the exact snapshot or artifact gate.');process.exitCode=1;});
module.exports={approved,stage,verify,STAGE,SNAPSHOT_SHA256};
