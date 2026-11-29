import { terminalText } from './presentation.js';

/** Display-only bounded synchronous preview of decoded native JSON.
 * Fixed-key descriptors and bounded array indexing avoid V8's allocation for
 * enumerating all keys of very wide provider-controlled metadata objects.
 * This is deliberately a partial preview, not a replacement for native JSON
 * or a new limitation on provider actions/permissions. */
const maxChars=32000,maxNodes=512,maxDepth=24,maxString=12000,pageSize=2000;
/** Known technical fields of native form/permission JSON. This finite set is
 * a UI projection, never a native schema filter or authority. Unknown keys
 * may be omitted and are disclosed instead of being enumerated. */
const previewKeys=[
  'key','required','shape','resource','action','options','payload',
  'title','description','type','kind','details','rawInput','content','locations','path','line','scope','id','label',
  'mode','message','requestedSchema','properties','value','const','oneOf','enum','anyOf','items',
  'minLength','maxLength','minimum','maximum','minItems','maxItems','pattern','format',
  'default','additionalProperties','annotations','metadata','name','text',
];
/** @param {string} text @param {number} limit */
function clip(text,limit){
  if(text.length<=limit)return text;
  const end=limit>0&&text.charCodeAt(limit-1)>=0xd800&&text.charCodeAt(limit-1)<=0xdbff?limit-1:limit;
  return text.slice(0,end);
}
/** @param {unknown} value */
export function boundedNativePreview(value){
  let length=0,nodes=0,omitted=false,partial=false;
  /** @type {string[]} */
  const result=[];
  /** @param {string} str */
  function push(str){
    if(length>=maxChars){omitted=true;return;}
    const fragment=clip(str,maxChars-length);
    result.push(fragment);length+=fragment.length;
    if(fragment.length!==str.length)omitted=true;
  }
  const seen=new WeakSet();
  /** @param {unknown} current @param {number} depth */
  function render(current,depth){
    if(++nodes>maxNodes||depth>maxDepth||length>=maxChars){
      omitted=true;push('"[nested detail omitted from preview]"');return;
    }
    if(current===null){push('null');return;}
    if(typeof current==='string'){
      const fragment=clip(current,maxString);
      if(fragment.length!==current.length)omitted=true;
      push(JSON.stringify(fragment));
      if(fragment.length!==current.length)push(' /* remaining string not displayed */');
      return;
    }
    if(typeof current==='number'||typeof current==='boolean'){push(JSON.stringify(current)??'null');return;}
    if(typeof current!=='object'){push('"[unsupported metadata type]"');omitted=true;return;}
    if(seen.has(current)){push('"[repeated object not displayed]"');omitted=true;return;}
    seen.add(current);
    if(Array.isArray(current)){
      push('[');let i=0;
      for(;i<current.length&&i<maxNodes&&length<maxChars&&nodes<maxNodes;i++){
        if(i)push(', ');
        try{
          const descriptor=Object.getOwnPropertyDescriptor(current,String(i));
          if(!descriptor){omitted=true;push('"[sparse entry not displayed]"');}
          else if('value' in descriptor)render(descriptor.value,depth+1);
          else{omitted=true;push('"[accessor not inspected]"');}
        }catch{omitted=true;push('"[metadata access unavailable]"');}
      }
      if(i<current.length){omitted=true;push(', "[additional entries not displayed]"');}
      push(']');return;
    }
    // We cannot establish exhaustiveness without an O(total keys)
    // enumeration. Restrict work to known native technical fields instead;
    // the caller explicitly discloses that other metadata may be omitted.
    partial=true;
    push('{');let added=0;
    for(const key of previewKeys){
      if(length>=maxChars||nodes>=maxNodes){omitted=true;break;}
      try{
        const descriptor=Object.getOwnPropertyDescriptor(current,key);
        if(!descriptor)continue;
        if(added++)push(', ');
        push(JSON.stringify(key)+': ');
        if('value' in descriptor)render(descriptor.value,depth+1);
        else{omitted=true;push('"[accessor not inspected]"');}
      }catch{
        omitted=true;
        if(added++)push(', ');
        push(JSON.stringify(key)+': "[metadata access unavailable]"');
      }
    }
    push('}');
  }
  render(value,0);
  return {text:terminalText(result.join('')),omitted,partial};
}
/** @param {string} text @param {number} page */
function pageSlice(text,page){
  let start=(page-1)*pageSize,end=Math.min(page*pageSize,text.length);
  if(start>0&&text.charCodeAt(start)>=0xdc00&&text.charCodeAt(start)<=0xdfff&&
    text.charCodeAt(start-1)>=0xd800&&text.charCodeAt(start-1)<=0xdbff)start--;
  if(end<text.length&&text.charCodeAt(end-1)>=0xd800&&text.charCodeAt(end-1)<=0xdbff&&
    text.charCodeAt(end)>=0xdc00&&text.charCodeAt(end)<=0xdfff)end--;
  return text.slice(start,end);
}
/** @param {unknown} value @param {number} page @param {string} label */
export function nativeDetailsPage(value,page,label){
  if(!Number.isSafeInteger(page)||page<1||page>Math.ceil(maxChars/pageSize)+2)
    return 'Details page outside bounded preview. Native request remains unchanged.';
  const preview=boundedNativePreview(value);
  const total=Math.max(1,Math.ceil(preview.text.length/pageSize));
  if(page>total)return 'No further preview pages. Native request remains unchanged.';
  return label+' · '+(preview.omitted?'bounded preview':'current native data')+' · page '+page+'/'+total+
    '\n'+pageSlice(preview.text,page)+
    (preview.omitted?'\nSome native metadata is not displayed in the CLI preview; the original request is unchanged.':'')+
    (preview.partial?'\nOnly recognized native fields are previewed; other metadata may be omitted.':'')+
    (page<total?'\nUse :details '+(page+1)+' for the next page.':'');
}


