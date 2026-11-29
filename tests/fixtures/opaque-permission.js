// Opaque native JSON fixture: no provider-specific field semantics.
export function opaqueDetails(shape,depth){
  let value=JSON.parse('{"__proto__":{"opaque":false},"constructor":"界","leaf":[null,false,0,"","\\ud800"]}');
  for(let i=0;i<depth;i++)value=shape==='array'||(shape==='mixed'&&i%2===0)?[value]:{'未知':value};
  if(shape==='wide')value=Object.fromEntries(Array.from({length:depth},(_,i)=>['opaque-'+i,i]));
  if(shape==='large')value={opaque:'界\\'.repeat(depth)};
  return value;
}
