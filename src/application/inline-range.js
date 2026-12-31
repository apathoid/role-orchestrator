/** Seek only in the already authorized, immutable inline value. These views
 * are local to a single Invocation; they contain no addresses or authority.
 * The raw UTF-8 path keeps only numeric offsets, never a second transcript.
 * JSON input is accepted acyclic data, not an arbitrary JavaScript object. */
const seekStride = 512;
const maxFrames = 512;
const anchors = 64;
const entries = 4;
const keyWindow = 4096;

/** Byte width of one scalar in UTF-8 or inside JSON string quotes.
 * High+low is a single 4-byte scalar. A lone surrogate in JSON is a six
 * byte escape, not a U+FFFD. Negative width denotes two input code units.
 * @param {string} text @param {number} at @param {boolean} escaped */
function width(text,at,escaped){
  const c=text.charCodeAt(at);
  if(c>=0xd800&&c<=0xdfff){
    const next=text.charCodeAt(at+1);
    return c<=0xdbff&&next>=0xdc00&&next<=0xdfff?-4:6;
  }
  if(escaped){
    if(c===34||c===92||c===8||c===9||c===10||c===12||c===13)return 2;
    if(c<32)return 6;
  }
  return c<0x80?1:c<0x800?2:3;
}

/** Measure a span without allocating a substring, flattening a source-sized
 * rope, or rendering a second escaped/encoded copy for the seek table.
 * @param {string} text @param {boolean} escaped @param {number} start @param {number} end */
function measure(text,escaped,start,end){
  let bytes=0;
  for(let i=start;i<end;){const n=width(text,i,escaped);bytes+=Math.abs(n);i+=n<0?2:1;}
  return bytes;
}

/** Seek inside either a raw UTF-8 string or the unquoted contents of a JSON
 * string. Sparse checkpoints and the last read are offsets, not copies.
 * @param {string} text @param {boolean} escaped @param {number} totalBytes */
function textView(text,escaped,totalBytes){
  const ascii=totalBytes===text.length; // only possible for unescaped ASCII
  /** @type {{unit:number,byte:number}[]|undefined} */ let index;
  let unit=0,byte=0;
  /** @param {number} offset @param {number} count */
  return function read(offset,count){
    if(!count)return Buffer.alloc(0);
    if(ascii)return Buffer.from(text.slice(offset,offset+count));
    if(!index){
      index=[{unit:0,byte:0}];
      const step=Math.max(seekStride,Math.ceil(text.length/anchors));
      let at=0,bytes=0;
      while(at+step<text.length){
        // Never start a checkpoint inside a surrogate pair.
        let end=at+step;
        if(text.charCodeAt(end)>=0xdc00&&text.charCodeAt(end)<=0xdfff&&
            text.charCodeAt(end-1)>=0xd800&&text.charCodeAt(end-1)<=0xdbff)end++;
        bytes+=measure(text,escaped,at,end);at=end;index.push({unit:at,byte:bytes});
      }
    }
    const anchor=index.findLast(p=>p.byte<=offset);
    if(anchor&&(byte>offset||byte<anchor.byte))({unit,byte}=anchor);
    let n=width(text,unit,escaped);
    while(byte+Math.abs(n)<=offset){byte+=Math.abs(n);unit+=n<0?2:1;n=width(text,unit,escaped);}
    const start=unit,skip=offset-byte,end=offset+count;
    // Keep the start of the final scalar if the next read begins inside it.
    while(byte+Math.abs(n)<=end){byte+=Math.abs(n);unit+=n<0?2:1;if(byte===end)break;n=width(text,unit,escaped);}
    const body=text.slice(start,byte===end?unit:unit+(n<0?2:1));
    const buffer=Buffer.from(escaped?JSON.stringify(body).slice(1,-1):body);
    return buffer.subarray(skip,skip+count);
  };
}

/** @typedef {{value:Record<string,unknown>|unknown[],keys?:string[],keyBase?:number,keyCount?:number,index:number,first:boolean}} Frame */
/** Synchronous so that a suspended walker holds no duplicate reference to
 * an object's key vector after the budgeted cursor sheds that vector.
 * @param {Frame} f */
function nextChild(f){
  const array=Array.isArray(f.value);
  let key;
  if(array){
    if(f.index===/** @type {unknown[]} */(f.value).length)return;
    key=String(f.index++);
  }else{
    if(f.index===f.keyCount)return;
    if(!f.keys||f.index>=(f.keyBase??0)+f.keys.length){
      f.keys=Object.keys(f.value);f.keyBase=0;f.keyCount=f.keys.length;
      if(f.index===f.keyCount)return;
    }
    key=f.keys[f.index++-(f.keyBase??0)];
  }
  return {key,value:/** @type {Record<string,unknown>} */(f.value)[key]};
}

