import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
const names=path=>readdir(path).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
const snapshot=name=>/^[a-f0-9]{64}.*\.json$/u.test(name);
export async function snapshotFiles(directory){
  const files=(await names(directory)).filter(snapshot);
  for(const slot of (await names(join(directory,'operations-v2'))).filter(name=>/^[a-f0-9]{64}$/u.test(name))) {
    for(const name of (await names(join(directory,'operations-v2',slot))).filter(snapshot))files.push(join('operations-v2',slot,name));
  }
  return files;
}