// Explicit permission pages are a view of the existing structured payload,
// not the automatic fixed-key preview. Enumerate arbitrary own JSON fields
// only on explicit user request. Retain neither a full rendered string nor a
// second payload/tree. Later pages rescan the prefix; wide object key
// enumeration is O(width), and is deliberately absent from initial display.
const stringChunkSize=1024;
/** @param {string} value */
function* permissionString(value){
  yield '"';
  for(let offset=0;offset<value.length;){
    let end=Math.min(offset+stringChunkSize,value.length);
    if(end<value.length&&value.charCodeAt(end-1)>=0xd800&&value.charCodeAt(end-1)<=0xdbff&&
      value.charCodeAt(end)>=0xdc00&&value.charCodeAt(end)<=0xdfff)end--;
    // Escape terminal control and bidi formatting code points, including
    // those JSON.stringify normally leaves literal. No data is silently lost.
    yield JSON.stringify(value.slice(offset,end)).slice(1,-1)
      .replace(/[\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,ch=>'\\u'+ch.charCodeAt(0).toString(16).padStart(4,'0'));
    offset=end;
  }
  yield '"';
}

/** @typedef {{value:object,keys:string[]|undefined,index:number,first:boolean}} PermissionFrame */
/** @param {unknown} root @returns {Generator<string>} */
function* permissionChunks(root){
  /** @type {PermissionFrame[]} */
  const stack=[];
  const ancestors=new Set();
  let current=root,visit=true;
  while(visit||stack.length){
    if(visit){
      visit=false;
      if(typeof current==='string'){yield* permissionString(current);continue;}
      if(current===null||typeof current==='boolean'||(typeof current==='number'&&Number.isFinite(current))){
        yield JSON.stringify(current);continue;
      }
      if(!current||typeof current!=='object'||ancestors.has(current))throw Error('Non-JSON permission details');
      const array=Array.isArray(current),proto=Object.getPrototypeOf(current);
      if(array?proto!==Array.prototype:proto!==Object.prototype&&proto!==null)throw Error('Non-JSON permission details');
      ancestors.add(current);
      stack.push({value:current,keys:array?undefined:Object.keys(current),index:0,first:true});
      yield array?'[':'{';
      continue;
    }
    const frame=stack[stack.length-1];
    const array=Array.isArray(frame.value);
    const length=array?/** @type {unknown[]} */(frame.value).length:frame.keys?.length??0;
    if(frame.index===length){
      stack.pop();ancestors.delete(frame.value);yield array?']':'}';continue;
    }
    const key=array?String(frame.index++):/** @type {string[]} */(frame.keys)[frame.index++];
    const descriptor=Object.getOwnPropertyDescriptor(frame.value,key);
    if(!descriptor||!('value' in descriptor))throw Error('Non-JSON permission details');
    if(!array&&descriptor.value===undefined)continue;
    if(!frame.first)yield ', ';
    frame.first=false;
    if(!array){yield* permissionString(key);yield ': ';}
    current=descriptor.value;visit=true;
  }
}

/** Explicit, page-sized structured permission data. No fixed key/depth or
 * total page cap. A page may start/end inside a JSON string; adjacent pages
 * preserve all code units, with boundaries moved before a surrogate pair.
 * @param {unknown} value @param {number} page @param {string} label */
export function structuredPermissionDetailsPage(value,page,label){
  const start=(page-1)*pageSize,end=start+pageSize;
  if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(end+1))
    return 'Details page outside supported index range. Native request remains unchanged.';
  const from=Math.max(0,start-1);
  let length=0,fragment='';
  try{
    for(const chunk of permissionChunks(value)){
      const next=length+chunk.length;
      if(next>from&&length<end+1)fragment+=chunk.slice(Math.max(0,from-length),Math.min(chunk.length,end+1-length));
      length=next;
      if(length>end)break;
    }
  }catch{return 'Native permission details could not be displayed as JSON. Native request remains unchanged.';}
  if(length<=start)return 'No further details pages. Native request remains unchanged.';
  let left=start-from,right=Math.min(end,length)-from;
  const splitsPair=/** @param {number} index */ index=>index>0&&fragment.charCodeAt(index-1)>=0xd800&&fragment.charCodeAt(index-1)<=0xdbff&&
    fragment.charCodeAt(index)>=0xdc00&&fragment.charCodeAt(index)<=0xdfff;
  if(splitsPair(left))left--;
  if(splitsPair(right))right--;
  const more=length>end;
  return label+' · page '+page+(more?' · more data available':' · end of details')+'\n'+
    terminalText(fragment.slice(left,right))+(more?'\nUse :details '+(page+1)+' for the next page.':'');
}