/** Already accepted JSON data has no cycles, functions, or user toJSON.
 * Emit canonical structural tokens and reference string leaves/keys without
 * serializing them; large omitted prefixes need size, not encoded bytes.
 * @param {unknown} root @param {Frame[]} stack @returns {Generator<string|{escaped:string}>} */
function* tokens(root,stack){
  let value=root,visit=true;
  while(visit||stack.length){
    if(visit){
      visit=false;
      if(typeof value==='string'){yield '"';yield {escaped:value};yield '"';continue;}
      if(value===null||typeof value!=='object'){yield JSON.stringify(value);continue;}
      const array=Array.isArray(value);
      stack.push({value:/** @type {Frame['value']} */(value),index:0,first:true});
      yield array?'[':'{';
      continue;
    }
    const f=stack[stack.length-1],array=Array.isArray(f.value),child=nextChild(f);
    if(!child){stack.pop();yield array?']':'}';continue;}
    // Projected records may contain optional undefined fields.
    if(!array&&child.value===undefined)continue;
    if(!f.first)yield ',';
    f.first=false;
    if(!array){yield '"';yield {escaped:child.key};yield '":';}
    value=child.value===undefined?null:child.value;visit=true;
  }
}

/** Structural tokens are ASCII, including the native spelling of numbers.
 * @param {string|{escaped:string}} token */
const tokenSize=token=>typeof token==='string'?token.length:measure(token.escaped,true,0,token.escaped.length);

/** @param {unknown} value */
function jsonView(value){
  let totalBytes=0;
  for(const token of tokens(value,[]))totalBytes+=tokenSize(token);
  /** @type {Frame[]} */ let stack=[];
  let iter=tokens(value,stack),at=0;
  /** @type {{size:number,read:ReturnType<typeof textView>}|undefined} */ let current;
  const rewind=()=>{stack=[];iter=tokens(value,stack);current=undefined;at=0;};
  return {format:/** @type {const} */('json'),totalBytes,
    /** @param {number} offset @param {number} count */
    read(offset,count){
      if(!count)return Buffer.alloc(0);
      if(offset<at)rewind();
      else if(current&&offset>=at+current.size){at+=current.size;current=undefined;}
      const out=Buffer.allocUnsafe(count);
      let copied=0;
      while(copied<count){
        if(!current){
          const next=iter.next();
          if(next.done)throw new Error('Invalid inline range');
          const token=next.value,size=tokenSize(token);
          if(at+size<=offset+copied){at+=size;continue;}
          current={size,read:textView(typeof token==='string'?token:token.escaped,typeof token!=='string',size)};
        }
        const start=offset+copied-at,wanted=Math.min(count-copied,current.size-start);
        current.read(start,wanted).copy(out,copied);
        copied+=wanted;
        if(start+wanted===current.size){at+=current.size;current=undefined;}
      }
      // Object.keys has transient O(width) cost. Keep only a fixed-size
      // lookahead of references to existing keys, across ALL active frames.
      // An exceptionally wide object re-enumerates per exhausted window,
      // not per page; do not retain its entire key vector indefinitely.
      if(stack.length>maxFrames)rewind();
      else {
        let slots=keyWindow;
        for(let i=stack.length-1;i>=0;i--){
          const f=stack[i];
          if(!f.keys)continue;
          if(f.keys.length>slots){
            const next=f.index-(f.keyBase??0);
            f.keys=f.keys.slice(next,next+slots);f.keyBase=f.index;
          }
          slots-=f.keys.length;
        }
      }
      return out;
    }};
}

/** @param {unknown} value */
export function inlineRangeView(value){
  if(typeof value==='string'&&value.isWellFormed()){
    const totalBytes=Buffer.byteLength(value);
    return {format:/** @type {const} */('utf8'),totalBytes,read:textView(value,false,totalBytes)};
  }
  return jsonView(value);
}

/** A small invocation-owned LRU. The key is the resolved record object, not
 * its string/position/ref: authorization is checked anew on every request.
 * Do not keep a shared Store load or a second version of its source alive.
 * @param {AbortSignal} [lifetime] */
export function inlineRangeViews(lifetime){
  /** @type {Map<import('../core/observation.js').ContextItem,ReturnType<typeof inlineRangeView>>} */
  const recent=new Map();
  const clear=()=>recent.clear();
  lifetime?.addEventListener('abort',clear,{once:true});
  return {clear,
    /** @param {import('../core/observation.js').ContextItem} item */
    forget:item=>{recent.delete(item);},
    /** @param {import('../core/observation.js').ContextItem} item @param {boolean} local */
    get(item,local){
      let view=local?recent.get(item):undefined;
      if(!view)view=inlineRangeView(item.value);
      if(local&&!lifetime?.aborted){
        recent.delete(item);recent.set(item,view);
        if(recent.size>entries){const oldest=recent.keys().next().value;if(oldest)recent.delete(oldest);}
      }
      return view;
    }};
}
